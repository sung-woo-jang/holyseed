import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import { TossClientService, TossOrder } from '@shared/toss/toss-client.service';
import { TossPriceHubService } from '@shared/toss/toss-price-hub.service';
import { VrFill } from '@/projects/ad/modules/vr/entities/vr-fill.entity';
import { LaofusEngineService } from './engine.service';
import { LaofusSchedulerService } from './scheduler.service';
import { LaofusEngineState } from '../entities/engine-state.entity';
import { LaofusCycle } from '../entities/cycle.entity';
import { LaofusTrade } from '../entities/trade.entity';
import { LaofusEvent } from '../entities/event.entity';
import { LaofusPendingOrder } from '../entities/pending-order.entity';
import { LaofusAccountSnapshot } from '../entities/account-snapshot.entity';

export interface AssetTrendPoint {
  date: string;
  fx: number;
  tqqqQty: number;
  tqqqValueUsd: number;
  tqqqPrincipalUsd: number;
  soxlQty: number;
  soxlValueUsd: number;
  soxlPrincipalUsd: number;
  /** 전략(TQQQ·SOXL) 밖 보유분 평가금 — 모으기(SPCX·UPRO 등). stockUsd·수익률엔 포함하지 않음 */
  dcaValueUsd: number;
  stockUsd: number;
  principalUsd: number;
  stockKrw: number;
  principalKrw: number;
  cashUsd: number;
  cashKrw: number;
  totalValueUsd: number;
  totalValueKrw: number;
}

/**
 * 같은 날 매수 체결(★·평단·분할 사다리)을 화면용 하루 1건으로 병합.
 * DB trades 테이블 자체는 안 건드림 — 실제 주문 여러 건 나간 감사 기록은 보존, 조회 결과에서만 통합.
 * (한 날에 별지점/평단 2-leg가 둘 다 체결되거나, 분할 사다리 leg가 같이 체결되면 trades엔 행이 여러 개
 * 생기지만 T는 하루치(+1)라서, 사이클 상세 화면엔 같은 날짜가 N차로 쪼개져 보이던 문제)
 * 합친 행은 수량·금액 합계, 가격은 가중평균, T는 첫 행 tBefore → 마지막 행 tAfter, 나머지 최종 상태는 마지막 행 기준.
 * 종류는 사이클 첫 매수면 '사이클시작', 절반 체결만으로 T가 +1에 못 미치면 '절반', 그 외엔 '전액'.
 */
const MERGEABLE_BUY_KINDS = ['사이클시작', '절반', '전액', '분할'];

export function mergeSameDayBuys(trades: LaofusTrade[]): LaofusTrade[] {
  const sorted = [...trades].sort((a, b) => a.seq - b.seq);
  const merged: LaofusTrade[] = [];
  let group: LaofusTrade[] = [];

  const flush = () => {
    if (group.length === 0) return;
    if (group.length === 1) {
      merged.push(group[0]);
      group = [];
      return;
    }
    const last = group[group.length - 1];
    // 절반 체결만 있고 T가 하루치(+1)에 못 미치면(절반+분할) 절반으로 둔다
    const halfOnly = group.some((g) => g.kind === '절반') && Number(last.tAfter) - Number(group[0].tBefore) < 1 - 1e-9;
    const quantity = group.reduce((sum, g) => sum + Number(g.quantity), 0);
    const amount = group.reduce((sum, g) => sum + Number(g.amount), 0);
    merged.push({
      ...last, // avgAfter/qtyAfter/cashAfter/tAfter 등 최종 상태는 마지막 체결 기준
      kind: group.some((g) => g.kind === '사이클시작') ? '사이클시작' : halfOnly ? '절반' : '전액',
      quantity: String(quantity),
      amount: String(Math.round(amount * 100) / 100),
      price: String(Math.round((amount / quantity) * 10000) / 10000),
      tBefore: group[0].tBefore,
      note: `같은 날 체결 병합(원 체결 ${group.map((g) => `#${g.id}`).join('+')})`,
    });
    group = [];
  };

  for (const t of sorted) {
    const prev = group[group.length - 1];
    const joins =
      prev &&
      t.side === 'BUY' &&
      prev.side === 'BUY' &&
      MERGEABLE_BUY_KINDS.includes(t.kind) &&
      MERGEABLE_BUY_KINDS.includes(prev.kind) &&
      t.date === prev.date &&
      Number(t.tBefore) === Number(prev.tAfter);
    if (!joins) flush();
    group.push(t);
  }
  flush();
  return merged.map((t, i) => ({ ...t, seq: i + 1 })); // 화면용 N차 번호 재부여(공백 없이)
}

