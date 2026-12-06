import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FilesModule } from '@shared/files/files.module';
import { TossModule } from '@shared/toss/toss.module';
import { InvestEntry, InvestQuote, InvestSetting } from './entities';
import { InvestDiaryController } from './invest-diary.controller';
import { InvestDiaryService } from './invest-diary.service';
import { InvestDiarySchedulerService } from './invest-diary-scheduler.service';

@Module({
  imports: [TypeOrmModule.forFeature([InvestQuote, InvestEntry, InvestSetting]), TossModule, FilesModule],
  controllers: [InvestDiaryController],
  providers: [InvestDiaryService, InvestDiarySchedulerService],
  exports: [InvestDiaryService],
})
export class InvestDiaryModule {}
