import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Like, Repository } from 'typeorm';
import { TossClientService, TossOrder } from '@shared/toss/toss-client.service';
import {
  applyFill,
  belowDeviationPrice,
  canceledOrdersToReplace,
  capBuyPrice,
  capSellPrice,
  computeBuyLocLegs,
  computeCycleStartLegs,
  computeIndicators,
  computeSellLocLegs,
  round2,
  round4,
  sortForReconcile,
  tAfterFullSell,
  worstCaseLocSpend,
  Decision,
  ImuState,
} from '../core/engine';
import { activeRegularSession, lastClosedUsDate, orderUsDate, UsMarketCalendar } from '../core/marketTime';
import {
  computeReverseLegs,
  isExhausted,
  isReverseKind,
  reverseExitPrice,
  reverseStarPrice,
  reverseTAfterFill,
  shouldExitReverse,
  REVERSE_STAR_DAYS,
} from '../core/reverse';
import { LaofusEngineState } from '../entities/engine-state.entity';
import { LaofusCycle } from '../entities/cycle.entity';
import { LaofusTrade } from '../entities/trade.entity';
import { LaofusEvent } from '../entities/event.entity';
import { LaofusPendingOrder } from '../entities/pending-order.entity';
import { LaofusAccountSnapshot } from '../entities/account-snapshot.entity';

/** 회수/기록에 필요한 판단 컨텍스트 (BuyDecision | SellDecision 재구성용) */
type FillDecision = Extract<Decision, { action: 'BUY' } | { action: 'SELL' }>;

const SYMBOL = 'SOXL';

/** 접수조차 못 한 주문의 orderId 앞머리 — 장중 확인 때 취소된 주문과 똑같이 다시 건다 */
const UNPLACED_PREFIX = 'unplaced-';

/** 놓친 접수를 다시 시도하는 첫 간격 — 실패할 때마다 두 배로 늘린다 */
const RETRY_BASE_MS = 30 * 60_000;

export interface ReconcileOptions {
  replaceCanceled?: boolean;
  checkMode?: boolean;
  quiet?: boolean;
}

interface NewOrder {
  side: 'BUY' | 'SELL';
  kind: string;
  quantity: number;
  price: number;
  clientOrderId: string;
  tAfter: number;
  /** false면 접수에 실패해도 다시 걸지 않는다(현재가보다 20% 넘게 낮아 증권사가 받지 않는 매수) */
  retry?: boolean;
}

interface PlaceContext {
  T: number;
  cycleId: number;
  runId: string | null;
  log: (m: string) => void;
}

export interface RunOptions {
  live: boolean;
  force: boolean;
  injectedPrice: number | null;
}

function kstDate(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(d);
}

/**
 * 무매 엔진 — DB(laofus 스키마)가 유일한 상태 원장.
 * 계좌-DB 보유수량 불일치 또는 DB 오류 시 주문 없이 중단 (안전 우선).
 */
@Injectable()
export class LaofusEngineService {
  private readonly logger = new Logger('LaofusEngine');
  private running = false;

  get isRunning(): boolean {
    return this.running;
  }

  constructor(
    private readonly toss: TossClientService,
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(LaofusEngineState) private readonly stateRepo: Repository<LaofusEngineState>,
    @InjectRepository(LaofusCycle) private readonly cycleRepo: Repository<LaofusCycle>,
    @InjectRepository(LaofusTrade) private readonly tradeRepo: Repository<LaofusTrade>,
    @InjectRepository(LaofusEvent) private readonly eventRepo: Repository<LaofusEvent>,
    @InjectRepository(LaofusPendingOrder) private readonly pendingRepo: Repository<LaofusPendingOrder>,
    @InjectRepository(LaofusAccountSnapshot) private readonly snapshotRepo: Repository<LaofusAccountSnapshot>,
  ) {}

  async logSchedulerEvent(level: 'info' | 'warn' | 'error', message: string): Promise<void> {
    await this.event(level, message);
  }

  private async event(level: 'info' | 'warn' | 'error', message: string, runId: string | null = null): Promise<void> {
    this.logger.log(`[${level}] ${message}`);
    try {
      await this.eventRepo.save(this.eventRepo.create({ level, source: 'engine', message, runId }));
    } catch (e) {
      this.logger.error(`이벤트 기록 실패: ${e}`);
    }
  }

  /** 가장 최근 완결된 일봉의 종가(usDate 장은 제외) — 사이클시작 큰수매수의 기준가로 사용 */
  private async getPreviousClose(usDate: string): Promise<number> {
    const [prev] = await this.recentCloses(1, usDate);
    if (prev === undefined) throw new Error('전일 종가를 찾을 수 없습니다(캔들 데이터 부족)');
    return prev;
  }

  /** 그날(usDate) 이미 살아 있거나 체결된 주문이 있는 방향 — 있으면 [지금 실행]이라도 또 내지 않는다 */
  async placedSides(usDate: string): Promise<{ BUY: number; SELL: number }> {
    const rows = await this.pendingRepo.find({
      where: { symbol: SYMBOL, clientOrderId: Like(`imu-${usDate.replaceAll('-', '')}-%`) },
    });
    const count = (side: string) => rows.filter((r) => r.side === side && r.status !== 'FAILED').length;
    return { BUY: count('BUY'), SELL: count('SELL') };
  }

  /** 지금 내는 주문이 들어갈 미국 거래일 (휴장이면 null) */
  async currentOrderDate(): Promise<string | null> {
    return orderUsDate((await this.toss.getUsMarketCalendar()) as UsMarketCalendar);
  }

  /** 응답이 끊겨 기록되지 않은 LOC 주문이 토스에 열려 있는지 — 있으면 중복을 막으려고 그 방향은 접수하지 않는다 */
  private async hasUnknownOpenOrder(side: 'BUY' | 'SELL', runId: string | null): Promise<boolean> {
    const open = (await this.toss.getOrders('OPEN', { symbol: SYMBOL })).orders.filter(
      (o) => o.side === side && o.timeInForce === 'CLS',
    );
    if (open.length === 0) return false;
    const known = new Set((await this.pendingRepo.find({ where: { status: 'PENDING' } })).map((r) => r.orderId));
    const unknown = open.filter((o) => !known.has(o.orderId));
    if (unknown.length === 0) return false;
    await this.event(
      'error',
      `기록에 없는 ${side === 'BUY' ? '매수' : '매도'} LOC ${unknown.length}건이 토스에 열려 있음 — 중복을 막으려고 접수하지 않음 (${unknown[0]!.orderId})`,
      runId,
    );
    return true;
  }

  private send(o: Pick<NewOrder, 'side' | 'kind' | 'quantity' | 'price' | 'clientOrderId'>): Promise<TossOrder> {
    const args = [SYMBOL, String(o.quantity), String(o.price), o.clientOrderId] as const;
    if (o.side === 'BUY') return this.toss.buyLoc(...args);
    return o.kind === '전량매도' ? this.toss.sellByLimit(...args) : this.toss.sellLoc(...args);
  }

