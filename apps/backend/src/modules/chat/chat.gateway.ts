import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { ChatService } from './chat.service';
import { MeetingsService } from '../meetings/meetings.service';

interface ClientCtx {
  room: string;
  identity: string;
  name: string;
  isHost: boolean;
}

const SAFE = /^[\w-]{1,64}$/;
const MAX_BODY = 4000;

/**
 * Chat rides its own WebSocket (not the media data channel) so history,
 * persistence, and moderation are server-authoritative — and chat keeps
 * working even if media reconnects.
 */
@WebSocketGateway({ namespace: '/chat', cors: { origin: true } })
export class ChatGateway implements OnGatewayConnection {
  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly chat: ChatService,
    private readonly meetings: MeetingsService,
  ) {}

  handleConnection(socket: Socket) {
    const { room, identity, name, hostKey } = socket.handshake.auth as Record<
      string,
      string | undefined
    >;
    if (!room || !identity || !SAFE.test(room) || !SAFE.test(identity)) {
      socket.disconnect(true);
      return;
    }
    const ctx: ClientCtx = {
      room,
      identity,
      name: (name ?? identity).slice(0, 64),
      isHost: this.meetings.isHost(room, hostKey),
    };
    socket.data.ctx = ctx;
    socket.join(room);
    socket.emit('chat:history', this.chat.history(room));
  }

  private ctx(socket: Socket): ClientCtx | null {
    return (socket.data.ctx as ClientCtx) ?? null;
  }

  @SubscribeMessage('chat:send')
  onSend(
    @ConnectedSocket() socket: Socket,
    @MessageBody() payload: { body?: string; replyTo?: string },
  ) {
    const ctx = this.ctx(socket);
    const body = payload?.body?.trim();
    if (!ctx || !body) return;
    const msg = this.chat.create(
      ctx.room,
      ctx.identity,
      ctx.name,
      body.slice(0, MAX_BODY),
      payload.replyTo,
    );
    this.server.to(ctx.room).emit('chat:new', msg);
  }

  @SubscribeMessage('chat:edit')
  onEdit(
    @ConnectedSocket() socket: Socket,
    @MessageBody() payload: { id?: string; body?: string },
  ) {
    const ctx = this.ctx(socket);
    const body = payload?.body?.trim();
    if (!ctx || !payload?.id || !body) return;
    const msg = this.chat.edit(payload.id, ctx.identity, body.slice(0, MAX_BODY));
    if (msg) this.server.to(ctx.room).emit('chat:updated', msg);
  }

  @SubscribeMessage('chat:delete')
  onDelete(@ConnectedSocket() socket: Socket, @MessageBody() payload: { id?: string }) {
    const ctx = this.ctx(socket);
    if (!ctx || !payload?.id) return;
    const msg = this.chat.delete(payload.id, ctx.identity, ctx.isHost);
    if (msg) this.server.to(ctx.room).emit('chat:updated', msg);
  }
}