export interface LaofusOrderLogRow {
  id: number;
  cycleId: number;
  side: string;
  kind: string;
  /** 엔진이 주문을 낸 순서: 매수 1=별지점·2=평단·3~=분할 사다리, 매도 1=쿼터·2=전량 (clientOrderId의 b1/b2/s1/s2) — 옛 방식 주문은 null */
  leg: number | null;
  tBefore: number;
  tAfter: number;
  /** BUY: 주문 금액(수량×지정가, USD) */
  requestAmount: number | null;
  /** SELL: 주문 수량 */
  requestQuantity: number | null;
  status: string;
  appliedTradeId: number | null;
  placedAt: string;
}

/** clientOrderId 형식 `imu-YYYYMMDD-b1` / `-s2`(다시 건 주문은 끝에 `-r`, `-r2` …)에서 leg 번호 추출 */
export function legOfClientOrderId(clientOrderId: string | null | undefined): number | null {
  const m = /^imu-\d{8}-[bs](\d+)(?:-r\d*)?$/.exec(clientOrderId ?? '');
  return m ? Number(m[1]) : null;
}

export function toOrderLogRow(o: LaofusPendingOrder): LaofusOrderLogRow {
  return {
    id: o.id,
    cycleId: o.cycleId,
    side: o.side,
    kind: o.kind,
    leg: legOfClientOrderId(o.clientOrderId),
    tBefore: Number(o.tBefore),
    tAfter: Number(o.tAfter),
    requestAmount: o.requestAmount != null ? Number(o.requestAmount) : null,
    requestQuantity: o.requestQuantity != null ? Number(o.requestQuantity) : null,
    status: o.status,
    appliedTradeId: o.appliedTradeId,
    // placed_at은 UTC로 저장된 시각 (timestamp without time zone)
    placedAt: `${o.placedAt.toISOString().slice(0, 19)}Z`,
  };
}

export interface LaofusLastRun {
  runId: string;
  startedAt: string;
  endedAt: string;
  level: 'info' | 'warn' | 'error'; // 런 내 최악 레벨
  summary: string; // 마지막 이벤트 메시지 (체결 완료/스킵/[dry] 판단/엔진 오류 …)
}

/** 대시보드 status 조립 — 토스 API 캐시로 rate limit 보호 */
@Injectable()
export class LaofusStatusService {
  private calendarCache: { data: unknown; at: number } | null = null;
  private accountCache: { data: unknown; at: number } | null = null;
  private ordersCache: { data: unknown; at: number } | null = null;
  private candleCache = new Map<string, { data: unknown; at: number }>();
  private orderCache = new Map<string, { data: TossOrder; at: number }>();