  /**
   * 주문을 차례로 접수하고 원장에 남긴다. 하나가 실패해도 나머지는 계속 낸다.
   * 일부만 실패하면 그 주문을 FAILED로 남겨 장중 확인(replaceCanceledOrders)이 다시 걸고,
   * 전부 실패하면 아무것도 남기지 않아 runIfMissed가 처음부터 다시 접수한다.
   */
  private async placeOrders(orders: NewOrder[], ctx: PlaceContext): Promise<number> {
    const failed: NewOrder[] = [];
    let placedCount = 0;
    for (const o of orders) {
      const label = `${o.kind} ${o.quantity}주 @ $${o.price}`;
      let placed: { orderId: string };
      try {
        placed = await this.send(o);
      } catch (e) {
        await this.event(
          o.kind.includes('분할') || o.retry === false ? 'warn' : 'error',
          `접수 실패: ${label} — ${e instanceof Error ? e.message : e}`,
          ctx.runId,
        );
        if (o.retry !== false) failed.push(o);
        continue;
      }
      placedCount += 1;
      ctx.log(`${o.side === 'BUY' ? '매수' : '매도'} 접수: ${label} — ${placed.orderId}`);
      await this.pendingRepo.save({
        orderId: placed.orderId,
        clientOrderId: o.clientOrderId,
        symbol: SYMBOL,
        side: o.side,
        kind: o.kind,
        tBefore: String(ctx.T),
        tAfter: String(o.tAfter),
        requestAmount: o.side === 'BUY' ? String(round2(o.quantity * o.price)) : null,
        requestQuantity: o.side === 'BUY' ? null : String(o.quantity),
        cycleId: ctx.cycleId,
        status: 'PENDING',
      });
    }
    if (placedCount === 0) return 0;
    for (const o of failed) {
      await this.pendingRepo.save({
        orderId: `${UNPLACED_PREFIX}${o.clientOrderId}-${randomUUID().slice(0, 6)}`,
        clientOrderId: o.clientOrderId,
        symbol: SYMBOL,
        side: o.side,
        kind: o.kind,
        tBefore: String(ctx.T),
        tAfter: String(o.tAfter),
        // 다시 걸 때 가격·수량을 되살릴 수 있게 둘 다 남긴다
        requestAmount: String(round2(o.quantity * o.price)),
        requestQuantity: String(o.quantity),
        cycleId: ctx.cycleId,
        status: 'FAILED',
      });
    }
    return placedCount;
  }

  private async recordFill(
    decisionIn: FillDecision,
    filled: TossOrder,
    runId: string | null,
    pendingId: number | null,
  ): Promise<string> {
    const row = await this.stateRepo.findOne({ where: { symbol: SYMBOL } });
    if (!row) throw new Error('engine_state 행 없음 — 체결 반영 불가');
    const s: ImuState = {
      cycle: row.cycleNo,
      T: Number(row.t),
      quantity: Number(row.quantity),
      avgPrice: Number(row.avgPrice),
      cash: Number(row.cash),
      principal: Number(row.principal),
    };

    let tAfter = decisionIn.tAfter;
    if (decisionIn.action === 'BUY' && (decisionIn.kind === '전액' || decisionIn.kind === '절반')) {
      tAfter = round4(s.T + (decisionIn.kind === '절반' ? 0.5 : 1));
    } else if (decisionIn.action === 'BUY' && decisionIn.kind === '분할') {
      // 분할 사다리 체결은 T를 올리지 않는다 — 접수 시점 T로 되돌리면 같은 날 앞서 반영된 별지점·평단 체결의 T가 깎이므로 현재 T 유지
      tAfter = s.T;
    } else if (decisionIn.action === 'SELL' && decisionIn.kind === '쿼터매도') {
      tAfter = round4(s.T * 0.75);
    } else if (decisionIn.action === 'SELL' && decisionIn.kind === '전량매도') {
      // 쿼터 물량이 남으면 사이클을 이어간다(보유 0이면 applyFill이 T=0)
      tAfter = tAfterFullSell(s.T, Number(filled.execution.filledQuantity), decisionIn.quantity);
    } else if (isReverseKind(decisionIn.kind)) {
      // 리버스: 체결 시점 T 기준(매도 ×0.9, 쿼터매수 T+(20−T)×0.25, 분할 그대로)
      tAfter = reverseTAfterFill(decisionIn.kind, s.T);
    }
    const d: FillDecision = tAfter === decisionIn.tAfter ? decisionIn : { ...decisionIn, tAfter };

    const fq = Number(filled.execution.filledQuantity);
    const fp = Number(filled.execution.averageFilledPrice);
    const fa = Number(filled.execution.filledAmount);

    const next = applyFill(s, d, { quantity: fq, price: fp, amount: fa });
    const cycleClosed = d.action === 'SELL' && next.quantity === 0;

    const cycle = await this.cycleRepo.findOne({ where: { symbol: SYMBOL, cycleNo: s.cycle } });
    if (!cycle) throw new Error(`cycle ${s.cycle} 행 없음 — 데이터 정합성 오류`);
    const lastSeq = await this.tradeRepo
      .createQueryBuilder('t')
      .select('MAX(t.seq)', 'max')
      .where('t.cycle_id = :cid', { cid: cycle.id })
      .getRawOne<{ max: number | null }>();

    await this.dataSource.transaction(async (em) => {
      const trade = await em.getRepository(LaofusTrade).save({
        cycleId: cycle.id,
        seq: (lastSeq?.max ?? 0) + 1,
        date: kstDate(),
        kind: d.kind,
        side: d.action,
        price: String(fp),
        quantity: String(fq),
        amount: String(fa),
        tBefore: String(s.T),
        tAfter: String(next.T),
        avgAfter: String(next.avgPrice),
        qtyAfter: String(next.quantity),
        cashAfter: String(next.cash),
        orderId: filled.orderId,
      });
      await em.getRepository(LaofusEngineState).update(
        { symbol: SYMBOL },
        {
          t: String(next.T),
          quantity: String(next.quantity),
          avgPrice: String(next.avgPrice),
          cash: String(next.cash),
          cycleDone: cycleClosed,
          ...(d.kind === '리버스첫매도' ? { reverseFirstSold: true } : {}),
        },
      );
      if (pendingId !== null) {
        await em
          .getRepository(LaofusPendingOrder)
          .update({ id: pendingId }, { status: 'APPLIED', appliedTradeId: trade.id });
      }
      if (cycleClosed) {
        const sums = await em
          .getRepository(LaofusTrade)
          .createQueryBuilder('t')
          .select('t.side', 'side')
          .addSelect('SUM(t.amount)', 'sum')
          .where('t.cycle_id = :cid', { cid: cycle.id })
          .groupBy('t.side')
          .getRawMany<{ side: string; sum: string }>();
        const buySum = Number(sums.find((x) => x.side === 'BUY')?.sum ?? 0);
        const sellSum = Number(sums.find((x) => x.side === 'SELL')?.sum ?? 0);
        const profit = Math.round((sellSum - buySum) * 100) / 100;
        await em.getRepository(LaofusCycle).update(
          { id: cycle.id },
          {
            endDate: kstDate(),
            profit: String(profit),
            profitPct: String(Math.round((profit / Number(cycle.principal)) * 1e4) / 1e4),
          },
        );
      }
    });

    const desc =
      d.action === 'BUY'
        ? `매수(${d.kind}) $${d.amountUsd} → T ${s.T} → ${next.T}`
        : `매도(${d.kind}) ${d.quantity}주 → T ${s.T} → ${next.T}`;
    const summary =
      `체결 완료: ${desc} | ${fq}주 @ $${fp} = $${fa} | 이후 T=${next.T}, 보유=${next.quantity}, 평단=$${next.avgPrice}, 잔금=$${next.cash}` +
      (cycleClosed ? ' | 사이클 종료 — 다음 시작은 수동 확인' : '');
    await this.event('info', summary, runId);
    return summary;
  }

  private toDecision(p: LaofusPendingOrder): FillDecision {
    return p.side === 'BUY'
      ? {
          action: 'BUY',
          amountUsd: Number(p.requestAmount),
          kind: p.kind as Extract<FillDecision, { action: 'BUY' }>['kind'],
          tAfter: Number(p.tAfter),
        }
      : {
          action: 'SELL',
          quantity: Number(p.requestQuantity),
          kind: p.kind as Extract<FillDecision, { action: 'SELL' }>['kind'],
          tAfter: Number(p.tAfter),
        };
  }

