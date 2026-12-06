import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { InvestDiaryService } from './invest-diary.service';

/**
 * 매일 미국 장 마감 뒤(KST 07:00) 보유 종목 시세·보유 현황을 수집하는 크론.
 * (date, symbol) upsert라 pm2 클러스터에서 여러 프로세스가 동시에 돌아도 안전하다.
 *
 * env: INVEST_COLLECT_CRON (기본 KST 07:00 '0 7 * * *')
 */
@Injectable()
export class InvestDiarySchedulerService implements OnModuleInit {
  private readonly logger = new Logger('InvestDiaryScheduler');

  constructor(
    private readonly service: InvestDiaryService,
    private readonly registry: SchedulerRegistry,
  ) {}

  onModuleInit(): void {
    const spec = process.env.INVEST_COLLECT_CRON ?? '0 7 * * *';
    const job = new CronJob(spec, () => void this.tick(), null, false, 'Asia/Seoul');
    this.registry.addCronJob('invest-diary-collect', job);
    job.start();
    this.logger.log(`투자일기 수집 크론 등록: 'invest-diary-collect' '${spec}' (KST)`);
  }

  private async tick(): Promise<void> {
    try {
      const r = await this.service.collect({});
      this.logger.log(`투자일기 수집 완료 — ${JSON.stringify(r)}`);
    } catch (e) {
      this.logger.error(`투자일기 수집 실패: ${(e as Error).message}`);
    }
  }
}
