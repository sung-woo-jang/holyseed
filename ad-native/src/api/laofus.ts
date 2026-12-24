import { laofusApi } from '../lib/laofus-api';

export interface EngineStateDto {
  symbol: string;
  t: string;
  quantity: string;
  avgPrice: string;
  cash: string;
  principal: string;
  cycleNo: number;
  cycleDone: boolean;
  /** 일시정지 — 체결 회수만 하고 새 주문 없음 */
  paused?: boolean;
  mode?: 'normal' | 'reverse';
  /** 모드 전환 확인 대기 — 값이 있으면 엔진이 새 주문을 내지 않음 */
  modePrompt?: 'enter-reverse' | 'exit-reverse' | null;
  updatedAt: string;
}

/** 엔진이 접수하고 아직 회수하지 않은 주문 */
export interface PendingOrderDto {
  id: number;
  orderId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  kind: string;
  tAfter: string;
  status: string;
  placedAt: string;
}

export interface TradeDto {
  id: number;
  seq: number;
  date: string;
  kind: string;
  side: string;
  price: string;
  quantity: string;
  amount: string;
  tBefore: string;
  tAfter: string;
  avgAfter: string;
  qtyAfter: string;
  cashAfter: string;
  orderId: string | null;
  note: string | null;
}

export interface CycleDto {
  id: number;
  cycleNo: number;
  startDate: string;
  endDate: string | null;
  principal: string;
  profit: string | null;
  profitPct: string | null;
  trades: TradeDto[];
}

export interface EventDto {
  id: number;
  ts: string;
  level: string;
  source: string;
  runId: string | null;
  message: string;
}

export interface LastRunDto {
  runId: string;
  startedAt: string;
  endedAt: string;
  level: 'info' | 'warn' | 'error';
  summary: string;
}

export interface EngineDto {
  mode: string;
  schedulerEnabled: boolean;
  running: boolean;
  nextRuns: { slot: string; at: string }[];
  lastRun: LastRunDto | null;
}

export interface MarketDayDto {
  date: string;
  regularMarket: { startTime: string; endTime: string } | null;
}

export interface StatusDto {
  state: EngineStateDto | null;
  cycles: CycleDto[];
  events: EventDto[];
  pendingOrders?: PendingOrderDto[];
  engine: EngineDto;
  calendar: {
    previousBusinessDay: MarketDayDto;
    today: MarketDayDto;
    nextBusinessDay: MarketDayDto;
  } | null;
  now: string;
}

export interface HoldingRow {
  symbol: string;
  name: string;
  quantity: string;
  averagePurchasePrice: string;
  lastPrice: string;
  marketValue: { amount: string; purchaseAmount: string };
  profitLoss: { amount: string; rate: string };
  dailyProfitLoss: { amount: string; rate: string };
}

export interface AccountDto {
  holdings: { items: HoldingRow[] };
  buyingPower: { usd: string; krw: string };
  exchangeRate: { rate: string; midRate: string } | null;
}

export interface AccountSnapshotDto {
  id: number;
  date: string;
  totalValueUsd: string;
  totalValueKrw: string;
  stockValueUsd: string;
  cashUsd: string;
  cashKrw: string;
  fxRate: string;
  holdingsJson: { symbol: string; quantity: number; marketValueUsd: number }[];
  createdAt: string;
}

export interface AssetTrendPoint {
  date: string;
  fx: number;
  tqqqQty: number;
  tqqqValueUsd: number;
  tqqqPrincipalUsd: number;
  soxlQty: number;
  soxlValueUsd: number;
  soxlPrincipalUsd: number;
  /** 전략(TQQQ·SOXL) 밖 보유분 = 모으기(SPCX·UPRO 등) 평가금 — stockUsd·수익률엔 포함 안 됨. 옛 서버 응답엔 없음 */
  dcaValueUsd?: number;
  stockUsd: number;
  principalUsd: number;
  stockKrw: number;
  principalKrw: number;
  cashUsd: number;
  cashKrw: number;
  totalValueUsd: number;
  totalValueKrw: number;
}

