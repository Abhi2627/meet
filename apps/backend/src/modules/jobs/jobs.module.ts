import { Module } from '@nestjs/common';
import { JobsService } from './jobs.service';
import { JobsController } from './jobs.controller';
import { ProfileIntelService } from './profile-intel.service';
import { AuditService } from './audit.service';
import { NotificationsService } from './notifications.service';
import { AiModule } from '../ai/ai.module';
import { AssessmentsModule } from '../assessments/assessments.module';
import { InterviewsModule } from '../interviews/interviews.module';
import { MeetingsModule } from '../meetings/meetings.module';

@Module({
  imports: [AiModule, AssessmentsModule, InterviewsModule, MeetingsModule],
  controllers: [JobsController],
  providers: [JobsService, ProfileIntelService, AuditService, NotificationsService],
})
export class JobsModule {}
