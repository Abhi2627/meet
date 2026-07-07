import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { CaptionsService } from './captions.service';

const SAFE = /^[\w-]{1,64}$/;
const MAX_TEXT = 1000;

/**
 * Caption relay. Today the client transcribes its own speech (browser STT,
 * zero cost) and publishes segments here; the server persists finals and
 * fans out to the room. Swapping to server-side STT later only changes who
 * calls `caption:final` — the room-facing contract stays identical.
 */
@WebSocketGateway({ namespace: '/captions', cors: { origin: true } })
export class CaptionsGateway implements OnGatewayConnection {
  @WebSocketServer()
  server!: Server;

  constructor(private readonly captions: CaptionsService) {}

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
  onFinal(@ConnectedSocket() socket: Socket, @MessageBody() payload: { text?: string }) {
    const text = payload?.text?.trim();
    if (!socket.data.room || !text) return;
    const segment = this.captions.append(
      socket.data.room,
      socket.data.identity,
      socket.data.name,
      text.slice(0, MAX_TEXT),
    );
    this.server.to(socket.data.room).emit('caption:live', {
      speakerId: segment.speakerId,
      speakerName: segment.speakerName,
      text: segment.text,
      final: true,
    });
  }
}