export type LiveSessionType = 'DAY' | 'PRE' | 'REGULAR' | 'AFTER' | 'CLOSED';

export interface LiveSessionDto {
  session: LiveSessionType;
  label: string;
  shortLabel: string;
  endsAt: string | null;
  next: { session: LiveSessionType; label: string; startsAt: string } | null;
  nextRegularOpenAt: string | null;
}

export interface LiveOrderDto {
  orderId: string;
  side: 'BUY' | 'SELL';
  type: string;
  quantity: number;
  /** 금액으로 낸 주문(스페이스X 매일 매수 등)의 주문 금액 USD — 이때 quantity는 토스의 추정 수량 */
  amount: number | null;
  price: number | null;
  /** (주문가 − 현재가) ÷ 현재가, % 단위 */
  distancePct: number | null;
  alert: boolean;
}

export interface LiveSymbolDto {
  symbol: string;
  label: string;
  price: number | null;
  ts: string | null;
  stale: boolean;
  changePct: number | null;
  quantity: number | null;
  avgPrice: number | null;
  marketValueUsd: number | null;
  profitPct: number | null;
  orders: LiveOrderDto[];
}

export interface LiveDto {
  now: string;
  session: LiveSessionDto | null;
  fx: number | null;
  totals: {
    marketValueUsd: number;
    marketValueKrw: number | null;
    /** 주문가능 잔고 (토스 매수가능금액) */
    cashUsd: number | null;
    cashKrw: number | null;
    /** 총 자산 = 주식 평가금 + 달러 잔고 (원화는 × 환율 + 원화 잔고) */
    totalAssetsUsd: number | null;
    totalAssetsKrw: number | null;
    profitUsd: number;
    profitPct: number | null;
    dayProfitUsd: number;
    dayProfitPct: number | null;
  } | null;
  symbols: LiveSymbolDto[];
  /** 일부 조회가 실패해 값이 비어 있음 */
  partial: boolean;
}

export interface CandlesDto {
  /** 최신순 일봉 */
  candles: { timestamp: string; openPrice: string; highPrice: string; lowPrice: string; closePrice: string; volume: string }[];
  nextBefore: string | null;
}

export interface OrderLogDto {
  id: number;
  cycleId: number;
  side: string;
  kind: string;
  leg: number | null;
  tBefore: number;
  tAfter: number;
  requestAmount: number | null;
  requestQuantity: number | null;
  status: string;
  appliedTradeId: number | null;
  placedAt: string;
}

/** 토스증권 원장 기반 넣은 돈·평가액·총손익 (GET /laofus/ledger) */
export interface LedgerHoldingDto {
  sym: string;
  name: string;
  q: number;
  cost: number;
  price: number;
  mv: number;
  pl: number;
  quoted: boolean;
}

export interface LedgerSummaryDto {
  asof: string;
  fx: { rate: number; mid: number };
  ext: { in: number; out: number; net: number; nIn: number; nOut: number; first: string | null };
  series: { m: string; i: number; o: number; c: number }[];
  years: { y: string; i: number; o: number; n: number }[];
  ex: { krwOut: number; usdIn: number; usdOut: number; krwIn: number; netUsd: number; netKrw: number; rAvg: number; rIn: number; rOut: number; nIn: number; nOut: number };
  krw: { cash: number; pl: number };
  usd: { cash: number; mv: number; assets: number; real: number; unreal: number; inc: number; pl: number };
  total: { val: number; pl: number; rate: number; xirr: number | null; stockKrw: number; incKrw: number; fxKrw: number; krwKrw: number };
  hold: LedgerHoldingDto[];
  stocks: { name: string; real: number; held: boolean; n: number }[];
  counts: { records: number; pending: number; pendingAmt: number; firstDate: string | null; lastDate: string | null; unquoted: number };
}

