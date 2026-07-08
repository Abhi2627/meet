import { Module } from '@nestjs/common';
import { LlmService } from './llm.service';
import { SummarizerService } from './summarizer.service';
import { GovernanceService } from './governance.service';
import { QaService } from './qa.service';
import { QaGateway } from './qa.gateway';
import { AiController } from './ai.controller';
import { CaptionsModule } from '../captions/captions.module';
import { MeetingsModule } from '../meetings/meetings.module';

@Module({
  imports: [CaptionsModule, MeetingsModule],
  controllers: [AiController],
  providers: [LlmService, SummarizerService, GovernanceService, QaService, QaGateway],
  exports: [LlmService],
})
export class AiModule {}
