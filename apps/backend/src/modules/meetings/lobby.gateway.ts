import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { LobbyService } from './lobby.service';
import { MeetingsService } from './meetings.service';

interface Pending {
  identity: string;
  name: string;
  socketId: string;
}

const SAFE = /^[\w-]{1,64}$/;

/**
 * Waiting-room flow:
 *  guest → connect /lobby {room, identity, name}  → host sees 'lobby:request'
 *  host  → connect /lobby {room, hostKey}         → receives 'lobby:state' + requests
 *  host  → 'lobby:approve' {identity}             → guest gets 'lobby:approved', re-joins
 */
@WebSocketGateway({ namespace: '/lobby', cors: { origin: true } })
export class LobbyGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  /** room → identity → pending guest */
  private pending = new Map<string, Map<string, Pending>>();

  constructor(
    private readonly lobby: LobbyService,
    private readonly meetings: MeetingsService,
  ) {}

  handleConnection(socket: Socket) {
    const { room, identity, name, hostKey } = socket.handshake.auth as Record<
      string,
      string | undefined
    >;
    if (!room || !SAFE.test(room)) return socket.disconnect(true);

    const isHost = this.meetings.isHost(room, hostKey);
    socket.data.room = room;
    socket.data.isHost = isHost;

    if (isHost) {
      socket.join(`host:${room}`);
      socket.emit('lobby:state', {
        waitingRoom: this.meetings.waitingRoomEnabled(room),
        pending: [...(this.pending.get(room)?.values() ?? [])].map(({ identity, name }) => ({
          identity,
          name,
        })),
      });
      return;
    }

    // Guest requesting admission
    if (!identity || !SAFE.test(identity)) return socket.disconnect(true);
    socket.data.identity = identity;

    if (
      !this.meetings.waitingRoomEnabled(room) ||
      this.lobby.isApproved(room, identity)
    ) {
      socket.emit('lobby:approved');
      return;
    }

    if (!this.pending.has(room)) this.pending.set(room, new Map());
    this.pending.get(room)!.set(identity, {
      identity,
      name: (name ?? identity).slice(0, 64),
      socketId: socket.id,
    });
    this.server.to(`host:${room}`).emit('lobby:request', {
      identity,
      name: (name ?? identity).slice(0, 64),
    });
  }

  handleDisconnect(socket: Socket) {
    const room = socket.data.room as string | undefined;
    const identity = socket.data.identity as string | undefined;
    if (room && identity && this.pending.get(room)?.get(identity)?.socketId === socket.id) {
      this.pending.get(room)!.delete(identity);
      this.server.to(`host:${room}`).emit('lobby:withdrawn', { identity });
    }
  }

  @SubscribeMessage('lobby:approve')
  onApprove(@ConnectedSocket() socket: Socket, @MessageBody() payload: { identity?: string }) {
    this.resolve(socket, payload?.identity, true);
  }

  @SubscribeMessage('lobby:deny')
  onDeny(@ConnectedSocket() socket: Socket, @MessageBody() payload: { identity?: string }) {
    this.resolve(socket, payload?.identity, false);
  }

  private resolve(socket: Socket, identity: string | undefined, approved: boolean) {
    const room = socket.data.room as string | undefined;
    if (!room || !socket.data.isHost || !identity) return;
    const entry = this.pending.get(room)?.get(identity);
    this.pending.get(room)?.delete(identity);

    if (approved) this.lobby.approve(room, identity);
    if (entry) {
      this.server.to(entry.socketId).emit(approved ? 'lobby:approved' : 'lobby:denied');
    }
    this.server.to(`host:${room}`).emit('lobby:resolved', { identity, approved });
  }
}