  /** 체결을 회수하고, 아직 결과가 나오지 않은 주문을 돌려준다 */
  private async reconcile(runId: string | null, log: (m: string) => void): Promise<LaofusPendingOrder[]> {
    const pendings = sortForReconcile(
      await this.pendingRepo.find({ where: { status: 'PENDING' }, order: { id: 'ASC' } }),
    );
    const remaining: LaofusPendingOrder[] = [];
    for (const p of pendings) {
      try {
        const order = await this.toss.getOrder(p.orderId);
        const partialQty = Number(order.execution.filledQuantity);
        if (order.status === 'FILLED') {
          const summary = await this.recordFill(this.toDecision(p), order, runId, p.id);
          log(`회수 반영: ${summary}`);
        } else if (['CANCELED', 'REJECTED'].includes(order.status)) {
          if (partialQty > 0) {
            const summary = await this.recordFill(this.toDecision(p), order, runId, p.id);
            await this.event('warn', `주문 ${order.status}(부분 체결 반영): ${p.orderId} — ${summary}`, runId);
          } else {
            await this.pendingRepo.update({ id: p.id }, { status: 'FAILED' });
            await this.event('error', `주문 ${order.status} — 미체결 종료: ${p.kind} (${p.orderId})`, runId);
          }
        } else {
          remaining.push(p);
          log(`체결 대기 중: ${p.kind} ${p.side} (${order.status}, 주문 ${p.orderId.slice(0, 12)}…)`);
        }
      } catch (e) {
        remaining.push(p);
        await this.event('error', `회수 조회 실패: ${p.orderId} — ${e instanceof Error ? e.message : e}`, runId);
      }
    }
    return remaining;
  }

  /**
   * 정규장 중, 체결 없이 취소된 그날 주문을 지금 시세에 맞춰 같은 수량으로 다시 건다.
   * 매수는 원래 주문가에서 현재가 +20%까지 내리기만, 매도는 현재가 −20%까지 올리기만 하므로
   * 원래 주문표보다 비싸게 사거나 싸게 팔지 않는다.
   */
  private async replaceCanceledOrders(runId: string, log: (m: string) => void): Promise<void> {
    const row = await this.stateRepo.findOne({ where: { symbol: SYMBOL } });
    if (!row || row.cycleDone || row.paused || row.modePrompt) return;
    const session = activeRegularSession((await this.toss.getUsMarketCalendar()) as UsMarketCalendar);
    if (!session.active || !session.usDate) return;

    const rows = await this.pendingRepo.find({
      where: { symbol: SYMBOL, clientOrderId: Like(`imu-${session.usDate.replaceAll('-', '')}-%`) },
    });
    const targets = canceledOrdersToReplace(rows, session.usDate).filter(
      ({ last }) => isReverseKind(last.kind) === (row.mode === 'reverse'),
    );
    if (targets.length === 0) return;

    const holding = await this.toss.getHolding(SYMBOL);
    const actualQty = holding ? Number(holding.quantity) : 0;
    if (Math.abs(actualQty - Number(row.quantity)) > 0.0001) {
      await this.event(
        'error',
        `취소된 주문 재접수 중단 — 계좌 보유(${actualQty})와 DB(${Number(row.quantity)}) 불일치`,
        runId,
      );
      return;
    }

    const refPrice = Number((await this.toss.getPrice(SYMBOL)).lastPrice);
    if (!(refPrice > 0)) throw new Error('취소된 주문 재접수 중단 — 현재가 조회 실패');

    // 앞선 재접수가 토스에는 들어갔는데 응답이 끊겨 기록되지 않았을 수 있다 — 기록에 없는 같은 주문이 열려 있으면 또 걸지 않는다
    const known = new Set(rows.map((r) => r.orderId));
    const unknownOpen = (await this.toss.getOrders('OPEN', { symbol: SYMBOL })).orders.filter(
      (o) => !known.has(o.orderId),
    );

    const legs: { p: LaofusPendingOrder; clientOrderId: string; quantity: number; orderPrice: number }[] = [];
    for (const { original, last, clientOrderId } of targets) {
      const { quantity, price } = await this.originalOrder(original);
      const dup = unknownOpen.findIndex((o) => o.side === last.side && Number(o.quantity) === quantity);
      if (dup >= 0) {
        const [o] = unknownOpen.splice(dup, 1);
        await this.event(
          'error',
          `취소된 주문 재접수 스킵 — 기록에 없는 같은 주문이 열려 있음: ${last.kind} ${quantity}주 (${o!.orderId})`,
          runId,
        );
        continue;
      }
      const cap = last.side === 'BUY' ? capBuyPrice : capSellPrice;
      legs.push({ p: last, clientOrderId, quantity, orderPrice: cap(price, refPrice).price });
    }

    await this.placeReplacements(
      legs.filter((l) => l.p.side === 'SELL'),
      refPrice,
      runId,
      log,
    );

    const buys = legs.filter((l) => l.p.side === 'BUY');
    if (buys.length === 0) return;
    const total = worstCaseLocSpend(buys);
    const bp = Number(await this.toss.getBuyingPower('USD'));
    if (bp < total) {
      await this.event('error', `취소된 매수 재접수 스킵 — 매수가능금액 $${bp} < $${total}`, runId);
      return;
    }
    await this.placeReplacements(buys, refPrice, runId, log);
  }

  /** 처음 내려던 주문의 수량·가격 — 접수조차 못 한 주문은 토스에 없어 원장 값으로 되살린다 */
  private async originalOrder(p: LaofusPendingOrder): Promise<{ quantity: number; price: number }> {
    if (p.orderId.startsWith(UNPLACED_PREFIX)) {
      const quantity = Number(p.requestQuantity);
      return { quantity, price: round2(Number(p.requestAmount) / quantity) };
    }
    const order = await this.toss.getOrder(p.orderId);
    return { quantity: Number(order.quantity), price: Number(order.price) };
  }

  private async placeReplacements(
    legs: { p: LaofusPendingOrder; clientOrderId: string; quantity: number; orderPrice: number }[],
    refPrice: number,
    runId: string,
    log: (m: string) => void,
  ): Promise<void> {
    const placedQty: number[] = [];
    for (const { p, clientOrderId, quantity, orderPrice } of legs) {
      const isBuy = p.side === 'BUY';
      try {
        const placed = await this.send({
          side: isBuy ? 'BUY' : 'SELL',
          kind: p.kind,
          quantity,
          price: orderPrice,
          clientOrderId,
        });
        await this.pendingRepo.save({
          orderId: placed.orderId,
          clientOrderId,
          symbol: SYMBOL,
          side: p.side,
          kind: p.kind,
          tBefore: p.tBefore,
          tAfter: p.tAfter,
          requestAmount: isBuy ? String(round2(quantity * orderPrice)) : null,
          requestQuantity: isBuy ? null : String(quantity),
          cycleId: p.cycleId,
          status: 'PENDING',
        });
        placedQty.push(quantity);
        log(`취소된 주문 재접수: ${p.kind} ${quantity}주 @ $${orderPrice} — ${placed.orderId}`);
      } catch (e) {
        await this.event(
          'error',
          `취소된 주문 재접수 실패: ${p.kind} ${quantity}주 @ $${orderPrice} — ${e instanceof Error ? e.message : e}`,
          runId,
        );
      }
    }
    if (placedQty.length > 0) {
      await this.event(
        'warn',
        `취소된 ${legs[0]!.p.side === 'BUY' ? '매수' : '매도'} ${placedQty.length}/${legs.length}건 재접수 ` +
          `(${placedQty.reduce((a, q) => a + q, 0)}주, 기준가 $${refPrice})`,
        runId,
      );
    }
  }

