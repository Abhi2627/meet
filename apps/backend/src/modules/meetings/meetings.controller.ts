import { BadRequestException, Body, Controller, Post } from '@nestjs/common';
import { MeetingsService, JoinInfo } from './meetings.service';

class JoinRoomDto {
  room!: string;
  identity!: string;
  name?: string;
}

@Controller('meetings')
export class MeetingsController {
  constructor(private readonly meetings: MeetingsService) {}

  /** POST /api/meetings — create a new room id */
  @Post()
  createRoom() {
    return this.meetings.createRoom();
  }

  /** POST /api/meetings/join — get a LiveKit token for a room */
  @Post('join')
  async join(@Body() body: JoinRoomDto): Promise<JoinInfo> {
    if (!body?.room || !body?.identity) {
      throw new BadRequestException('room and identity are required');
    }
    // Basic input hygiene until real auth lands (Phase 1)
    const safe = /^[\w-]{1,64}$/;
    if (!safe.test(body.room) || !safe.test(body.identity)) {
      throw new BadRequestException('room/identity: letters, numbers, _ and - only (max 64)');
    }
    return this.meetings.issueToken(body.room, body.identity, body.name);
  }
}
