import { Module } from '@nestjs/common';
import { JobsService } from './jobs.service';
import { JobsController } from './jobs.controller';
import { ProfileIntelService } from './profile-intel.service';
import { AiModule } from '../ai/ai.module';
import { AssessmentsModule } from '../assessments/assessments.module';
import { InterviewsModule } from '../interviews/interviews.module';

@Module({
  imports: [AiModule, AssessmentsModule, InterviewsModule],
  controllers: [JobsController],
  providers: [JobsService, ProfileIntelService],
})
export class JobsModule {}