  /**
   * @param opts.replaceCanceled 취소된 그날 주문을 다시 건다(실주문) — 정규장 중 회수에서만 켠다
   * @param opts.checkMode 마감 뒤 회수에서 리버스 진입·복귀 확인 요청을 바로 띄운다 — 다음 접수 전에 확인할 수 있게
   * @param opts.quiet 실행·대기 기록을 남기지 않는다(장중 반복 확인용). 체결·취소·오류는 그대로 남긴다
   */
  async reconcileOnly(opts: ReconcileOptions = {}): Promise<string[]> {
    if (this.running) return ['이미 실행 중 — 동시 실행 불가'];
    this.running = true;
    const runId = randomUUID();
    const lines: string[] = [];
    const log = (m: string) => {
      lines.push(m);
      this.logger.log(m);
    };
    try {
      let remaining: LaofusPendingOrder[] = [];
      const hasPending = await this.pendingRepo.exists({ where: { status: 'PENDING' } });
      if (!hasPending) {
        log('회수 대상 없음');
      } else {
        if (!opts.quiet) await this.event('info', '=== 체결 회수 실행 ===', runId);
        remaining = await this.reconcile(runId, log);
        if (remaining.length > 0 && !opts.quiet)
          await this.event('info', `회수 후에도 대기 ${remaining.length}건 — 다음 실행에서 재시도`, runId);
      }
      if (opts.replaceCanceled) await this.replaceCanceledOrders(runId, log);
      if (opts.checkMode) await this.promptModeAfterClose(remaining, runId);
      return lines;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await this.event('error', `회수 오류: ${msg}`, runId);
      lines.push(`오류: ${msg}`);
      return lines;
    } finally {
      this.running = false;
    }
  }

  /** 마감 뒤 그날 종가 주문이 모두 정리됐으면 리버스 진입·복귀 조건을 보고 확인 요청을 띄운다 */
  private async promptModeAfterClose(remaining: LaofusPendingOrder[], runId: string): Promise<void> {
    // 전량매도(DAY 지정가)는 애프터마켓 끝까지 남아 있는 게 정상이다
    if (remaining.some((p) => p.kind !== '전량매도')) return;
    const row = await this.stateRepo.findOne({ where: { symbol: SYMBOL } });
    if (!row || row.cycleDone || row.paused || row.modePrompt) return;
    if (row.mode !== 'reverse') {
      if (isExhausted(Number(row.t))) await this.promptEnterReverse(Number(row.t), runId);
      return;
    }
    if (!row.reverseFirstSold) return;
    const closed = lastClosedUsDate((await this.toss.getUsMarketCalendar()) as UsMarketCalendar);
    const [last] = await this.recentCandles(1, kstDate());
    // 방금 끝난 장의 일봉이 아직 안 올라왔으면 옛 종가로 판단하지 않는다 — 다음 접수 때 다시 본다
    if (!last || last.date !== closed) return;
    if (shouldExitReverse(last.close, Number(row.avgPrice))) {
      await this.promptExitReverse(last.close, Number(row.avgPrice), runId);
    }
  }

  private async promptEnterReverse(T: number, runId: string): Promise<void> {
    await this.stateRepo.update({ symbol: SYMBOL }, { modePrompt: 'enter-reverse' });
    await this.event('warn', `소진(T=${T} > 19) — 리버스모드 전환 확인 필요. 확인 전까지 새 주문 없음`, runId);
  }

  private async promptExitReverse(lastClose: number, avgPrice: number, runId: string): Promise<void> {
    await this.stateRepo.update({ symbol: SYMBOL }, { modePrompt: 'exit-reverse' });
    await this.event(
      'warn',
      `리버스 복귀 조건 충족(종가 $${lastClose} > 평단×0.8 $${reverseExitPrice(avgPrice)}) — 일반모드 복귀 확인 필요. 확인 전까지 새 주문 없음`,
      runId,
    );
  }

  private retry = { key: '', count: 0, lastAt: 0 };

  /**
   * 정해진 시각의 접수가 실패했거나 모드 확인을 기다리느라 넘어갔으면 다시 접수한다(실주문).
   * 매수·매도 어느 한쪽이라도 그날 접수 표시가 없을 때만 돌고, 실패가 이어지면 간격을 두 배씩 늘린다.
   */
  async runIfMissed(): Promise<void> {
    if (this.running) return;
    try {
      const row = await this.stateRepo.findOne({ where: { symbol: SYMBOL } });
      if (!row || row.cycleDone || row.paused || row.modePrompt) return;
      const usDate = await this.currentOrderDate();
      if (!usDate) return;
      if (row.lastBuyDecisionUsDate === usDate && row.lastSellDecisionUsDate === usDate) return;

      const key = `${usDate}|${row.cycleNo}|${row.mode}`;
      if (this.retry.key !== key) this.retry = { key, count: 0, lastAt: 0 };
      // 1분 여유 — 크론이 몇 초 일찍 돌아도 그 차례를 건너뛰지 않게
      const wait = this.retry.count === 0 ? 0 : RETRY_BASE_MS * 2 ** (this.retry.count - 1) - 60_000;
      if (Date.now() - this.retry.lastAt < wait) return;
      this.retry = { key, count: this.retry.count + 1, lastAt: Date.now() };
    } catch (e) {
      await this.event('error', `놓친 접수 확인 실패: ${e instanceof Error ? e.message : e}`);
      return;
    }
    await this.run({ live: true, force: false, injectedPrice: null });
  }

