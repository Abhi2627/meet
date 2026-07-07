import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';
import { randomUUID } from 'crypto';
import { DatabaseService } from '../../db/database.service';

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

  constructor(
    private readonly config: ConfigService,
    private readonly database: DatabaseService,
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
  createRoom(): { room: string; hostKey: string } {
    const room = `meet-${randomUUID().slice(0, 8)}`;
    const hostKey = randomUUID();
    this.database.db
      .prepare('INSERT INTO rooms (room, host_key) VALUES (?, ?)')
      .run(room, hostKey);
    return { room, hostKey };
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

  /** Mint a LiveKit access token. hostKey (if valid) grants host role. */
  async issueToken(
    room: string,
    identity: string,
    name?: string,
    hostKey?: string,
  ): Promise<JoinInfo> {
    const { apiKey, apiSecret, serverUrl } = this.creds();
    const role: JoinInfo['role'] = this.isHost(room, hostKey) ? 'host' : 'participant';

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
    await this.rooms().updateParticipant(room, identity, undefined, {
      canPublish: !muted,
      canSubscribe: true,
      canPublishData: true,
    });
    return { ok: true, identity, muted };
  }

  /** Remove a participant from the room. */
  async removeParticipant(room: string, hostKey: string, identity: string) {
    this.assertHost(room, hostKey);
    await this.rooms().removeParticipant(room, identity);
    return { ok: true, identity, removed: true };
  }
}
