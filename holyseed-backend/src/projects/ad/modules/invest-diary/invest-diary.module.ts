import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LaofusAccountSnapshot } from '../../../laofus/entities/account-snapshot.entity';
import { LaofusLedgerEntry } from '../../../laofus/entities/ledger-entry.entity';
import { LaofusTrade } from '../../../laofus/entities/trade.entity';
import { SpacexEntry } from '../spacex/entities';
import { VrFill } from '../vr/entities';
import { FilesModule } from '@shared/files/files.module';
import { TossModule } from '@shared/toss/toss.module';
import { InvestEntry, InvestQuote, InvestSetting } from './entities';
import { InvestDiaryController } from './invest-diary.controller';
import { InvestDiaryService } from './invest-diary.service';
import { InvestHistoryService } from './invest-history.service';
import { InvestDiarySchedulerService } from './invest-diary-scheduler.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      InvestQuote,
      InvestEntry,
      InvestSetting,
      LaofusLedgerEntry,
      LaofusTrade,
      LaofusAccountSnapshot,
      VrFill,
      SpacexEntry,
    ]),
    TossModule,
    FilesModule,
  ],
  controllers: [InvestDiaryController],
  providers: [InvestDiaryService, InvestHistoryService, InvestDiarySchedulerService],
  exports: [InvestDiaryService],
})
export class InvestDiaryModule {}
