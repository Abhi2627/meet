import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AccessToken,
  EgressClient,
  EncodedFileOutput,
  RoomServiceClient,
} from 'livekit-server-sdk';
import { randomUUID } from 'crypto';
import { DatabaseService } from '../../db/database.service';
import { LobbyService } from './lobby.service';

export interface JoinInfo {
  serverUrl: string;
  token: string;
  room: string;
  identity: string;
  role: 'host' | 'participant';
}

@Injectable()
export class MeetingsService {
  private roomService: RoomServiceClient | null = null;
  private egressClient: EgressClient | null = null;
  /** room → active egressId */
  private activeRecordings = new Map<string, string>();

  constructor(
    private readonly config: ConfigService,
    private readonly database: DatabaseService,
    private readonly lobby: LobbyService,
  ) {}

  private creds() {
    return {
      apiKey: this.config.getOrThrow<string>('LIVEKIT_API_KEY'),
      apiSecret: this.config.getOrThrow<string>('LIVEKIT_API_SECRET'),
      serverUrl: this.config.getOrThrow<string>('LIVEKIT_URL'),
    };
  }

  private rooms(): RoomServiceClient {
    if (!this.roomService) {
      const { apiKey, apiSecret, serverUrl } = this.creds();
      // RoomServiceClient uses HTTP; convert ws(s):// to http(s)://
      const httpUrl = serverUrl.replace(/^ws/, 'http');
      this.roomService = new RoomServiceClient(httpUrl, apiKey, apiSecret);
    }
    return this.roomService;
  }

