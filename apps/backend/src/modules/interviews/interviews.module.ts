import { Module } from '@nestjs/common';
import { InterviewsService } from './interviews.service';
import { InterviewsGateway } from './interviews.gateway';
import { InterviewsController } from './interviews.controller';
import { AiModule } from '../ai/ai.module';
import { MeetingsModule } from '../meetings/meetings.module';

@Module({
  imports: [AiModule, MeetingsModule],
  controllers: [InterviewsController],
  providers: [InterviewsService, InterviewsGateway],
  exports: [InterviewsService],
})
export class InterviewsModule {}
