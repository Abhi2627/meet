import { Module } from '@nestjs/common';
import { CaptionsGateway } from './captions.gateway';
import { CaptionsService } from './captions.service';
import { CaptionsController } from './captions.controller';

@Module({
  controllers: [CaptionsController],
  providers: [CaptionsGateway, CaptionsService],
  exports: [CaptionsService],
})
export class CaptionsModule {}
