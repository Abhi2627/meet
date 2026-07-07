import { BadRequestException, Controller, Get, Param } from '@nestjs/common';
import { CaptionsService } from './captions.service';

@Controller('captions')
export class CaptionsController {
  constructor(private readonly captions: CaptionsService) {}

  /** GET /api/captions/:room/transcript — full meeting transcript */
  @Get(':room/transcript')
  transcript(@Param('room') room: string) {
    if (!/^[\w-]{1,64}$/.test(room)) throw new BadRequestException('invalid room');
    return this.captions.transcript(room);
  }
}