  constructor(
    private readonly toss: TossClientService,
    private readonly hub: TossPriceHubService,
    private readonly engine: LaofusEngineService,
    private readonly scheduler: LaofusSchedulerService,
    @InjectRepository(LaofusEngineState) private readonly stateRepo: Repository<LaofusEngineState>,
    @InjectRepository(LaofusCycle) private readonly cycleRepo: Repository<LaofusCycle>,
    @InjectRepository(LaofusEvent) private readonly eventRepo: Repository<LaofusEvent>,
    @InjectRepository(LaofusPendingOrder) private readonly pendingRepo: Repository<LaofusPendingOrder>,
    @InjectRepository(LaofusAccountSnapshot) private readonly snapshotRepo: Repository<LaofusAccountSnapshot>,
    @InjectRepository(LaofusTrade) private readonly tradeRepo: Repository<LaofusTrade>,
    @InjectRepository(VrFill) private readonly vrFillRepo: Repository<VrFill>,
  ) {}

  async getCalendar(): Promise<unknown> {
    if (this.calendarCache && Date.now() - this.calendarCache.at < 10 * 60_000) return this.calendarCache.data;
    const data = await this.toss.getUsMarketCalendar();
    this.calendarCache = { data, at: Date.now() };
    return data;
  }

  /** 화면용 현재가 — 가격 허브(5초 재사용). 주문 엔진은 이 값을 쓰지 않고 토스를 직접 조회한다 */
  async getPrice(): Promise<{ price: number; ts: string; at: number }> {
    const p = await this.hub.getPrice('SOXL');
    return { price: p.price, ts: p.ts, at: p.fetchedAt };
  }

  /** 엔진이 낸 주문 이력 (체결 상세 화면용) — 접수 시각 오름차순, 읽기 전용 */
  async getOrderLog(): Promise<LaofusOrderLogRow[]> {
    const rows = await this.pendingRepo.find({ where: { symbol: 'SOXL' }, order: { id: 'ASC' } });
    return rows.map(toOrderLogRow);
  }

  async getCandles(range: string): Promise<unknown> {
    const key = range;
    const hit = this.candleCache.get(key);
    if (hit && Date.now() - hit.at < 5 * 60_000) return hit.data;
    const data =
      range === 'intraday'
        ? await this.toss.getCandles('SOXL', '1m', 200)
        : await this.toss.getCandles('SOXL', '1d', range === '1m' ? 22 : range === '3m' ? 64 : 200);
    this.candleCache.set(key, { data, at: Date.now() });
    return data;
  }

  async getAccount(): Promise<unknown> {
    if (this.accountCache && Date.now() - this.accountCache.at < 60_000) return this.accountCache.data;
    const [holdings, bpUsd, bpKrw, fx] = await Promise.all([
      this.toss.getHoldingsAll(),
      this.toss.getBuyingPower('USD'),
      this.toss.getBuyingPower('KRW'),
      this.toss.getExchangeRate().catch(() => null),
    ]);
    const data = { holdings, buyingPower: { usd: bpUsd, krw: bpKrw }, exchangeRate: fx };
    this.accountCache = { data, at: Date.now() };
    return data;
  }

  async getAccountSnapshots(): Promise<LaofusAccountSnapshot[]> {
    return this.snapshotRepo.find({ order: { date: 'ASC' } });
  }

