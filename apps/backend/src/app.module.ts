import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MeetingsModule } from './modules/meetings/meetings.module';
import { HealthController } from './health.controller';

/**
 * Modular monolith: each domain lives in src/modules/<domain>.
 * Planned modules (see plan doc): auth, meetings, chat, ai, interviews, integrity.
 */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), MeetingsModule],
  controllers: [HealthController],
})
export class AppModule {}
