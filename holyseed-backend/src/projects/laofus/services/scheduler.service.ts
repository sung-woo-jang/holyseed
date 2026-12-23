import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron, SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { LaofusEngineService, ReconcileOptions } from './engine.service';

/** ET 20:00 일~목 = KST 월~금 09:00(여름)·10:00(겨울) */
export const DEFAULT_LEGS_CRON_ET = '0 20 * * 0-4';
/** 장중 재확인 — 10:10부터 30분마다, 마지막은 마감 30분 전. 조기 폐장·휴장은 엔진이 정규장 여부로 거른다 */
export const RECHECK_CRON_ET = ['10,40 10-14 * * 1-5', '10,30 15 * * 1-5'] as const;
/** 접수 확인 — 접수 시각 10분 뒤부터 개장 전까지 30분마다. 개장 뒤에는 장중 재확인이 이어받는다 */
export const CATCH_UP_CRON_ET = ['10,40 20-23 * * 0-4', '10,40 0-8 * * 1-5'] as const;
export const LEGS_CRON_TIME_ZONE = 'America/New_York';

/** 발화 시각의 KST 'HH:MM' 라벨 */
export function kstSlot(at: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Seoul',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at);
}

/**
 * 무매 엔진 스케줄러.
 *
 * 20분할 온주 LOC 전환(2026-09) 이후 매수·매도 둘 다 engine_state만으로 계산되는 스탠딩 LOC라
 * 현재가 관찰이 필요 없다 — 그래서 하루 한 번 `engine.run()`을 부르는 크론 하나면 충분하다.
 * 시각은 America/New_York 20:00(LAOFUS_LEGS_CRON_ET)으로 등록한다 — 토스가 그날 주문을 받기 시작하는
 * 시각(주간거래 시작)이 여름 KST 09:00, 겨울 KST 10:00이라 KST로 고정하면 겨울에 전부 거부된다
 * (2026-12-22 실제 발생: 422 order-hours-closed).
 * 오늘이 휴장일이거나 이미 오늘 접수했으면(lastBuyDecisionUsDate/lastSellDecisionUsDate) 자동 스킵.
 *
 * 요일은 KST 월~금이어야 한다. ET 20:00은 KST 다음날 아침이라 ET로는 일~목(0-4)이다 — 토스 market-calendar API의 today.date는 KST 날짜
 * 그대로가 그날의 미국 정규장 세션을 가리키므로(마켓 캘린더 응답으로 직접 확인, 2026-09-14),
 * KST 화~토로 잡으면 월요일 정규장이 통째로 누락된다(2026-09-14 실제 발생 버그).
 *
 * (예전엔 매도가 현재가 판단이 필요해서 장중 5분 감시 + 마감 전 EOD 이중 크론이 있었는데,
 * 방법론 원문대로 매도도 "보유량 1/4+3/4 스탠딩 LOC"로 걸 수 있다는 걸 확인하고 통째로 걷어냄
 * — 겹치는 두 매도 leg를 더하면 정확히 100%라 오버셀 없이 매수와 완전히 대칭 구조가 됨.)
 *
 * 회수 크론은 America/New_York 타임존으로 직접 등록 — 마감(16:00 ET) 5·10분 후, 개장(09:30 ET)
 * 10분 후, 그 뒤 마감 30분 전까지 30분마다(취소된 주문 다시 걸기). `cron` 패키지(v4, luxon 기반)가 이 타임존 안에서 서머타임(EDT/EST)을 자동 처리하므로
 * KST로 환산해 이중 등록할 필요도, 마감 시각이 다음날로 밀리는 요일 계산도 필요 없음 — 월요일
 * 마감은 그냥 월요일(1)로 잡으면 됨. (KST로만 등록하려면 서머타임 때마다 시각이 밀려서 EDT/EST
 * 두 벌을 수동으로 나눠야 했던 과거 버전을 이걸로 대체함.)
 *
 * env:
 * - LAOFUS_SCHEDULER=false 로 비활성 (기본 활성) — 로컬 dev와 서버 동시 가동 시 중복 방지
 * - LAOFUS_LIVE=true 로 실주문 (기본 dry-run)
 */
@Injectable()
export class LaofusSchedulerService implements OnModuleInit {
  private readonly logger = new Logger('LaofusScheduler');
  private runJobs: string[] = [];

  constructor(
    private readonly engine: LaofusEngineService,
    private readonly registry: SchedulerRegistry,
  ) {}

  private get enabled(): boolean {
    return process.env.LAOFUS_SCHEDULER !== 'false';
  }

  private get live(): boolean {
    return process.env.LAOFUS_LIVE === 'true';
  }

  onModuleInit(): void {
    const spec = process.env.LAOFUS_LEGS_CRON_ET ?? DEFAULT_LEGS_CRON_ET;
    const name = 'laofus-legs-1';
    const job = new CronJob(spec, () => void this.tick(kstSlot(new Date())), null, false, LEGS_CRON_TIME_ZONE);
    this.registry.addCronJob(name, job);
    job.start();
    this.runJobs.push(name);
    this.logger.log(`매수/매도 LOC 크론 등록: ${name} '${spec}' ET (다음 KST ${kstSlot(job.nextDate().toJSDate())})`);
  }