  /**
   * 라오어(SOXL)+VR(TQQQ) 공유 계좌의 일별 결합 자산 추이 — account_snapshots를 그대로 가공,
   * 새 토스 호출·새 크론 없음. TQQQ/SOXL 둘 다 원금은 "그 날짜까지의 최근 체결 평단가 ×
   * 그날 보유수량"(매입원가)으로 동일하게 계산 — TQQQ를 VR 총입금액(Pool 포함)으로 계산하면
   * 아직 주식으로 안 바뀐 Pool 현금까지 원금에 잡혀 손실률이 부풀려짐(2026-09 실제 발견된
   * 계산 버그, -36%로 잘못 표시되던 걸 매입원가 기준으로 바로잡음).
   */
  async getAssetTrend(): Promise<AssetTrendPoint[]> {
    const [snapshots, fills, trades] = await Promise.all([
      this.snapshotRepo.find({ order: { date: 'ASC' } }),
      this.vrFillRepo.find({ order: { fillDate: 'ASC', id: 'ASC' } }),
      this.tradeRepo.find({ order: { date: 'ASC', seq: 'ASC' } }),
    ]);

    const tqqqAvgSeries = fills.map((f) => ({ date: f.fillDate, avgAfter: f.avgPriceAfter }));
    const soxlAvgSeries = trades.map((t) => ({ date: t.date, avgAfter: Number(t.avgAfter) }));

    const tqqqAvgPriceAsOf = (date: string): number => {
      let result = 0;
      for (const p of tqqqAvgSeries) {
        if (p.date > date) break;
        result = p.avgAfter;
      }
      return result;
    };
    const soxlAvgPriceAsOf = (date: string): number => {
      let result = 0;
      for (const p of soxlAvgSeries) {
        if (p.date > date) break;
        result = p.avgAfter;
      }
      return result;
    };

    return snapshots.map((s) => {
      const tqqq = s.holdingsJson?.find((h) => h.symbol === 'TQQQ');
      const soxl = s.holdingsJson?.find((h) => h.symbol === 'SOXL');
      const tqqqValueUsd = Math.round((tqqq?.marketValueUsd ?? 0) * 100) / 100;
      const soxlValueUsd = Math.round((soxl?.marketValueUsd ?? 0) * 100) / 100;
      const tqqqPrincipalUsd = Math.round((tqqq?.quantity ?? 0) * tqqqAvgPriceAsOf(s.date) * 100) / 100;
      const soxlPrincipalUsd = Math.round((soxl?.quantity ?? 0) * soxlAvgPriceAsOf(s.date) * 100) / 100;
      // 전략(TQQQ·SOXL) 밖 보유분 = 모으기(SPCX·UPRO 등) — 총액엔 들어가지만 전략 수익률 계산에선 뺀다
      const dcaValueUsd =
        Math.round(
          (s.holdingsJson ?? [])
            .filter((h) => h.symbol !== 'TQQQ' && h.symbol !== 'SOXL')
            .reduce((sum, h) => sum + (h.marketValueUsd ?? 0), 0) * 100,
        ) / 100;
      const stockUsd = Math.round((tqqqValueUsd + soxlValueUsd) * 100) / 100;
      const principalUsd = Math.round((tqqqPrincipalUsd + soxlPrincipalUsd) * 100) / 100;
      const fx = Number(s.fxRate);
      return {
        date: s.date,
        fx,
        tqqqQty: tqqq?.quantity ?? 0,
        tqqqValueUsd,
        tqqqPrincipalUsd,
        soxlQty: soxl?.quantity ?? 0,
        soxlValueUsd,
        soxlPrincipalUsd,
        dcaValueUsd,
        stockUsd,
        principalUsd,
        stockKrw: Math.round(stockUsd * fx),
        principalKrw: Math.round(principalUsd * fx),
        cashUsd: Number(s.cashUsd),
        cashKrw: Number(s.cashKrw),
        totalValueUsd: Number(s.totalValueUsd),
        totalValueKrw: Number(s.totalValueKrw),
      };
    });
  }

  async getOrders(): Promise<unknown> {
    if (this.ordersCache && Date.now() - this.ordersCache.at < 60_000) return this.ordersCache.data;
    const [open, closed] = await Promise.all([
      this.toss.getOrders('OPEN'),
      this.toss.getOrders('CLOSED', { limit: 20 }),
    ]);
    const data = { open: open.orders, closed: closed.orders };
    this.ordersCache = { data, at: Date.now() };
    return data;
  }

