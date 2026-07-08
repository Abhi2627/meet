import { BadRequestException, Body, Controller, Param, Post } from '@nestjs/common';
import { SummarizerService } from './summarizer.service';

@Controller('ai')
export class AiController {
  constructor(private readonly summarizer: SummarizerService) {}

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
}