  async run(opts: RunOptions): Promise<string[]> {
    if (this.running) return ['이미 실행 중 — 동시 실행 불가'];
    this.running = true;
    const runId = randomUUID();
    const lines: string[] = [];
    const log = (m: string) => {
      lines.push(m);
      this.logger.log(m);
    };
    try {
      const header = `=== 엔진 실행 (${opts.live ? 'LIVE' : 'dry-run'}${opts.force ? ', force' : ''}) ===`;
      lines.push(header);
      await this.event('info', header, runId);

      const remainingPending = await this.reconcile(runId, log);

      const row = await this.stateRepo.findOne({ where: { symbol: SYMBOL } });
      if (!row) {
        await this.event(
          'error',
          'engine_state 행 없음 — 시딩 필요 (yarn workspace @holyseed/backend laofus:seed)',
          runId,
        );
        lines.push('오류: engine_state 없음');
        return lines;
      }

      if (row.cycleDone) {
        await this.event('warn', '사이클 종료 상태 — 다음 사이클 시작(복리 여부)은 수동 확인 필요', runId);
        lines.push('사이클 종료 상태 — 종료');
        return lines;
      }
      if (row.paused) {
        await this.event('warn', '일시정지 상태 — 체결 회수만 하고 새 주문은 내지 않음', runId);
        lines.push('일시정지 상태 — 새 주문 없음');
        return lines;
      }
      const s: ImuState = {
        cycle: row.cycleNo,
        T: Number(row.t),
        quantity: Number(row.quantity),
        avgPrice: Number(row.avgPrice),
        cash: Number(row.cash),
        principal: Number(row.principal),
      };
      const ind = computeIndicators(s);
      log(
        `상태: T=${s.T}, 보유=${s.quantity}, 평단=$${s.avgPrice}, 잔금=$${s.cash} | ` +
          `별지점=$${ind.starPrice}, 1회매수금=$${ind.oneBuyAmount}, 전량매도가=$${ind.fullSellPrice}`,
      );

      const holding = await this.toss.getHolding(SYMBOL);
      const actualQty = holding ? Number(holding.quantity) : 0;
      if (Math.abs(actualQty - s.quantity) > 0.0001) {
        await this.event(
          'error',
          `계좌 보유수량(${actualQty})과 DB 상태(${s.quantity}) 불일치 — 주문 중단, 수동 확인 필요`,
          runId,
        );
        lines.push('오류: 보유수량 불일치');
        return lines;
      }

      const cal = (await this.toss.getUsMarketCalendar()) as UsMarketCalendar;
      const buyUsDate = orderUsDate(cal);
      const usDate = buyUsDate ?? kstDate();
      const placed = await this.placedSides(usDate);
      // 매도를 막는 미회수 주문 — 지난 장의 주문이거나 이미 나간 매도. 방금 낸 오늘 매수는 막지 않는다
      const today = `imu-${usDate.replaceAll('-', '')}-`;
      const sellBlockers = remainingPending.filter(
        (p) => p.side === 'SELL' || !p.clientOrderId.startsWith(today),
      ).length;

      // ── 리버스모드 (방법론 2.소진후 리버스모드, 도입 방식 B: 진입·복귀는 앱에서 확인)
      if (row.modePrompt === 'enter-reverse' && !isExhausted(s.T)) {
        // 확인을 기다리는 사이 전량매도가 체결돼 소진이 풀린 경우
        if (opts.live) await this.stateRepo.update({ symbol: SYMBOL }, { modePrompt: null });
        row.modePrompt = null;
      }
      if (row.modePrompt) {
        const what = row.modePrompt === 'enter-reverse' ? '리버스모드 전환' : '일반모드 복귀';
        await this.event('warn', `${what} 확인 대기 — 앱 운영 화면에서 확인해야 주문을 다시 내요`, runId);
        lines.push(`${what} 확인 대기 — 새 주문 없음`);
        return lines;
      }
      if (row.mode !== 'reverse' && s.T > 0 && isExhausted(s.T)) {
        if (opts.live) {
          await this.promptEnterReverse(s.T, runId);
        }
        lines.push(`소진(T=${s.T}) — 리버스모드 전환 확인 대기`);
        return lines;
      }
      if (row.mode === 'reverse') {
        return await this.runReverse(s, row, opts, runId, log, lines, sellBlockers, buyUsDate, placed);
      }

      if (s.T === 0 || s.quantity <= 0) {
        return await this.runCycleStart(s, opts, runId, log, lines, remainingPending.length, buyUsDate, row, placed);
      }

      if (!opts.live) {
        // 미리보기도 실주문과 같은 기준가 보정(±20%)을 거친 주문가로 보여 준다
        const refPrice = await this.toss
          .getPrice(SYMBOL)
          .then((p) => Number(p.lastPrice))
          .catch(() => null);
        if (placed.BUY > 0) log(`매수 ${placed.BUY}건은 이미 접수돼 또 내지 않음`);
        if (placed.SELL > 0) log(`매도 ${placed.SELL}건은 이미 접수돼 또 내지 않음`);
        for (const leg of placed.BUY > 0 ? [] : computeBuyLocLegs(s, refPrice ?? undefined)) {
          const orderPrice = refPrice !== null ? capBuyPrice(leg.price, refPrice).price : leg.price;
          log(
            `[dry] LOC 매수 예정: ${leg.quantity}주 @ $${orderPrice} (${leg.ladder ? '분할' : leg.halfStep ? '절반' : '전액'} 단위)`,
          );
        }
        for (const leg of placed.SELL > 0 ? [] : computeSellLocLegs(s)) {
          log(`[dry] LOC 매도 예정: ${leg.quantity}주 @ $${leg.price} (${leg.kind})`);
        }
        lines.push('dry-run — 주문 미실행');
        return lines;
      }

      // ── 매수
      if (!opts.force && !buyUsDate) {
        log('매수 스킵: 오늘은 미국 정규장 휴장일');
      } else if (!opts.force && row.lastBuyDecisionUsDate === buyUsDate) {
        log(`매수 스킵: 오늘(${buyUsDate}) 이미 LOC 매수를 접수함`);
      } else if (placed.BUY > 0) {
        await this.stateRepo.update({ symbol: SYMBOL }, { lastBuyDecisionUsDate: usDate });
        log(`매수 스킵: ${usDate} 매수 ${placed.BUY}건이 이미 접수돼 있음`);
        lines.push('매수 스킵 — 이미 접수됨');
      } else if (await this.hasUnknownOpenOrder('BUY', runId)) {
        lines.push('매수 스킵 — 기록에 없는 주문이 열려 있음');
      } else {
        // 가격 괴리로 인한 주문 거부(REJECTED) 대응(2026-09-15 실제 발생) — 현재가 대비
        // leg 가격이 너무 멀면 기준가 근처로 눌러서 접수. 실제 체결가는 recordFill()이
        // 토스 응답의 averageFilledPrice를 쓰므로 이 보정은 원가/평단 계산에 영향 없음.
        // 분할 사다리는 기준가-20% 아래 단을 누르지 않고 아예 빼야 해서(눌러 올리면 예산 초과 체결) 기준가를 먼저 구한다.
        const refPrice = await this.toss
          .getPrice(SYMBOL)
          .then((p) => Number(p.lastPrice))
          .catch(() => null);
        const legs = computeBuyLocLegs(s, refPrice ?? undefined);
        if (legs.length === 0) {
          log('매수 판단: 오늘 걸 LOC 없음 (리버스모드 대상이거나 1주도 안 됨)');
          await this.stateRepo.update({ symbol: SYMBOL }, { lastBuyDecisionUsDate: usDate });
        } else {
          // 매도 leg가 아직 미회수 상태여도 평단가/별지점가 매수 leg는 무조건 접수한다 —
          // 매수는 매도 체결 여부와 무관하게 매일 정해진 대로 나가야 하는 게 원칙이라, 미회수
          // 매도 주문 때문에 매수까지 통째로 밀리면 안 된다는 방침(2026-09-16).
          if (remainingPending.length > 0) {
            await this.event('info', `체결 대기 주문 ${remainingPending.length}건 있지만 매수는 그대로 진행`, runId);
          }
          const orderLegs = legs.map((leg) => {
            const cap = refPrice !== null ? capBuyPrice(leg.price, refPrice) : { price: leg.price, capped: false };
            return { ...leg, orderPrice: cap.price, capped: cap.capped };
          });
          for (const leg of orderLegs) {
            if (leg.capped) {
              await this.event(
                'warn',
                `가격 괴리 보정(<큰수 매수>): ${leg.ladder ? '분할' : leg.halfStep ? '절반' : '전액'} leg $${leg.price} → $${leg.orderPrice} (기준가 $${refPrice})`,
                runId,
              );
            }
          }
          const totalAmount = worstCaseLocSpend(orderLegs);
          const bp = Number(await this.toss.getBuyingPower('USD'));
          if (bp < totalAmount) {
            await this.event('error', `계좌 매수가능금액 $${bp} < 매수 LOC 합계 $${totalAmount} — 매수 스킵`, runId);
            lines.push('매수 스킵 — 매수가능금액 부족');
          } else {
            const cycleRow = await this.cycleRepo.findOne({ where: { symbol: SYMBOL, cycleNo: s.cycle } });
            const count = await this.placeOrders(
              orderLegs.map((leg, i) => ({
                side: 'BUY' as const,
                kind: leg.ladder ? '분할' : leg.halfStep ? '절반' : '전액',
                quantity: leg.quantity,
                price: leg.orderPrice,
                clientOrderId: `${today}b${i + 1}`,
                tAfter: leg.ladder ? s.T : round4(s.T + (leg.halfStep ? 0.5 : 1)),
                retry: refPrice === null || leg.orderPrice >= belowDeviationPrice(refPrice),
              })),
              { T: s.T, cycleId: cycleRow?.id ?? 0, runId, log },
            );
            if (count === 0) {
              await this.event('error', '매수가 한 건도 접수되지 않음 — 다음 확인 때 다시 시도', runId);
              lines.push('오류: 매수 접수 실패');
            } else {
              await this.stateRepo.update({ symbol: SYMBOL }, { lastBuyDecisionUsDate: usDate });
              await this.event('info', `LOC 매수 ${count}건 접수 — 마감 시점 자동 판정, 다음날 개장 후 회수`, runId);
              lines.push(`LOC 매수 ${count}건 접수`);
            }
          }
        }
      }

      // ── 매도
      if (!opts.force && !buyUsDate) {
        log('매도 스킵: 오늘은 미국 정규장 휴장일');
      } else if (!opts.force && row.lastSellDecisionUsDate === buyUsDate) {
        log(`매도 스킵: 오늘(${buyUsDate}) 이미 LOC 매도를 접수함`);
      } else {
        const sellLegs = computeSellLocLegs(s);
        if (sellLegs.length === 0) {
          log('매도 판단: 오늘 걸 LOC 없음 (리버스모드 대상이거나 보유량 없음)');
          await this.stateRepo.update({ symbol: SYMBOL }, { lastSellDecisionUsDate: usDate });
        } else if (placed.SELL > 0) {
          await this.stateRepo.update({ symbol: SYMBOL }, { lastSellDecisionUsDate: usDate });
          log(`매도 스킵: ${usDate} 매도 ${placed.SELL}건이 이미 접수돼 있음`);
          lines.push('매도 스킵 — 이미 접수됨');
        } else if (sellBlockers > 0) {
          await this.event('warn', `체결 대기 주문 ${sellBlockers}건 미회수 — 매도 LOC 스킵`, runId);
          lines.push('매도 스킵 — 미회수 주문 존재');
        } else if (await this.hasUnknownOpenOrder('SELL', runId)) {
          lines.push('매도 스킵 — 기록에 없는 주문이 열려 있음');
        } else {
          const cycleRow = await this.cycleRepo.findOne({ where: { symbol: SYMBOL, cycleNo: s.cycle } });
          const count = await this.placeOrders(
            sellLegs.map((leg, i) => ({
              side: 'SELL' as const,
              kind: leg.kind,
              quantity: leg.quantity,
              price: leg.price,
              clientOrderId: `${today}s${i + 1}`,
              tAfter: round4(s.T * (leg.kind === '쿼터매도' ? 0.75 : 0.25)),
            })),
            { T: s.T, cycleId: cycleRow?.id ?? 0, runId, log },
          );
          if (count === 0) {
            await this.event('error', '매도가 한 건도 접수되지 않음 — 다음 확인 때 다시 시도', runId);
            lines.push('오류: 매도 접수 실패');
          } else {
            await this.stateRepo.update({ symbol: SYMBOL }, { lastSellDecisionUsDate: usDate });
            await this.event('info', `LOC 매도 ${count}건 접수 — 마감 시점 자동 판정, 다음날 개장 후 회수`, runId);
            lines.push(`LOC 매도 ${count}건 접수`);
          }
        }
      }

      return lines;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await this.event('error', `엔진 오류: ${msg}`, runId);
      lines.push(`오류: ${msg}`);
      return lines;
    } finally {
      this.running = false;
    }
  }

