import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { QaService } from './qa.service';
import { MeetingsService } from '../meetings/meetings.service';

const SAFE = /^[\w-]{1,64}$/;
const MAX_Q = 2000;

@WebSocketGateway({ namespace: '/qa', cors: { origin: true } })
export class QaGateway implements OnGatewayConnection {
  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly qa: QaService,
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
    socket.data.room = room;
    socket.data.identity = identity;
    socket.data.name = (name ?? identity).slice(0, 64);
    socket.data.isHost = this.meetings.isHost(room, hostKey);
    socket.join(room);
    socket.emit('qa:history', this.qa.list(room));
  }

  @SubscribeMessage('qa:ask')
  async onAsk(@ConnectedSocket() socket: Socket, @MessageBody() payload: { text?: string }) {
    const text = payload?.text?.trim();
    const room = socket.data.room as string | undefined;
    if (!room || !text) return;

    // The question shows up immediately as 'open'; the AI verdict follows.
    const changed = await this.qa.ask(
      room,
      socket.data.identity,
      socket.data.name,
      text.slice(0, MAX_Q),
    );
    for (const q of changed) this.server.to(room).emit('qa:update', q);
  }

  @SubscribeMessage('qa:hostAnswer')
  onHostAnswer(
    @ConnectedSocket() socket: Socket,
    @MessageBody() payload: { id?: string; answer?: string },
  ) {
    const room = socket.data.room as string | undefined;
    const answer = payload?.answer?.trim();
    if (!room || !socket.data.isHost || !payload?.id || !answer) return;
    const q = this.qa.hostAnswer(room, payload.id, answer.slice(0, MAX_Q));
    if (q) this.server.to(room).emit('qa:update', q);
  }
}