  /** Create a meeting room. The creator receives a hostKey — keep it client-side, it authorizes host actions. */
  createRoom(setup?: {
    topic?: string;
    agenda?: string[];
    durationMinutes?: number;
  }): { room: string; hostKey: string } {
    const room = `meet-${randomUUID().slice(0, 8)}`;
    const hostKey = randomUUID();
    const agenda = (setup?.agenda ?? [])
      .map((a) => String(a).trim())
      .filter(Boolean)
      .slice(0, 20);
    this.database.db
      .prepare(
        `INSERT INTO rooms (room, host_key, topic, agenda, duration_minutes, created_at)
         VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
      )
      .run(
        room,
        hostKey,
        setup?.topic?.trim().slice(0, 200) || null,
        JSON.stringify(agenda),
        setup?.durationMinutes && setup.durationMinutes > 0
          ? Math.min(setup.durationMinutes, 24 * 60)
          : null,
      );
    return { room, hostKey };
  }

  /** Public room info — topic/agenda/planned duration, visible to all participants. */
  roomInfo(room: string) {
    const row = this.database.db
      .prepare('SELECT topic, agenda, duration_minutes, created_at FROM rooms WHERE room = ?')
      .get(room) as
      | { topic: string | null; agenda: string; duration_minutes: number | null; created_at: string }
      | undefined;
    if (!row) throw new NotFoundException('room not found');
    let agenda: string[] = [];
    try {
      agenda = JSON.parse(row.agenda);
    } catch {
      /* keep [] */
    }
    return {
      topic: row.topic,
      agenda,
      durationMinutes: row.duration_minutes,
      createdAt: row.created_at,
    };
  }

  isHost(room: string, hostKey?: string | null): boolean {
    if (!hostKey) return false;
    const row = this.database.db
      .prepare('SELECT host_key FROM rooms WHERE room = ?')
      .get(room) as { host_key: string } | undefined;
    return !!row && row.host_key === hostKey;
  }

  private assertHost(room: string, hostKey?: string | null) {
    const row = this.database.db
      .prepare('SELECT host_key FROM rooms WHERE room = ?')
      .get(room) as { host_key: string } | undefined;
    if (!row) throw new NotFoundException('room not found');
    if (!hostKey || row.host_key !== hostKey) {
      throw new ForbiddenException('host key required for this action');
    }
  }

  waitingRoomEnabled(room: string): boolean {
    const row = this.database.db
      .prepare('SELECT waiting_room FROM rooms WHERE room = ?')
      .get(room) as { waiting_room: number } | undefined;
    return !!row && row.waiting_room === 1;
  }

  setWaitingRoom(room: string, hostKey: string, enabled: boolean) {
    this.assertHost(room, hostKey);
    this.database.db
      .prepare('UPDATE rooms SET waiting_room = ? WHERE room = ?')
      .run(enabled ? 1 : 0, room);
    return { ok: true, waitingRoom: enabled };
  }

  /** Mint a LiveKit access token. hostKey (if valid) grants host role. */
  async issueToken(
    room: string,
    identity: string,
    name?: string,
    hostKey?: string,
  ): Promise<JoinInfo> {
    const { apiKey, apiSecret, serverUrl } = this.creds();
    const role: JoinInfo['role'] = this.isHost(room, hostKey) ? 'host' : 'participant';

    // Waiting room: guests need host approval before a token is issued.
    if (
      role !== 'host' &&
      this.waitingRoomEnabled(room) &&
      !this.lobby.isApproved(room, identity)
    ) {
      throw new ForbiddenException('WAITING');
    }

    const at = new AccessToken(apiKey, apiSecret, {
      identity,
      name: name ?? identity,
      ttl: '2h',
      metadata: JSON.stringify({ role }),
    });
    at.addGrant({
      room,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      roomAdmin: role === 'host',
    });

    return { serverUrl, token: await at.toJwt(), room, identity, role };
  }

  /** Server-enforced mute: revoke (or restore) publish permission. */
  async setParticipantMuted(room: string, hostKey: string, identity: string, muted: boolean) {
    this.assertHost(room, hostKey);
    await this.muteInternal(room, identity, muted);
    return { ok: true, identity, muted };
  }

  /** Internal mute path for trusted server-side callers (moderation). */
  async muteInternal(room: string, identity: string, muted: boolean) {
    await this.rooms().updateParticipant(room, identity, undefined, {
      canPublish: !muted,
      canSubscribe: true,
      canPublishData: true,
    });
  }

  /** Remove a participant from the room. */
  async removeParticipant(room: string, hostKey: string, identity: string) {
    this.assertHost(room, hostKey);
    await this.rooms().removeParticipant(room, identity);
    // A removed guest must be re-admitted through the waiting room
    this.lobby.revoke(room, identity);
    return { ok: true, identity, removed: true };
  }

  // ---------- Recording (LiveKit egress) ----------

  private egress(): EgressClient {
    if (!this.egressClient) {
      const { apiKey, apiSecret, serverUrl } = this.creds();
      this.egressClient = new EgressClient(serverUrl.replace(/^ws/, 'http'), apiKey, apiSecret);
    }
    return this.egressClient;
  }

  /**
   * Start a room-composite recording to an MP4 file.
   * Requires the LiveKit egress worker (docker: livekit/egress) — `livekit-server --dev`
   * alone does not include it; we surface a clear 503 in that case.
   */
  async startRecording(room: string, hostKey: string) {
    this.assertHost(room, hostKey);
    if (this.activeRecordings.has(room)) {
      return { ok: true, recording: true, egressId: this.activeRecordings.get(room) };
    }
    try {
      const info = await this.egress().startRoomCompositeEgress(room, {
        file: new EncodedFileOutput({ filepath: `recordings/${room}-{time}.mp4` }),
      });
      this.activeRecordings.set(room, info.egressId);
      return { ok: true, recording: true, egressId: info.egressId };
    } catch (e) {
      throw new ServiceUnavailableException(
        'Recording service (LiveKit egress) is not configured. See README → Recording.',
      );
    }
  }

  async stopRecording(room: string, hostKey: string) {
    this.assertHost(room, hostKey);
    const egressId = this.activeRecordings.get(room);
    if (!egressId) return { ok: true, recording: false };
    try {
      await this.egress().stopEgress(egressId);
    } finally {
      this.activeRecordings.delete(room);
    }
    return { ok: true, recording: false };
  }

  isRecording(room: string): boolean {
    return this.activeRecordings.has(room);
  }
}
