import { BadRequestException, Body, Controller, Get, Param, Post } from '@nestjs/common';
import { MeetingsService, JoinInfo } from './meetings.service';

const SAFE = /^[\w-]{1,64}$/;

function assertSafe(value: string, field: string) {
  if (!SAFE.test(value)) {
    throw new BadRequestException(`${field}: letters, numbers, _ and - only (max 64)`);
  }
}

class JoinRoomDto {
  room!: string;
  identity!: string;
  name?: string;
  hostKey?: string;
}

class HostActionDto {
  hostKey!: string;
  identity!: string;
  muted?: boolean;
}

@Controller('meetings')
export class MeetingsController {
  constructor(private readonly meetings: MeetingsService) {}

  /** POST /api/meetings — create a room (optional topic/agenda/duration); response includes the creator's hostKey */
  @Post()
  createRoom(
    @Body() body?: { topic?: string; agenda?: string[]; durationMinutes?: number },
  ) {
    if (body?.agenda && !Array.isArray(body.agenda)) {
      throw new BadRequestException('agenda must be an array of strings');
    }
    return this.meetings.createRoom(body);
  }

  /** GET /api/meetings/:room/info — topic/agenda/duration for participants */
  @Get(':room/info')
  info(@Param('room') room: string) {
    assertSafe(room, 'room');
    return this.meetings.roomInfo(room);
  }

  /** POST /api/meetings/join — LiveKit token; valid hostKey ⇒ host role */
  @Post('join')
  async join(@Body() body: JoinRoomDto): Promise<JoinInfo> {
    if (!body?.room || !body?.identity) {
      throw new BadRequestException('room and identity are required');
    }
    assertSafe(body.room, 'room');
    assertSafe(body.identity, 'identity');
    return this.meetings.issueToken(body.room, body.identity, body.name, body.hostKey);
  }

  /** POST /api/meetings/:room/mute — host-only, server-enforced */
  @Post(':room/mute')
  mute(@Param('room') room: string, @Body() body: HostActionDto) {
    if (!body?.hostKey || !body?.identity) {
      throw new BadRequestException('hostKey and identity are required');
    }
    assertSafe(room, 'room');
    return this.meetings.setParticipantMuted(room, body.hostKey, body.identity, body.muted ?? true);
  }

  /** POST /api/meetings/:room/remove — host-only */
  @Post(':room/remove')
  remove(@Param('room') room: string, @Body() body: HostActionDto) {
    if (!body?.hostKey || !body?.identity) {
      throw new BadRequestException('hostKey and identity are required');
    }
    assertSafe(room, 'room');
    return this.meetings.removeParticipant(room, body.hostKey, body.identity);
  }

  /** POST /api/meetings/:room/waiting-room — host-only toggle */
  @Post(':room/waiting-room')
  waitingRoom(@Param('room') room: string, @Body() body: { hostKey?: string; enabled?: boolean }) {
    if (!body?.hostKey || typeof body.enabled !== 'boolean') {
      throw new BadRequestException('hostKey and enabled are required');
    }
    assertSafe(room, 'room');
    return this.meetings.setWaitingRoom(room, body.hostKey, body.enabled);
  }

  /** POST /api/meetings/:room/recording — host-only start/stop */
  @Post(':room/recording')
  recording(@Param('room') room: string, @Body() body: { hostKey?: string; action?: string }) {
    if (!body?.hostKey || !['start', 'stop'].includes(body.action ?? '')) {
      throw new BadRequestException('hostKey and action (start|stop) are required');
    }
    assertSafe(room, 'room');
    return body.action === 'start'
      ? this.meetings.startRecording(room, body.hostKey)
      : this.meetings.stopRecording(room, body.hostKey);
  }
}
