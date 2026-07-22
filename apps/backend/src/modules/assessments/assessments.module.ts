import { Module } from '@nestjs/common';
import { AssessmentsService } from './assessments.service';
import { AssessmentsController } from './assessments.controller';
import { CodeRunnerService } from './code-runner.service';
import { AiModule } from '../ai/ai.module';

@Module({
  imports: [AiModule],
  controllers: [AssessmentsController],
  providers: [AssessmentsService, CodeRunnerService],
  exports: [AssessmentsService],
})
export class AssessmentsModule {}