  /** 최근 엔진 실행 1회를 이벤트(run_id)에서 복원 — 재시작에도 유지 */
  private async getLastRun(): Promise<LaofusLastRun | null> {
    const latest = await this.eventRepo.find({
      where: { runId: Not(IsNull()) },
      order: { id: 'DESC' },
      take: 1,
    });
    if (!latest.length || !latest[0].runId) return null;
    const runEvents = await this.eventRepo.find({
      where: { runId: latest[0].runId },
      order: { id: 'ASC' },
    });
    const rank = { info: 0, warn: 1, error: 2 } as const;
    let worst: 'info' | 'warn' | 'error' = 'info';
    for (const e of runEvents) {
      const lv = e.level as 'info' | 'warn' | 'error';
      if (rank[lv] > rank[worst]) worst = lv;
    }
    const last = runEvents[runEvents.length - 1];
    return {
      runId: latest[0].runId,
      startedAt: runEvents[0].ts.toISOString(),
      endedAt: last.ts.toISOString(),
      level: worst,
      summary: last.message,
    };
  }

  async getStatus() {
    const [state, cycles, events, lastRun, pendingOrders] = await Promise.all([
      this.stateRepo.findOne({ where: { symbol: 'SOXL' } }),
      this.cycleRepo.find({
        where: { symbol: 'SOXL' },
        order: { cycleNo: 'DESC' },
        relations: { trades: true },
      }),
      this.eventRepo.find({ order: { id: 'DESC' }, take: 100 }),
      this.getLastRun(),
      this.pendingRepo.find({ where: { status: 'PENDING' }, order: { id: 'ASC' } }),
    ]);
    // 같은 날 매수 체결(★·평단·분할)을 하루 1건으로 병합(화면용) — seq 순 정렬은 병합 헬퍼 내부에서 처리
    for (const c of cycles) c.trades = mergeSameDayBuys(c.trades ?? []);

    let calendar: unknown = null;
    try {
      calendar = await this.getCalendar();
    } catch {
      /* 캘린더 실패해도 status 반환 */
    }

    return {
      state,
      cycles,
      events,
      pendingOrders,
      engine: {
        mode: process.env.LAOFUS_LIVE === 'true' ? 'live' : 'dry-run',
        schedulerEnabled: process.env.LAOFUS_SCHEDULER !== 'false',
        running: this.engine.isRunning,
        nextRuns: this.scheduler.getNextRuns(),
        lastRun,
      },
      calendar,
      now: new Date().toISOString(),
    };
  }

  /** SSE 변경 감지용 서명 — 실행 시작/종료 에지에서도 푸시되도록 running 포함 */
  async getChangeSignature(): Promise<string> {
    const [lastEvent, state] = await Promise.all([
      this.eventRepo.find({ order: { id: 'DESC' }, take: 1, select: { id: true } }),
      this.stateRepo.findOne({ where: { symbol: 'SOXL' }, select: { symbol: true, updatedAt: true } }),
    ]);
    return `${lastEvent[0]?.id ?? 0}:${state?.updatedAt?.getTime() ?? 0}:${this.engine.isRunning ? 1 : 0}`;
  }

  /** 토스 주문 단건 조회 (거래 상세용) — FILLED는 5분, 그 외 60초 캐시 */
  async getOrder(orderId: string): Promise<TossOrder> {
    if (!orderId) throw new BadRequestException('orderId 필요');
    const hit = this.orderCache.get(orderId);
    if (hit) {
      const ttl = hit.data.status === 'FILLED' ? 5 * 60_000 : 60_000;
      if (Date.now() - hit.at < ttl) return hit.data;
    }
    const data = await this.toss.getOrder(orderId);
    this.orderCache.set(orderId, { data, at: Date.now() });
    return data;
  }

  async getEvents(cursor: number, level: string): Promise<{ events: LaofusEvent[]; nextCursor: number | null }> {
    const qb = this.eventRepo.createQueryBuilder('e').orderBy('e.id', 'DESC').take(50);
    if (cursor > 0) qb.andWhere('e.id < :cursor', { cursor });
    if (level && level !== 'all') qb.andWhere('e.level = :level', { level });
    const events = await qb.getMany();
    return { events, nextCursor: events.length === 50 ? events[events.length - 1].id : null };
  }
}
