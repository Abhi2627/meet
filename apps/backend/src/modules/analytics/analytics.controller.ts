import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Param,
  Post,
} from '@nestjs/common';
import { AnalyticsService } from './analytics.service';
import { MeetingsService } from '../meetings/meetings.service';

@Controller('analytics')
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly meetings: MeetingsService,
  ) {}

  private guard(room: string, hostKey?: string) {
    if (!/^[\w-]{1,64}$/.test(room)) throw new BadRequestException('invalid room');
    if (!this.meetings.isHost(room, hostKey)) throw new ForbiddenException('host key required');
  }

  /** POST /api/analytics/:room/engagement { hostKey } — per-participant stats (host-only) */
  @Post(':room/engagement')
  engagement(@Param('room') room: string, @Body() body: { hostKey?: string }) {
    this.guard(room, body?.hostKey);
    return { participants: this.analytics.engagement(room) };
  }

  /** POST /api/analytics/:room/report { hostKey } — post-meeting report (host-only) */
  @Post(':room/report')
  report(@Param('room') room: string, @Body() body: { hostKey?: string }) {
    this.guard(room, body?.hostKey);
    return this.analytics.meetingReport(room);
  }
}