export type OpsAction = 'start-cycle' | 'reopen-cycle' | 'end-cycle' | 'pause' | 'resume' | 'run' | 'mode-confirm' | 'mode-cancel';
export type OpsPhase = 'running' | 'paused' | 'waiting';

export interface OpsOverviewDto {
  phase: OpsPhase;
  state: { cycleNo: number; t: number; quantity: number; avgPrice: number; cash: number; principal: number; cycleDone: boolean; paused: boolean;
    /** 매매 모드 — 리버스는 소진(T>19) 후 */
    mode: 'normal' | 'reverse';
    /** 모드 전환 확인 대기 — 값이 있으면 엔진이 새 주문을 내지 않음 */
    modePrompt: 'enter-reverse' | 'exit-reverse' | null;
    reverseFirstSold: boolean;
    /** 리버스 복귀선(평단×0.8) — 종가가 이보다 크면 일반모드 복귀 */
    reverseExitPrice: number | null;
  };
  lastCycle: { cycleNo: number; startDate: string; endDate: string | null; principal: number; profit: number | null; profitPct: number | null } | null;
  pendingCount: number;
  engineRunning: boolean;
  liveProcess: boolean;
  nextRunAt: string | null;
  events: { id: number; ts: string; level: string; message: string }[];
}

export interface OpsCheckDto {
  key: string;
  ok: boolean;
  label: string;
  detail: string;
}

export interface OpsPreviewDto {
  action: OpsAction;
  phase: OpsPhase;
  checks: OpsCheckDto[];
  canRun: boolean;
  /** 작업마다 다른 값 — 화면에서 필요한 키만 읽는다 */
  preview: Record<string, number | string | null | undefined>;
  lines?: string[];
  checkedAt: string;
}

/** 운영 작업은 계좌 조회·dry-run 엔진을 돌려서 오래 걸릴 수 있다 */
const OPS_TIMEOUT = 60_000;

export const laofusOpsApi = {
  overview: () => laofusApi.get<OpsOverviewDto>('/ops').then((r) => r.data),
  preview: (action: OpsAction, principal?: number) =>
    laofusApi.post<OpsPreviewDto>('/ops/preview', { action, principal }, { timeout: OPS_TIMEOUT }).then((r) => r.data),
  execute: (action: OpsAction, principal?: number) =>
    laofusApi
      .post<{ message: string; lines?: string[] }>('/ops/execute', { action, principal }, { timeout: OPS_TIMEOUT })
      .then((r) => r.data),
};

export const laofusRestApi = {
  candles: (range: '1m' | '3m' | 'all' = 'all') => laofusApi.get<CandlesDto>('/candles', { params: { range } }).then((r) => r.data),
  orderLog: () => laofusApi.get<OrderLogDto[]>('/order-log').then((r) => r.data),
  status: () => laofusApi.get<StatusDto>('/status').then((r) => r.data),
  price: () => laofusApi.get<{ price: number; ts: string }>('/price').then((r) => r.data),
  live: () => laofusApi.get<LiveDto>('/live').then((r) => r.data),
  events: (cursor?: number, level?: string) =>
    laofusApi.get<{ events: EventDto[]; nextCursor: number | null }>('/events', { params: { cursor, level } }).then((r) => r.data),
  account: () => laofusApi.get<AccountDto>('/account').then((r) => r.data),
  accountSnapshots: () => laofusApi.get<AccountSnapshotDto[]>('/account-snapshots').then((r) => r.data),
  recordAccountSnapshot: () => laofusApi.post('/account-snapshot/run').then((r) => r.data),
  assetTrend: () => laofusApi.get<AssetTrendPoint[]>('/asset-trend').then((r) => r.data),
  ledger: () => laofusApi.get<LedgerSummaryDto>('/ledger').then((r) => r.data),
};
