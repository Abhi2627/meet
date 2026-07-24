import { Module } from '@nestjs/common';
import { JobsService } from './jobs.service';
import { JobsController } from './jobs.controller';
import { RecruitersController } from './recruiters.controller';
import { ProfileIntelService } from './profile-intel.service';
import { AuditService } from './audit.service';
import { NotificationsService } from './notifications.service';
import { RecruitersService } from './recruiters.service';
import { AiModule } from '../ai/ai.module';
import { AssessmentsModule } from '../assessments/assessments.module';
import { InterviewsModule } from '../interviews/interviews.module';
import { MeetingsModule } from '../meetings/meetings.module';

@Module({
  imports: [AiModule, AssessmentsModule, InterviewsModule, MeetingsModule],
  controllers: [JobsController, RecruitersController],
  providers: [JobsService, ProfileIntelService, AuditService, NotificationsService, RecruitersService],
})
export class JobsModule {}
