import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Param,
  Post,
} from '@nestjs/common';
import { SummarizerService } from './summarizer.service';
import { GovernanceService } from './governance.service';
import { MeetingsService } from '../meetings/meetings.service';

@Controller('ai')
export class AiController {
  constructor(
    private readonly summarizer: SummarizerService,
    private readonly governance: GovernanceService,
    private readonly meetings: MeetingsService,
  ) {}

  /**
   * POST /api/ai/:room/summary  { since?: ISO timestamp }
   * No `since` → summary of the whole meeting; with `since` → catch-me-up.
   */
  @Post(':room/summary')
  summary(@Param('room') room: string, @Body() body: { since?: string }) {
    if (!/^[\w-]{1,64}$/.test(room)) throw new BadRequestException('invalid room');
    if (body?.since && Number.isNaN(Date.parse(body.since))) {
      throw new BadRequestException('since must be an ISO timestamp');
    }
    return this.summarizer.summarize(room, body?.since);
  }

  /** POST /api/ai/:room/governance { hostKey } — host-only agenda/time analysis */
  @Post(':room/governance')
  governanceCheck(@Param('room') room: string, @Body() body: { hostKey?: string }) {
    if (!/^[\w-]{1,64}$/.test(room)) throw new BadRequestException('invalid room');
    if (!this.meetings.isHost(room, body?.hostKey)) {
      throw new ForbiddenException('host key required');
    }
    return this.governance.analyze(room);
  }
}
