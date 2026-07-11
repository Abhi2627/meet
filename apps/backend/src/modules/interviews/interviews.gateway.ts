import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import { Socket } from 'socket.io';
import { InterviewsService } from './interviews.service';

/**
 * Candidate-side realtime channel for the AI interviewer.
 * All state lives server-side; the client only renders questions and sends
 * answers + integrity beacons.
 */
@WebSocketGateway({ namespace: '/interview', cors: { origin: true } })
export class InterviewsGateway implements OnGatewayConnection {
  constructor(private readonly interviews: InterviewsService) {}

  handleConnection(socket: Socket) {
    const { interviewId, candidateKey, name } = socket.handshake.auth as Record<
      string,
      string | undefined
    >;
    try {
      if (!interviewId || !candidateKey) throw new Error('missing auth');
      this.interviews.assertCandidate(interviewId, candidateKey);
    } catch {
      socket.disconnect(true);
      return;
    }
    socket.data.interviewId = interviewId;
    socket.data.candidateKey = candidateKey;
    socket.data.name = name;
  }

  @SubscribeMessage('interview:start')
  async onStart(@ConnectedSocket() socket: Socket) {
    const { interviewId, candidateKey, name } = socket.data;
    const result = this.interviews.start(interviewId, candidateKey, name);
    if (result.done) {
      socket.emit('interview:completed', this.interviews.feedback(interviewId, candidateKey));
    } else {
      socket.emit('interview:question', result);
    }
  }

  @SubscribeMessage('interview:speaking')
  onSpeaking(@ConnectedSocket() socket: Socket) {
    this.interviews.markSpeaking(socket.data.interviewId, socket.data.candidateKey);
  }

  @SubscribeMessage('interview:answer')
  async onAnswer(@ConnectedSocket() socket: Socket, @MessageBody() payload: { text?: string }) {
    const text = payload?.text?.trim();
    if (!text) return;
    const { interviewId, candidateKey } = socket.data;
    socket.emit('interview:thinking');
    const result = await this.interviews.answer(interviewId, candidateKey, text);
    if (result.done) {
      socket.emit('interview:completed', this.interviews.feedback(interviewId, candidateKey));
    } else {
      socket.emit('interview:question', result);
    }
  }

  @SubscribeMessage('integrity:event')
  onIntegrity(
    @ConnectedSocket() socket: Socket,
    @MessageBody() payload: { type?: string; detail?: string },
  ) {
    if (!payload?.type) return;
    this.interviews.logIntegrity(
      socket.data.interviewId,
      socket.data.candidateKey,
      payload.type,
      payload.detail,
    );
  }
}
