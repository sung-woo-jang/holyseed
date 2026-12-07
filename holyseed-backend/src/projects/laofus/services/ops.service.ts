import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, Repository } from 'typeorm';
import { TossClientService } from '@shared/toss/toss-client.service';
import { round2 } from '../core/engine';
import { LaofusEngineState } from '../entities/engine-state.entity';
import { LaofusCycle } from '../entities/cycle.entity';
import { LaofusEvent } from '../entities/event.entity';
import { LaofusPendingOrder } from '../entities/pending-order.entity';
import { LaofusEngineService } from './engine.service';
import { LaofusSchedulerService } from './scheduler.service';

const SYMBOL = 'SOXL';

/**
 * 최소 원금 = SOXL 현재가 × 48 (2026-12-07 결정).
 * 1회매수금(원금÷20)의 절반으로 별지점가(사이클 초반 평단의 약 1.2배)에서 1주 이상 살 수 있어야
 * computeBuyLocLegs의 "최소 1주 강행"이 1회매수금을 넘겨 쓰지 않는다: 20 × 2 × 1.2 = 48.
 */
export const MIN_PRINCIPAL_PRICE_MULTIPLE = 48;

/** 보유수량 일치 허용 오차 — 엔진(engine.service run)과 같은 기준 */
const QTY_TOLERANCE = 0.0001;

export const OPS_ACTIONS = ['start-cycle', 'end-cycle', 'pause', 'resume', 'run'] as const;
export type OpsAction = (typeof OPS_ACTIONS)[number];
export type OpsPhase = 'running' | 'paused' | 'waiting';

export interface OpsCheck {
  key: string;
  ok: boolean;
  label: string;
  detail: string;
}

export interface OpsPreview {
  action: OpsAction;
  phase: OpsPhase;
  checks: OpsCheck[];
  canRun: boolean;
  /** 실행하면 바뀌는 값·참고 숫자 (작업마다 다름) */
  preview: Record<string, unknown>;
  /** 지금 실행(run) 미리보기: dry-run 줄 목록 */
  lines?: string[];
  checkedAt: string;
}

