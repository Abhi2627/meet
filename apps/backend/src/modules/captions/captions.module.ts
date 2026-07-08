import { Module } from '@nestjs/common';
import { CaptionsGateway } from './captions.gateway';
import { CaptionsService } from './captions.service';
import { CaptionsController } from './captions.controller';
import { ModerationModule } from '../moderation/moderation.module';
import { MeetingsModule } from '../meetings/meetings.module';

@Module({
  imports: [ModerationModule, MeetingsModule],
  controllers: [CaptionsController],
  providers: [CaptionsGateway, CaptionsService],
  exports: [CaptionsService],
})
export class CaptionsModule {}