  /** 완결된 일봉(최신순) — before(미국 날짜) 이후 장은 아직 안 끝났거나 이제 열릴 장이라 뺀다 */
  private async recentCandles(n: number, before: string): Promise<{ date: string; close: number }[]> {
    const { candles } = await this.toss.getCandles(SYMBOL, '1d', n + 3);
    return candles
      .map((c) => ({ date: c.timestamp.slice(0, 10), close: Number(c.closePrice) }))
      .filter((c) => c.date < before)
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, n);
  }

  private async recentCloses(n: number, before: string): Promise<number[]> {
    return (await this.recentCandles(n, before)).map((c) => c.close);
  }

  /**
   * 리버스모드 하루 실행 — core/reverse.ts 규칙.
   * 첫매도가 체결되기 전: 보유÷10을 기준가×0.8 LOC로 매도만(매수 없음).
   * 이후: 직전 5거래일 종가 평균(별지점) LOC 매도 ÷10 + 잔금÷4 쿼터매수(별지점−0.01 LOC + 분할 사다리).
   * 복귀 조건(직전 종가 > 평단×0.8)이면 주문 없이 확인 대기로 둔다(도입 방식 B).
   * 하루 1회 접수·휴장일 스킵·미회수 매도 대기 시 매도 스킵·매수가능금액 검사는 일반모드와 같다.
   */
  private async runReverse(
    s: ImuState,
    row: LaofusEngineState,
    opts: RunOptions,
    runId: string,
    log: (m: string) => void,
    lines: string[],
    sellBlockers: number,
    buyUsDate: string | null,
    placed: { BUY: number; SELL: number },
  ): Promise<string[]> {
    const usDate = buyUsDate ?? kstDate();
    const closes = await this.recentCloses(REVERSE_STAR_DAYS, usDate);
    const star = reverseStarPrice(closes);
    if (star === null) {
      await this.event(
        'error',
        `리버스 별지점 계산 불가 — 직전 종가 ${closes.length}개(${REVERSE_STAR_DAYS}개 필요), 주문 중단`,
        runId,
      );
      lines.push('오류: 리버스 별지점 계산 불가');
      return lines;
    }
    const lastClose = closes[0]!;
    log(
      `리버스모드: T=${s.T}, 보유=${s.quantity}, 평단=$${s.avgPrice}, 잔금=$${s.cash} | ` +
        `별지점(5일 평균)=$${star}, 직전 종가=$${lastClose}, 복귀선=$${reverseExitPrice(s.avgPrice)} | 첫매도 ${row.reverseFirstSold ? '완료' : '전'}`,
    );

    if (row.reverseFirstSold && shouldExitReverse(lastClose, s.avgPrice)) {
      if (opts.live) await this.promptExitReverse(lastClose, s.avgPrice, runId);
      lines.push('리버스 복귀 조건 충족 — 일반모드 복귀 확인 대기');
      return lines;
    }

    const refPrice = await this.toss
      .getPrice(SYMBOL)
      .then((p) => Number(p.lastPrice))
      .catch(() => lastClose);
    const legs = computeReverseLegs(s, { firstSold: row.reverseFirstSold, refPrice, star });
    const sellOrders = legs.sell.map((l) => ({ ...l, orderPrice: capSellPrice(l.price, refPrice).price }));
    const buyOrders = legs.buy.map((l) => ({ ...l, orderPrice: capBuyPrice(l.price, refPrice).price }));

    if (!opts.live) {
      if (placed.SELL > 0) log(`매도 ${placed.SELL}건은 이미 접수돼 또 내지 않음`);
      if (placed.BUY > 0) log(`매수 ${placed.BUY}건은 이미 접수돼 또 내지 않음`);
      for (const l of placed.SELL > 0 ? [] : sellOrders)
        log(`[dry] LOC 매도 예정: ${l.quantity}주 @ $${l.orderPrice} (${l.kind})`);
      for (const l of placed.BUY > 0 ? [] : buyOrders)
        log(`[dry] LOC 매수 예정: ${l.quantity}주 @ $${l.orderPrice} (${l.kind})`);
      if (sellOrders.length + buyOrders.length === 0) log('[dry] 오늘 걸 리버스 주문 없음');
      lines.push('dry-run — 주문 미실행');
      return lines;
    }

    const cycleRow = await this.cycleRepo.findOne({ where: { symbol: SYMBOL, cycleNo: s.cycle } });
    const ctx: PlaceContext = { T: s.T, cycleId: cycleRow?.id ?? 0, runId, log };
    const prefix = `imu-${usDate.replaceAll('-', '')}-`;
    const markSell = () => this.stateRepo.update({ symbol: SYMBOL }, { lastSellDecisionUsDate: usDate });
    const markBuy = () => this.stateRepo.update({ symbol: SYMBOL }, { lastBuyDecisionUsDate: usDate });

    // ── 매도
    if (!opts.force && !buyUsDate) {
      log('리버스 매도 스킵: 오늘은 미국 정규장 휴장일');
    } else if (!opts.force && row.lastSellDecisionUsDate === buyUsDate) {
      log(`리버스 매도 스킵: 오늘(${buyUsDate}) 이미 접수함`);
    } else if (sellOrders.length === 0) {
      log('리버스 매도: 보유 ÷ 10이 0주 — 매도 없음');
      await markSell();
    } else if (placed.SELL > 0) {
      log(`리버스 매도 스킵: ${usDate} 매도 ${placed.SELL}건이 이미 접수돼 있음`);
      lines.push('리버스 매도 스킵 — 이미 접수됨');
      await markSell();
    } else if (sellBlockers > 0) {
      await this.event('warn', `체결 대기 주문 ${sellBlockers}건 미회수 — 리버스 매도 스킵`, runId);
      lines.push('리버스 매도 스킵 — 미회수 주문 존재');
    } else if (await this.hasUnknownOpenOrder('SELL', runId)) {
      lines.push('리버스 매도 스킵 — 기록에 없는 주문이 열려 있음');
    } else {
      const count = await this.placeOrders(
        sellOrders.map((l, i) => ({
          side: 'SELL' as const,
          kind: l.kind,
          quantity: l.quantity,
          price: l.orderPrice,
          clientOrderId: `${prefix}rs${i + 1}`,
          tAfter: reverseTAfterFill(l.kind, s.T),
        })),
        ctx,
      );
      if (count === 0) {
        await this.event('error', '리버스 매도가 접수되지 않음 — 다음 확인 때 다시 시도', runId);
        lines.push('오류: 리버스 매도 접수 실패');
      } else {
        await markSell();
        await this.event('info', `리버스 LOC 매도 ${count}건 접수`, runId);
        lines.push(`리버스 LOC 매도 ${count}건 접수`);
      }
    }

    // ── 매수 (첫매도 체결 전에는 없음)
    if (!row.reverseFirstSold) {
      log('리버스 첫날 — 매수 없음(첫매도 체결 후부터 쿼터매수)');
      await markBuy();
    } else if (!opts.force && !buyUsDate) {
      log('리버스 매수 스킵: 오늘은 미국 정규장 휴장일');
    } else if (!opts.force && row.lastBuyDecisionUsDate === buyUsDate) {
      log(`리버스 매수 스킵: 오늘(${buyUsDate}) 이미 접수함`);
    } else if (buyOrders.length === 0) {
      log(`리버스 매수: 쿼터매수액 $${round2(s.cash / 4)}로 별지점에서 1주도 못 삼 — 매수 없음`);
      await markBuy();
    } else if (placed.BUY > 0) {
      log(`리버스 매수 스킵: ${usDate} 매수 ${placed.BUY}건이 이미 접수돼 있음`);
      lines.push('리버스 매수 스킵 — 이미 접수됨');
      await markBuy();
    } else if (await this.hasUnknownOpenOrder('BUY', runId)) {
      lines.push('리버스 매수 스킵 — 기록에 없는 주문이 열려 있음');
    } else {
      const total = worstCaseLocSpend(buyOrders);
      const bp = Number(await this.toss.getBuyingPower('USD'));
      if (bp < total) {
        await this.event('error', `계좌 매수가능금액 $${bp} < 리버스 매수 LOC 합계 $${total} — 매수 스킵`, runId);
        lines.push('리버스 매수 스킵 — 매수가능금액 부족');
      } else {
        const count = await this.placeOrders(
          buyOrders.map((l, i) => ({
            side: 'BUY' as const,
            kind: l.kind,
            quantity: l.quantity,
            price: l.orderPrice,
            clientOrderId: `${prefix}rb${i + 1}`,
            tAfter: reverseTAfterFill(l.kind, s.T),
            retry: l.orderPrice >= belowDeviationPrice(refPrice),
          })),
          ctx,
        );
        if (count === 0) {
          await this.event('error', '리버스 매수가 한 건도 접수되지 않음 — 다음 확인 때 다시 시도', runId);
          lines.push('오류: 리버스 매수 접수 실패');
        } else {
          await markBuy();
          await this.event('info', `리버스 LOC 매수 ${count}건 접수`, runId);
          lines.push(`리버스 LOC 매수 ${count}건 접수`);
        }
      }
    }
    return lines;
  }

  /**
   * 사이클 시작(T=0) 또는 보유수량 0 전용 — <큰수 매수> 문서 3줄정리 1번("새사이클 시작은
   * 전날종가+10%에서 LOC 매수로 시작한다")을 그대로 구현. 전일 종가(getPreviousClose()) × 1.10에
   * 온주(정수) 수량으로 LOC 매수를 걸고, 방법론 §5-(1) 매수표대로 그 아래 분할 매수를 1주씩 깐다 —
   * 즉시 체결되는 시장가가 아니라, 그날 종가가 이 가격 이하일 때만 체결되는 LOC. 나머지 매수(별지점/평단)와 동일하게 pending 등록 후 reconcile()이
   * 나중에 회수한다.
   * (예전엔 즉시 시장가(MARKET) + 소수점 수량으로 처리하던 레거시 경로였는데, 문서와 안 맞아
   * 2026-09-23 실주문 실수로 발견·정정함 — 반드시 LOC + 온주로만 매수할 것. 처음엔 장중 현재가를
   * 기준가로 썼다가, 그날 가격이 더 흘러내릴수록 마감 판정 때 거부당할 위험이 있어 전일 종가
   * 고정값으로 다시 수정함 — 같은 날 실제로 발견·정정.)
   */
  private async runCycleStart(
    s: ImuState,
    opts: RunOptions,
    runId: string | null,
    log: (m: string) => void,
    lines: string[],
    remainingPending: number,
    buyUsDate: string | null,
    row: LaofusEngineState,
    already: { BUY: number; SELL: number },
  ): Promise<string[]> {
    const usDate = buyUsDate ?? kstDate();
    // 첫 매수 날은 팔 것이 없으므로 매도도 접수한 것으로 표시한다(놓친 접수로 보고 다시 돌지 않게)
    const markPlaced = () =>
      this.stateRepo.update({ symbol: SYMBOL }, { lastBuyDecisionUsDate: usDate, lastSellDecisionUsDate: usDate });
    if (!opts.force && !buyUsDate) {
      log('사이클시작 매수 스킵: 오늘은 미국 정규장 휴장일');
      lines.push('사이클시작 매수 스킵 — 휴장일');
      return lines;
    }
    if (!opts.force && row.lastBuyDecisionUsDate === buyUsDate) {
      log(`사이클시작 매수 스킵: 오늘(${buyUsDate}) 이미 LOC 매수를 접수함`);
      lines.push('사이클시작 매수 스킵 — 오늘 이미 접수');
      return lines;
    }
    if (already.BUY > 0) {
      if (opts.live) await markPlaced();
      log(`사이클시작 매수 스킵: ${usDate} 매수 ${already.BUY}건이 이미 접수돼 있음`);
      lines.push('사이클시작 매수 스킵 — 이미 접수됨');
      return lines;
    }

    // 문서 원칙("전날종가+10%")대로 전일 종가를 기준가로 쓴다 — 장중 현재가를 쓰면 그날 가격이
    // 더 흘러내릴수록 우리 주문가(제출 시점 가격 기준 고정)와 실제 마감가의 괴리가 계속 벌어져
    // 마감 판정 때 거부당할 위험이 커진다(2026-09-23 실제 발견). 전일 종가는 하루 동안 안 바뀌는
    // 고정값이라, 토스가 실제로 비교하는 기준("전일 종가와의 괴리")과 항상 같은 기준점을 쓰게 된다.
    const refPrice =
      opts.injectedPrice !== null && !opts.live ? opts.injectedPrice : await this.getPreviousClose(usDate);
    const legs = computeCycleStartLegs(computeIndicators({ ...s, T: 0 }).oneBuyAmount, refPrice);
    const [main, ...ladder] = legs;
    const totalAmount = worstCaseLocSpend(legs.map((l) => ({ orderPrice: l.price, quantity: l.quantity })));
    const desc =
      `매수(사이클시작) 큰수(+10%) ${main.quantity}주 @ $${main.price}` +
      (ladder.length > 0 ? ` + 분할 1주씩 ${ladder.map((l) => `$${l.price}`).join(' / ')}` : '');
    log(`판단: ${desc} (기준가 $${refPrice})`);

    if (!opts.live) {
      await this.event('info', `[dry] 판단: ${desc} — LOC 주문 미실행`, runId);
      lines.push('dry-run — 주문 미실행');
      return lines;
    }
    if (remainingPending > 0) {
      await this.event('warn', `체결 대기 주문 ${remainingPending}건 미회수 — 신규 주문 스킵 (판단: ${desc})`, runId);
      lines.push('신규 주문 스킵 — 미회수 주문 존재');
      return lines;
    }
    if (await this.hasUnknownOpenOrder('BUY', runId)) {
      lines.push('신규 주문 스킵 — 기록에 없는 주문이 열려 있음');
      return lines;
    }
    const bp = Number(await this.toss.getBuyingPower('USD'));
    if (bp < totalAmount) {
      await this.event('error', `계좌 매수가능금액 $${bp} < 주문금액 $${totalAmount} — 주문 중단`, runId);
      lines.push('오류: 매수가능금액 부족');
      return lines;
    }

    const cycleRow = await this.cycleRepo.findOne({ where: { symbol: SYMBOL, cycleNo: s.cycle } });
    // 취소 후 같은 날 재주문 시 토스가 동일 clientOrderId 재사용을 거부하므로(idempotency-key-conflict,
    // 2026-09-23 실제 발생) 날짜 뒤에 짧은 무작위 suffix를 붙여 매 시도마다 고유하게 만든다.
    const suffix = randomUUID().slice(0, 6);
    // 큰수매수를 먼저 접수한다 — 회수도 id 순서라 T가 1이 된 뒤 분할 체결(T 유지)이 반영된다
    const placedCount = await this.placeOrders(
      legs.map((leg, i) => ({
        side: 'BUY' as const,
        kind: leg.ladder ? '분할' : '사이클시작',
        quantity: leg.quantity,
        price: leg.price,
        clientOrderId: `imu-${usDate.replaceAll('-', '')}-cyc${leg.ladder ? i : ''}-${suffix}`,
        tAfter: 1,
      })),
      { T: s.T, cycleId: cycleRow?.id ?? 0, runId, log },
    );
    if (placedCount === 0) {
      await this.event('error', '첫 매수가 한 건도 접수되지 않음 — 다음 확인 때 다시 시도', runId);
      lines.push('오류: 첫 매수 접수 실패');
      return lines;
    }
    await markPlaced();
    await this.event(
      'info',
      `LOC 매수 ${placedCount}건 접수 — 마감 시점 자동 판정, 다음날 개장 후 회수 (${desc})`,
      runId,
    );
    lines.push(`LOC 매수 ${placedCount}건 접수(사이클시작)`);
    return lines;
  }

  async captureAccountSnapshot(): Promise<LaofusAccountSnapshot> {
    const [holdings, bpUsd, bpKrw, fx] = await Promise.all([
      this.toss.getHoldingsAll(),
      this.toss.getBuyingPower('USD'),
      this.toss.getBuyingPower('KRW'),
      this.toss.getExchangeRate(),
    ]);
    const rate = Number(fx.rate);
    const stockValueUsd = holdings.items.reduce((sum, h) => sum + Number(h.marketValue.amount), 0);
    const cashUsd = Number(bpUsd);
    const cashKrw = Number(bpKrw);
    const totalValueUsd = stockValueUsd + cashUsd;
    const totalValueKrw = totalValueUsd * rate + cashKrw;
    const holdingsJson = holdings.items.map((h) => ({
      symbol: h.symbol,
      quantity: Number(h.quantity),
      marketValueUsd: Number(h.marketValue.amount),
    }));

    const date = kstDate();
    const existing = await this.snapshotRepo.findOne({ where: { date } });
    const saved = await this.snapshotRepo.save({
      ...(existing ?? {}),
      date,
      totalValueUsd: String(Math.round(totalValueUsd * 100) / 100),
      totalValueKrw: String(Math.round(totalValueKrw * 100) / 100),
      stockValueUsd: String(Math.round(stockValueUsd * 100) / 100),
      cashUsd: String(cashUsd),
      cashKrw: String(cashKrw),
      fxRate: String(rate),
      holdingsJson,
    });
    await this.syncToAssetSnapshot(saved.date, saved.totalValueKrw);
    return saved;
  }

  /**
   * 실계좌 일별 총자산(KRW)을 자산일기 '증권계좌' 자산의 일별 스냅샷(ad.asset_snapshots)에 같은 날짜로 upsert.
   * 자산 id는 LAOFUS_ASSET_SYNC_ID(기본 9). 실패해도 라오어 스냅샷 기록 자체는 유지한다.
   */
  private async syncToAssetSnapshot(date: string, totalValueKrw: string): Promise<void> {
    const assetId = Number(process.env.LAOFUS_ASSET_SYNC_ID ?? 9);
    if (!Number.isInteger(assetId) || assetId <= 0) return;
    try {
      const asset: { id: number }[] = await this.dataSource.query('SELECT id FROM ad.assets WHERE id = $1', [assetId]);
      if (asset.length === 0) {
        this.logger.warn(`자산 스냅샷 동기화 스킵: ad.assets id=${assetId} 없음`);
        return;
      }
      const existing: { id: number }[] = await this.dataSource.query(
        'SELECT id FROM ad.asset_snapshots WHERE asset_id = $1 AND date = $2',
        [assetId, date],
      );
      if (existing.length > 0) {
        await this.dataSource.query(
          `UPDATE ad.asset_snapshots
              SET value = $3, value_krw = $3, fx_rate_to_krw = 1, note = NULL, "updatedAt" = now()
            WHERE asset_id = $1 AND date = $2`,
          [assetId, date, totalValueKrw],
        );
      } else {
        await this.dataSource.query(
          `INSERT INTO ad.asset_snapshots (asset_id, date, value, fx_rate_to_krw, value_krw)
           VALUES ($1, $2, $3, 1, $3)`,
          [assetId, date, totalValueKrw],
        );
      }
    } catch (e) {
      this.logger.warn(`자산 스냅샷 동기화 실패(라오어 스냅샷은 기록됨): ${e instanceof Error ? e.message : e}`);
    }
  }
}