  /** 등록된 매매 크론의 다음 발화 시각 (ISO, 오름차순) — 대시보드 카운트다운용 */
  getNextRuns(): { slot: string; at: string }[] {
    return this.runJobs
      .map((name) => {
        const at = this.registry.getCronJob(name).nextDate().toJSDate();
        return { slot: kstSlot(at), at: at.toISOString() };
      })
      .sort((a, b) => a.at.localeCompare(b.at));
  }

  /** 놓친 접수를 다음에 확인할 시각(ISO) */
  getNextCatchUp(): string {
    const names = [
      'laofus-catch-up-1',
      'laofus-catch-up-2',
      'laofus-reconcile-open',
      'laofus-recheck-1',
      'laofus-recheck-2',
    ];
    return names.map((n) => this.registry.getCronJob(n).nextDate().toJSDate().toISOString()).sort()[0]!;
  }

  @Cron('5 16 * * 1-5', { name: 'laofus-reconcile-close-1', timeZone: 'America/New_York' })
  async reconcileClose1(): Promise<void> {
    await this.reconcileTick('마감+5분');
  }

  @Cron('10 16 * * 1-5', { name: 'laofus-reconcile-close-2', timeZone: 'America/New_York' })
  async reconcileClose2(): Promise<void> {
    await this.reconcileTick('마감+10분', { checkMode: this.live });
  }

  @Cron('40 9 * * 1-5', { name: 'laofus-reconcile-open', timeZone: 'America/New_York' })
  async reconcileOpen(): Promise<void> {
    await this.reconcileTick('개장+10분', { replaceCanceled: this.live });
    await this.catchUp();
  }

  /** 개장 뒤 30분마다(ET 10:10~15:10, 마지막 15:30) 취소된 주문을 다시 건다 — 실주문일 때만 */
  @Cron(RECHECK_CRON_ET[0], { name: 'laofus-recheck-1', timeZone: 'America/New_York' })
  async recheckCanceled(): Promise<void> {
    if (!this.enabled || !this.live) return;
    await this.reconcileTick('장중 확인', { replaceCanceled: true, quiet: true });
    await this.catchUp();
  }

  /** @Cron은 메서드 하나에 하나만 등록돼 마지막 시간대를 따로 둔다 */
  @Cron(RECHECK_CRON_ET[1], { name: 'laofus-recheck-2', timeZone: 'America/New_York' })
  async recheckCanceledLast(): Promise<void> {
    await this.recheckCanceled();
  }

  /** 정해진 시각의 접수가 실패했거나 모드 확인 때문에 넘어갔으면 다시 접수한다 — 실주문일 때만 */
  @Cron(CATCH_UP_CRON_ET[0], { name: 'laofus-catch-up-1', timeZone: 'America/New_York' })
  async catchUp(): Promise<void> {
    if (!this.enabled || !this.live) return;
    await this.engine.runIfMissed();
  }

  @Cron(CATCH_UP_CRON_ET[1], { name: 'laofus-catch-up-2', timeZone: 'America/New_York' })
  async catchUpBeforeOpen(): Promise<void> {
    await this.catchUp();
  }

  private async reconcileTick(slot: string, opts: ReconcileOptions = {}): Promise<void> {
    if (!this.enabled) {
      const message = `회수 스케줄 ${slot} — LAOFUS_SCHEDULER=false, 스킵`;
      this.logger.log(message);
      await this.engine.logSchedulerEvent('warn', message);
      return;
    }
    this.logger.log(`회수 스케줄 ${slot} 트리거`);
    await this.engine.reconcileOnly(opts);
  }

  private async tick(slot: string): Promise<void> {
    if (!this.enabled) {
      const message = `스케줄 ${slot} — LAOFUS_SCHEDULER=false, 스킵`;
      this.logger.log(message);
      await this.engine.logSchedulerEvent('warn', message);
      return;
    }
    this.logger.log(`스케줄 ${slot} 트리거 (${this.live ? 'LIVE' : 'dry-run'})`);
    await this.engine.run({ live: this.live, force: false, injectedPrice: null });
  }

  @Cron('0 6 * * 2-6', { name: 'laofus-wealth-snapshot', timeZone: 'Asia/Seoul' })
  async wealthSnapshotTick(): Promise<void> {
    if (!this.enabled) {
      this.logger.log('스케줄 자산 스냅샷 — LAOFUS_SCHEDULER=false, 스킵');
      return;
    }
    try {
      const saved = await this.engine.captureAccountSnapshot();
      await this.engine.logSchedulerEvent('info', `일별 자산 스냅샷 기록: ${saved.date} = ₩${saved.totalValueKrw}`);
    } catch (e) {
      await this.engine.logSchedulerEvent('error', `자산 스냅샷 기록 실패: ${e instanceof Error ? e.message : e}`);
    }
  }
}
