import { Module } from '@nestjs/common';
import { MeetingsController } from './meetings.controller';
import { MeetingsService } from './meetings.service';
import { LobbyService } from './lobby.service';
import { LobbyGateway } from './lobby.gateway';

@Module({
  controllers: [MeetingsController],
  providers: [MeetingsService, LobbyService, LobbyGateway],
  exports: [MeetingsService],
})
export class MeetingsModule {}
