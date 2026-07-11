import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import { CaptionsService } from './captions.service';
import { ModerationService } from '../moderation/moderation.service';
import { MeetingsService } from '../meetings/meetings.service';

const SAFE = /^[\w-]{1,64}$/;
const MAX_TEXT = 1000;

/**
 * Caption relay. Today the client transcribes its own speech (browser STT,
 * zero cost) and publishes segments here; the server persists finals and
 * fans out to the room. Swapping to server-side STT later only changes who
 * calls `caption:final` — the room-facing contract stays identical.
 */
@WebSocketGateway({ namespace: '/captions', cors: { origin: true } })
export class CaptionsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(CaptionsGateway.name);

  constructor(
    private readonly captions: CaptionsService,
    private readonly moderation: ModerationService,
    private readonly meetings: MeetingsService,
  ) {}

  handleConnection(socket: Socket) {
    const { room, identity, name } = socket.handshake.auth as Record<string, string | undefined>;
    if (!room || !identity || !SAFE.test(room) || !SAFE.test(identity)) {
      socket.disconnect(true);
      return;
    }
    socket.data.room = room;
    socket.data.identity = identity;
    socket.data.name = (name ?? identity).slice(0, 64);
    socket.join(room);
    // This socket is always-on while in the room → it doubles as presence tracking
    socket.data.attendanceId = this.captions.recordJoin(room, identity, socket.data.name);
  }

  handleDisconnect(socket: Socket) {
    if (socket.data.attendanceId) this.captions.recordLeave(socket.data.attendanceId);
  }

  /** Interim caption — display only, not persisted. */
  @SubscribeMessage('caption:interim')
  onInterim(@ConnectedSocket() socket: Socket, @MessageBody() payload: { text?: string }) {
    const text = payload?.text?.trim();
    if (!socket.data.room || !text) return;
    socket.to(socket.data.room).emit('caption:live', {
      speakerId: socket.data.identity,
      speakerName: socket.data.name,
      text: text.slice(0, MAX_TEXT),
      final: false,
    });
  }

  /** Final caption — persisted to the transcript and broadcast. */
  @SubscribeMessage('caption:final')
  async onFinal(@ConnectedSocket() socket: Socket, @MessageBody() payload: { text?: string }) {
    const text = payload?.text?.trim();
    if (!socket.data.room || !text) return;
    const room = socket.data.room as string;
    const identity = socket.data.identity as string;
    const name = socket.data.name as string;

    const segment = this.captions.append(room, identity, name, text.slice(0, MAX_TEXT));
    this.server.to(room).emit('caption:live', {
      speakerId: segment.speakerId,
      speakerName: segment.speakerName,
      text: segment.text,
      final: true,
    });

    // Content safety, two tiers: cheap tripwire, then contextual confirmation
    // (clinical/educational usage is downgraded to benign — see ModerationService).
    let verdict = this.moderation.check(text);
    if (verdict.flagged) {
      const context = this.captions
        .transcript(room, 8)
        .map((s) => `${s.speakerName}: ${s.text}`)
        .join('\n');
      verdict = await this.moderation.confirm(verdict, text, context);
    }
    if (verdict.flagged && verdict.severity !== 'none') {
      if (this.moderation.shouldAct(room, identity, verdict.severity)) {
        let muted = false;
        try {
          await this.meetings.muteInternal(room, identity, true);
          muted = true;
        } catch (e) {
          this.logger.warn(`auto-mute failed (media server unreachable?): ${(e as Error).message}`);
        }
        this.server.to(room).emit('moderation:action', {
          identity,
          name,
          reason: verdict.reason,
          severity: verdict.severity,
          muted,
        });
      } else {
        // First moderate strike: warn the speaker privately
        socket.emit('moderation:warning', { reason: verdict.reason });
      }
    }
  }
}
