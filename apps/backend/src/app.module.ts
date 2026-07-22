import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from './db/database.module';
import { MeetingsModule } from './modules/meetings/meetings.module';
import { ChatModule } from './modules/chat/chat.module';
import { CaptionsModule } from './modules/captions/captions.module';
import { AiModule } from './modules/ai/ai.module';
import { InterviewsModule } from './modules/interviews/interviews.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AssessmentsModule } from './modules/assessments/assessments.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { HealthController } from './health.controller';

/**
 * Modular monolith: each domain lives in src/modules/<domain>.
 * Planned modules (see plan doc): auth, ai, interviews, integrity.
 */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DatabaseModule,
    MeetingsModule,
    ChatModule,
    CaptionsModule,
    AiModule,
    InterviewsModule,
    AnalyticsModule,
    AssessmentsModule,
    JobsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