const usd = (n: number) => `$${round2(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

export function phaseOf(state: Pick<LaofusEngineState, 'cycleDone' | 'paused'>): OpsPhase {
  if (state.cycleDone) return 'waiting';
  return state.paused ? 'paused' : 'running';
}

/** 사이클 종료 손익 — scripts/end-cycle.ts·start-new-cycle.ts와 같은 공식(남은 보유는 매입원가로 계산) */
export function computeCycleProfit(input: { cash: number; principal: number; quantity: number; avgPrice: number }) {
  const costBasis = round2(input.quantity * input.avgPrice);
  const profit = round2(input.cash - input.principal + costBasis);
  const profitPct = input.principal > 0 ? Math.round((profit / input.principal) * 1e4) / 1e4 : 0;
  return { costBasis, profit, profitPct };
}

/**
 * 새 사이클 예수금 점검 — 원금을 라오어 몫으로 묶어도 VR 몫 현금이 VR 장부 Pool 아래로 내려가지 않아야 한다.
 * VR 몫 = 계좌 USD 예수금 − 라오어 잔금. 모으기 지출(dcaSpent)은 같은 예수금에서 나갔지만 Pool엔 반영되지 않으므로
 * 비교할 때만 더한다(VrStatusService.getCashBalance와 같은 기준).
 */
export function computeStartCash(input: { totalCash: number; principal: number; pool: number; dcaSpent: number }) {
  const vrCashAfter = round2(input.totalCash - input.principal);
  const margin = round2(vrCashAfter + input.dcaSpent - input.pool);
  const maxPrincipal = Math.max(0, round2(input.totalCash + input.dcaSpent - input.pool));
  return { vrCashAfter, margin, maxPrincipal, ok: margin >= 0 };
}

export function minPrincipalFor(price: number): number {
  return Math.ceil(price * MIN_PRINCIPAL_PRICE_MULTIPLE);
}

/**
 * 앱 운영 화면용 — 일시정지/재개·사이클 종료·새 사이클 시작·지금 실행.
 * 모든 작업은 preview(점검 + 바뀔 값)로 먼저 보여 주고, execute 때 같은 점검을 다시 돌려 하나라도 실패면 거부한다.
 * 실행 기록은 laofus.events에 '[앱] …'으로 남긴다.
 */
@Injectable()
export class LaofusOpsService {
  private readonly logger = new Logger('LaofusOps');
  private busy = false;

  constructor(
    private readonly toss: TossClientService,
    private readonly engine: LaofusEngineService,
    private readonly scheduler: LaofusSchedulerService,
    @InjectDataSource() private readonly ds: DataSource,
    @InjectRepository(LaofusEngineState) private readonly stateRepo: Repository<LaofusEngineState>,
    @InjectRepository(LaofusCycle) private readonly cycleRepo: Repository<LaofusCycle>,
    @InjectRepository(LaofusPendingOrder) private readonly pendingRepo: Repository<LaofusPendingOrder>,
    @InjectRepository(LaofusEvent) private readonly eventRepo: Repository<LaofusEvent>,
  ) {}

  // ───────── 조회 ─────────

  async overview() {
    const state = await this.getState();
    const [lastCycle, pending, events] = await Promise.all([
      this.cycleRepo.findOne({ where: { symbol: SYMBOL }, order: { cycleNo: 'DESC' } }),
      this.pendingRepo.count({ where: { status: 'PENDING' } }),
      this.eventRepo
        .createQueryBuilder('e')
        .where(`e.message LIKE '[앱]%'`)
        .orWhere(`e.message LIKE '=== 엔진 실행 (LIVE%'`)
        .orderBy('e.id', 'DESC')
        .take(15)
        .getMany(),
    ]);
    return {
      phase: phaseOf(state),
      state: {
        cycleNo: state.cycleNo,
        t: Number(state.t),
        quantity: Number(state.quantity),
        avgPrice: Number(state.avgPrice),
        cash: Number(state.cash),
        principal: Number(state.principal),
        cycleDone: state.cycleDone,
        paused: state.paused,
      },
      lastCycle: lastCycle
        ? {
            cycleNo: lastCycle.cycleNo,
            startDate: lastCycle.startDate,
            endDate: lastCycle.endDate,
            principal: Number(lastCycle.principal),
            profit: lastCycle.profit === null ? null : Number(lastCycle.profit),
            profitPct: lastCycle.profitPct === null ? null : Number(lastCycle.profitPct),
          }
        : null,
      pendingCount: pending,
      engineRunning: this.engine.isRunning,
      liveProcess: process.env.LAOFUS_LIVE === 'true',
      nextRunAt: this.nextRunAt(),
      events: events.map((e) => ({ id: e.id, ts: e.ts.toISOString(), level: e.level, message: e.message })),
    };
  }

  // ───────── 미리보기(점검) ─────────

  async preview(action: OpsAction, principal?: number, opts: { dryRun?: boolean } = {}): Promise<OpsPreview> {
    if (!OPS_ACTIONS.includes(action)) throw new BadRequestException(`알 수 없는 작업: ${action}`);
    const state = await this.getState();
    const phase = phaseOf(state);
    const checks: OpsCheck[] = [];
    const preview: Record<string, unknown> = {};
    let lines: string[] | undefined;

    const allowed: Record<OpsAction, OpsPhase[]> = {
      'start-cycle': ['waiting'],
      'end-cycle': ['running', 'paused'],
      pause: ['running'],
      resume: ['paused'],
      run: ['running'],
    };
    const phaseLabel: Record<OpsPhase, string> = {
      running: '진행 중',
      paused: '일시정지',
      waiting: '재개 대기(사이클 종료)',
    };
    checks.push({
      key: 'phase',
      ok: allowed[action].includes(phase),
      label: '지금 상태에서 가능',
      detail: `현재 ${phaseLabel[phase]}`,
    });
    checks.push({
      key: 'engine',
      ok: !this.engine.isRunning && !this.busy,
      label: '동시 실행 없음',
      detail: this.engine.isRunning
        ? '엔진 실행 중 — 잠시 뒤 다시'
        : this.busy
          ? '다른 운영 작업 처리 중'
          : '엔진 대기 중',
    });

    if (action === 'pause') {
      preview.note =
        '체결 회수만 하고 새 주문은 내지 않아요. 스케줄러·계좌 일별 기록은 계속돼요. 이미 낸 대기 주문은 그대로예요.';
    }

    if (action === 'resume' || action === 'run') {
      checks.push(await this.holdingCheck(state));
      const totalCash = Number(await this.toss.getBuyingPower('USD'));
      const cash = Number(state.cash);
      checks.push({
        key: 'cash',
        ok: totalCash >= cash,
        label: '예수금 ≥ 라오어 잔금',
        detail: `${usd(totalCash)} ${totalCash >= cash ? '≥' : '<'} ${usd(cash)}`,
      });
      checks.push(this.liveCheck());
      preview.nextRunAt = this.nextRunAt();
    }

    if (action === 'run' && opts.dryRun !== false && checks.every((c) => c.ok)) {
      // 실제 주문 없이 엔진을 그대로 돌려 낼 주문 줄을 얻는다(체결 회수는 평소처럼 반영됨)
      lines = await this.engine.run({ live: false, force: true, injectedPrice: null });
    }

    if (action === 'end-cycle') {
      const pending = await this.pendingRepo.count({ where: { status: 'PENDING' } });
      checks.push({ key: 'pending', ok: pending === 0, label: '대기 주문 없음', detail: `${pending}건` });
      const openCycle = await this.openCycle();
      checks.push({
        key: 'openCycle',
        ok: !!openCycle,
        label: '진행 중인 사이클 기록',
        detail: openCycle ? `${openCycle.cycleNo}차 (${openCycle.startDate} 시작)` : '열린 사이클 없음',
      });
      if (openCycle) {
        const cash = Number(state.cash);
        const quantity = Number(state.quantity);
        const avgPrice = Number(state.avgPrice);
        const cyclePrincipal = Number(openCycle.principal);
        Object.assign(preview, {
          cycleNo: openCycle.cycleNo,
          t: Number(state.t),
          cash,
          principal: cyclePrincipal,
          quantity,
          avgPrice,
          endDate: kstDate(),
          ...computeCycleProfit({ cash, principal: cyclePrincipal, quantity, avgPrice }),
        });
      }
    }

    if (action === 'start-cycle') {
      const p = Number(principal);
      const [priceRes, totalCashStr, pending, pool, dcaSpent, holding, lastCycle] = await Promise.all([
        this.toss.getPrice(SYMBOL),
        this.toss.getBuyingPower('USD'),
        this.pendingRepo.count({ where: { status: 'PENDING' } }),
        this.vrPool(),
        this.dcaSpent(),
        this.toss.getHolding(SYMBOL),
        this.cycleRepo.findOne({ where: { symbol: SYMBOL }, order: { cycleNo: 'DESC' } }),
      ]);
      const price = Number(priceRes.lastPrice);
      const totalCash = Number(totalCashStr);
      const minPrincipal = minPrincipalFor(price);
      const valid = Number.isFinite(p) && p > 0;

      checks.push({
        key: 'minPrincipal',
        ok: valid && p >= minPrincipal,
        label: '최소 원금',
        detail: `${valid ? usd(p) : '미입력'} ${valid && p >= minPrincipal ? '≥' : '<'} ${usd(minPrincipal)} (현재가 ${usd(price)}×${MIN_PRINCIPAL_PRICE_MULTIPLE})`,
      });
      checks.push({ key: 'pending', ok: pending === 0, label: '대기 주문 없음', detail: `${pending}건` });

      // 이월잔고는 기록(engine_state) 그대로 — 계좌와 다르면 엔진이 첫 실행에서 주문을 멈추므로 시작 전에 막는다
      const dbQty = Number(state.quantity);
      const accQty = holding ? Number(holding.quantity) : 0;
      const sameQty = Math.abs(accQty - dbQty) <= QTY_TOLERANCE;
      const carryQty = dbQty;
      const carryAvg = Number(state.avgPrice);
      checks.push({
        key: 'holding',
        ok: sameQty,
        label: '보유 수량 일치',
        detail: `토스 ${accQty} ${sameQty ? '=' : '≠'} 기록 ${dbQty}`,
      });

      const cashPlan = computeStartCash({ totalCash, principal: valid ? p : 0, pool, dcaSpent });
      checks.push({
        key: 'cash',
        ok: valid && cashPlan.ok,
        label: '예수금 충분',
        detail: `VR 몫 ${usd(cashPlan.vrCashAfter + dcaSpent)} ${cashPlan.ok ? '≥' : '<'} Pool ${usd(pool)}${
          cashPlan.ok ? '' : ` (${usd(-cashPlan.margin)} 부족)`
        }`,
      });
      checks.push(this.liveCheck());

      const nextCycleNo = Math.max(state.cycleNo, lastCycle?.cycleNo ?? 0) + 1;
      Object.assign(preview, {
        cycleNo: nextCycleNo,
        principal: valid ? p : null,
        defaultPrincipal: lastCycle ? Number(lastCycle.principal) : Number(state.principal),
        price,
        minPrincipal,
        maxPrincipal: cashPlan.maxPrincipal,
        totalCash,
        laofusCashBefore: Number(state.cash),
        laofusCashAfter: valid ? p : null,
        vrCashBefore: round2(totalCash - Number(state.cash)),
        vrCashAfter: cashPlan.vrCashAfter,
        dcaSpent,
        pool,
        margin: cashPlan.margin,
        carryQty,
        carryAvg,
        nextRunAt: this.nextRunAt(),
      });
    }

    return {
      action,
      phase,
      checks,
      canRun: checks.every((c) => c.ok),
      preview,
      lines,
      checkedAt: new Date().toISOString(),
    };
  }

  // ───────── 실행 ─────────

  async execute(action: OpsAction, principal?: number): Promise<{ message: string; lines?: string[] }> {
    if (this.busy) throw new ConflictException('다른 운영 작업을 처리하고 있어요. 잠시 뒤 다시 해 주세요.');
    // 실행 직전에 다시 점검 — 미리보기 이후 계좌·상태가 바뀌었을 수 있다(지금 실행은 dry-run 생략)
    const check = await this.preview(action, principal, { dryRun: false });
    if (this.busy) throw new ConflictException('다른 운영 작업을 처리하고 있어요. 잠시 뒤 다시 해 주세요.');
    this.busy = true;
    try {
      const failed = check.checks.filter((c) => !c.ok);
      if (failed.length > 0) {
        throw new BadRequestException(
          `점검을 통과하지 못했어요: ${failed.map((c) => `${c.label}(${c.detail})`).join(', ')}`,
        );
      }
      switch (action) {
        case 'pause':
          return await this.doPause();
        case 'resume':
          return await this.doResume();
        case 'end-cycle':
          return await this.doEndCycle();
        case 'start-cycle':
          return await this.doStartCycle(check);
        case 'run':
          return await this.doRun();
      }
    } finally {
      this.busy = false;
    }
  }

  private async doPause() {
    await this.stateRepo.update({ symbol: SYMBOL }, { paused: true });
    await this.appEvent('info', '[앱] 일시정지 — 체결 회수만, 새 주문 없음');
    return { message: '일시정지했어요' };
  }

  private async doResume() {
    await this.stateRepo.update({ symbol: SYMBOL }, { paused: false });
    await this.appEvent('info', '[앱] 재개 — 다음 실행부터 주문');
    return { message: '재개했어요' };
  }

  private async doEndCycle() {
    const state = await this.getState();
    const openCycle = await this.openCycle();
    if (!openCycle) throw new BadRequestException('열린 사이클이 없어요.');
    const cash = Number(state.cash);
    const quantity = Number(state.quantity);
    const avgPrice = Number(state.avgPrice);
    const { profit, profitPct } = computeCycleProfit({
      cash,
      principal: Number(openCycle.principal),
      quantity,
      avgPrice,
    });
    const today = kstDate();
    await this.ds.transaction(async (m) => {
      await m.getRepository(LaofusCycle).update(openCycle.id, {
        endDate: today,
        profit: String(profit),
        profitPct: String(profitPct),
      });
      // scripts/end-cycle.ts와 같은 처리: 잔금 0(VR 몫으로), 보유는 팔지 않고 기록용으로 유지
      await m
        .getRepository(LaofusEngineState)
        .update({ symbol: SYMBOL }, { cycleDone: true, paused: false, cash: '0' });
      await m.getRepository(LaofusEvent).save({
        level: 'info',
        source: 'engine',
        message:
          `[앱] ${openCycle.cycleNo}차 사이클 종료 · 순이익 ${usd(profit)} (${(profitPct * 100).toFixed(2)}%) — ` +
          `잔금 ${usd(cash)}은 VR 몫으로, 보유 ${quantity}주 @ ${usd(avgPrice)}는 팔지 않고 기록으로 유지`,
      });
    });
    return { message: `${openCycle.cycleNo}차 사이클을 종료했어요` };
  }

  private async doStartCycle(check: OpsPreview) {
    const pv = check.preview as {
      cycleNo: number;
      principal: number;
      carryQty: number;
      carryAvg: number;
    };
    const state = await this.getState();
    const today = kstDate();
    await this.ds.transaction(async (m) => {
      // 종료 처리 없이 남아 있는 열린 사이클이 있으면 같은 공식으로 닫는다(정상 흐름에선 없음)
      const open = await m
        .getRepository(LaofusCycle)
        .findOne({ where: { symbol: SYMBOL, endDate: IsNull() }, order: { cycleNo: 'DESC' } });
      if (open) {
        const r = computeCycleProfit({
          cash: Number(state.cash),
          principal: Number(open.principal),
          quantity: Number(state.quantity),
          avgPrice: Number(state.avgPrice),
        });
        await m
          .getRepository(LaofusCycle)
          .update(open.id, { endDate: today, profit: String(r.profit), profitPct: String(r.profitPct) });
      }
      await m.getRepository(LaofusCycle).save({
        symbol: SYMBOL,
        cycleNo: pv.cycleNo,
        startDate: today,
        principal: String(pv.principal),
      });
      await m.getRepository(LaofusEngineState).update(
        { symbol: SYMBOL },
        {
          cycleNo: pv.cycleNo,
          t: '0',
          cash: String(pv.principal),
          principal: String(pv.principal),
          quantity: String(pv.carryQty),
          avgPrice: String(pv.carryAvg),
          cycleDone: false,
          paused: false,
          lastBuyDecisionUsDate: null,
          lastSellDecisionUsDate: null,
        },
      );
      await m.getRepository(LaofusEvent).save({
        level: 'info',
        source: 'engine',
        message: `[앱] ${pv.cycleNo}차 사이클 시작 · 원금 ${usd(pv.principal)} · 이월 ${pv.carryQty}주 @ ${usd(pv.carryAvg)}`,
      });
    });
    return { message: `${pv.cycleNo}차 사이클을 시작했어요` };
  }

  private async doRun() {
    await this.appEvent('info', '[앱] 지금 실행(실주문) 요청');
    const lines = await this.engine.run({ live: true, force: true, injectedPrice: null });
    return { message: '실행했어요', lines };
  }

  // ───────── 내부 ─────────

  private async getState(): Promise<LaofusEngineState> {
    const state = await this.stateRepo.findOne({ where: { symbol: SYMBOL } });
    if (!state) throw new BadRequestException('engine_state가 없어요 — 시딩이 필요해요.');
    return state;
  }

  private openCycle() {
    return this.cycleRepo.findOne({ where: { symbol: SYMBOL, endDate: IsNull() }, order: { cycleNo: 'DESC' } });
  }

  private async holdingCheck(state: LaofusEngineState): Promise<OpsCheck> {
    const holding = await this.toss.getHolding(SYMBOL);
    const acc = holding ? Number(holding.quantity) : 0;
    const db = Number(state.quantity);
    const ok = Math.abs(acc - db) <= QTY_TOLERANCE;
    return { key: 'holding', ok, label: '보유 수량 일치', detail: `토스 ${acc} ${ok ? '=' : '≠'} 기록 ${db}` };
  }

  private liveCheck(): OpsCheck {
    const live = process.env.LAOFUS_LIVE === 'true';
    return {
      key: 'live',
      ok: live,
      label: '실주문 서버',
      detail: live ? 'LIVE 프로세스' : '실주문 서버가 아님(LAOFUS_LIVE≠true)',
    };
  }

  /** VR 장부 Pool — VrService.getState()와 같은 기준(마지막 체결의 pool_after, 없으면 열린 사이클 pool_start) */
  private async vrPool(): Promise<number> {
    const fill: { pool: string }[] = await this.ds.query(
      'SELECT pool_after AS pool FROM ad.vr_fills ORDER BY fill_date DESC, id DESC LIMIT 1',
    );
    if (fill[0]) return Number(fill[0].pool);
    const cycle: { pool: string }[] = await this.ds.query(
      'SELECT pool_start AS pool FROM ad.vr_cycles WHERE is_closed = false ORDER BY cycle_no DESC LIMIT 1',
    );
    return cycle[0] ? Number(cycle[0].pool) : 0;
  }

  /** 모으기 누적 매수액 — 같은 달러 예수금에서 나가지만 VR Pool엔 없는 돈 */
  private async dcaSpent(): Promise<number> {
    const r: { spent: string }[] = await this.ds.query(
      'SELECT COALESCE(SUM(amount), 0) AS spent FROM ad.spacex_entries',
    );
    return round2(Number(r[0]?.spent ?? 0));
  }

  private nextRunAt(): string | null {
    try {
      return this.scheduler.getNextRuns()[0]?.at ?? null;
    } catch {
      return null;
    }
  }

  private async appEvent(level: 'info' | 'warn', message: string) {
    this.logger.log(message);
    await this.eventRepo.save(this.eventRepo.create({ level, source: 'engine', message, runId: null }));
  }
}

function kstDate(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(d);
}
