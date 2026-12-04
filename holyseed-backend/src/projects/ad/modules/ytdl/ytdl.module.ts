import { Module } from '@nestjs/common';
import { YtdlController } from './ytdl.controller';
import { YtdlService } from './ytdl.service';

@Module({
  controllers: [YtdlController],
  providers: [YtdlService],
})
export class YtdlModule {}
