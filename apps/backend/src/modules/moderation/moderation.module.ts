import { Module } from '@nestjs/common';
import { ModerationService } from './moderation.service';
import { LlmService } from '../ai/llm.service';

// LlmService is provided directly (it only needs ConfigService) to avoid a
// module cycle: Moderation ← Captions ← Ai.
@Module({
  providers: [ModerationService, LlmService],
  exports: [ModerationService],
})
export class ModerationModule {}
