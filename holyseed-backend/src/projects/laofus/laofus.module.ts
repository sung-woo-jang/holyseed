import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TossModule } from '@shared/toss/toss.module';
import { LaofusController } from './laofus.controller';
import { LaofusOpsController } from './laofus-ops.controller';
import { LaofusOpsService } from './services/ops.service';
import { LaofusEngineService } from './services/engine.service';
import { LaofusStatusService } from './services/status.service';
import { LaofusLiveService } from './services/live.service';
import { LaofusLedgerService } from './services/ledger.service';
import { LaofusLedgerEntry } from './entities/ledger-entry.entity';
import { LaofusSchedulerService } from './services/scheduler.service';
import { LaofusEngineState } from './entities/engine-state.entity';
import { LaofusCycle } from './entities/cycle.entity';
import { LaofusTrade } from './entities/trade.entity';
import { LaofusEvent } from './entities/event.entity';
import { LaofusPendingOrder } from './entities/pending-order.entity';
import { LaofusAccountSnapshot } from './entities/account-snapshot.entity';
import { VrFill } from '@/projects/ad/modules/vr/entities/vr-fill.entity';

/**
 * SOXL 소수점 무한매수법 자동매매 (/api/laofus/*)
 * - 토스증권 Open API 연동, laofus DB 스키마가 상태 원장
 * - 스케줄러가 미국 장마감 30분 전(KST 04:30/05:30) LOC 에뮬레이션 실행
 * - 방법론 문서: docs/laofus/
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      LaofusEngineState,
      LaofusCycle,
      LaofusTrade,
      LaofusEvent,
      LaofusPendingOrder,
      LaofusAccountSnapshot,
      LaofusLedgerEntry,
      VrFill,
    ]),
    TossModule,
  ],
  controllers: [LaofusController, LaofusOpsController],
  providers: [
    LaofusEngineService,
    LaofusStatusService,
    LaofusLiveService,
    LaofusLedgerService,
    LaofusSchedulerService,
    LaofusOpsService,
  ],
})
export class LaofusModule {}
