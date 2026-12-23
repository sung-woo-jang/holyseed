import type { LiveSymbolDto, StatusDto } from '../api/laofus';
import { computeBuyLocLegs, computeSellLocLegs, round2, round6, SPLITS, type ImuState } from './laofus-core';

/** 지금 가격으로 마감하면 무엇이 체결되고 T·평단·잔금이 어떻게 되는지 — 화면 계산용 순수 함수 */
export interface ForecastOrder {
  id: string;
  side: 'BUY' | 'SELL';
  kind: string;
  quantity: number;
  /** null = 시장가 (가정 종가로 체결) */
  price: number | null;
  /** 체결 후 T를 kind로 계산할 수 없을 때 쓰는 접수 시점 값 */
  tAfter: number | null;
}

export type ForecastSource =
  /** 토스에 걸려 있는 실제 주문. closedCount = 엔진 주문 중 이미 체결·종료돼 회수를 기다리는 건수 */
  | { status: 'placed'; orders: ForecastOrder[]; closedCount: number }
  /** 아직 안 건 주문 — 다음 실행 때 걸릴 주문을 현재가로 미리 계산 */
  | { status: 'planned'; orders: ForecastOrder[]; runAt: string | null }
  | { status: 'none'; reason: string };

export interface ForecastResult {
  fills: { order: ForecastOrder; filled: boolean; fillPrice: number }[];
  buyQty: number;
  buyAmount: number;
  sellQty: number;
  sellAmount: number;
  after: ImuState;
  cycleDone: boolean;
}

export interface ForecastZone {
  lo: number;
  /** null = 위로 끝없음 */
  hi: number | null;
  buyQty: number;
  sellQty: number;
  T: number;
  cycleDone: boolean;
}

/** 엔진이 매수 주문가를 현재가보다 이만큼까지만 높게 건다 (백엔드 core/engine.ts MAX_PRICE_DEVIATION_PCT) */
const MAX_DEVIATION = 0.2;

function round4(v: number): number {
  return Math.round(v * 1e4) / 1e4;
}

/** 토스는 주문가를 $1 이상이면 소수 둘째, 미만이면 넷째 자리에서 버린다 — 평단(넷째 자리까지)에 거는 매수가 실제로는 이 값으로 걸린다 */
function truncatePrice(v: number): number {
  const unit = v >= 1 ? 100 : 1e4;
  return Math.floor(v * unit + 1e-6) / unit;
}

export function forecastSource(
  status: StatusDto,
  soxl: LiveSymbolDto | undefined,
  s: ImuState,
  livePartial: boolean,
): ForecastSource {
  const st = status.state;
  if (!st) return { status: 'none', reason: '엔진 상태가 없어요' };

  const pending = (status.pendingOrders ?? []).filter((p) => p.status === 'PENDING' && p.symbol === 'SOXL');
  // 정규장 마감 뒤엔 전량매도(DAY 지정가)만 애프터마켓 끝까지 남는다 — 지난 주문이라 다음 실행분을 보여준다
  const onlyLeftover = pending.length > 0 && pending.every((p) => p.kind === '전량매도');
  if (pending.length > 0 && !onlyLeftover) {
    if (!soxl) return { status: 'none', reason: '걸려 있는 주문을 불러오는 중이에요' };
    const orders: ForecastOrder[] = [];
    for (const p of pending) {
      const o = soxl.orders.find((x) => x.orderId === p.orderId);
      if (o) orders.push({ id: p.orderId, side: o.side, kind: p.kind, quantity: o.quantity, price: o.price, tAfter: Number(p.tAfter) });
    }
    if (orders.length > 0) return { status: 'placed', orders, closedCount: pending.length - orders.length };
    if (livePartial) return { status: 'none', reason: '토스에서 주문을 불러오지 못했어요. 잠시 뒤 다시 시도해요' };
    return { status: 'none', reason: '오늘 주문은 마감됐어요. 체결 결과를 회수하는 중이에요' };
  }

  if (st.cycleDone) return { status: 'none', reason: '사이클이 끝나 있어 걸릴 주문이 없어요' };
  if (st.paused) return { status: 'none', reason: '일시정지 중이라 걸릴 주문이 없어요' };
  if (st.modePrompt) return { status: 'none', reason: '모드 전환 확인을 기다리는 중이라 주문이 없어요. 운영에서 확인해 주세요' };
  if (st.mode === 'reverse') return { status: 'none', reason: '리버스모드 주문은 접수된 뒤에 볼 수 있어요' };
  if (s.T > SPLITS - 1) return { status: 'none', reason: '분할을 다 써서 리버스모드 확인이 필요해요' };
  if (s.T === 0 || s.quantity <= 0) return { status: 'none', reason: '사이클 첫 매수는 접수된 뒤에 볼 수 있어요' };
  const price = soxl?.price ?? null;
  if (price === null) return { status: 'none', reason: '현재가를 불러오지 못했어요' };

  const upper = round2(price * (1 + MAX_DEVIATION));
  const orders: ForecastOrder[] = [
    ...computeBuyLocLegs(s, price).map((l, i) => ({
      id: `b${i}`,
      side: 'BUY' as const,
      kind: l.ladder ? '분할' : l.halfStep ? '절반' : '전액',
      quantity: l.quantity,
      price: truncatePrice(Math.min(upper, l.price)),
      tAfter: null,
    })),
    ...computeSellLocLegs(s).map((l, i) => ({ id: `s${i}`, side: 'SELL' as const, kind: l.kind, quantity: l.quantity, price: l.price, tAfter: null })),
  ];
  return { status: 'planned', orders, runAt: status.engine.nextRuns[0]?.at ?? null };
}

/** 체결 후 T — 백엔드 engine.service.ts recordFill과 같은 규칙 */
function tAfterFill(o: ForecastOrder, T: number): number {
  switch (o.kind) {
    case '전액':
      return round4(T + 1);
    case '절반':
      return round4(T + 0.5);
    case '분할':
    case '리버스분할':
      return T;
    case '쿼터매도':
      return round4(T * 0.75);
    case '전량매도':
      return round4(T * 0.25);
    case '리버스첫매도':
    case '리버스매도':
      return round4(T * 0.9);
    case '리버스매수':
      return round4(T + (SPLITS - T) * 0.25);
    default:
      return o.tAfter ?? T;
  }
}

/** 종가가 close일 때 결과. LOC는 종가로, 전량매도(장중 지정가)는 주문가로 체결된다고 본다 */
export function simulateClose(s: ImuState, orders: ForecastOrder[], close: number): ForecastResult {
  let { T, quantity, avgPrice, cash } = s;
  let buyQty = 0;
  let buyAmount = 0;
  let sellQty = 0;
  let sellAmount = 0;
  // 엔진은 장중에 체결되는 전량매도를 먼저, 나머지는 접수 순서대로 반영한다(core/engine.ts sortForReconcile)
  const isFull = (o: ForecastOrder) => o.kind === '전량매도';
  const results = new Map<ForecastOrder, { filled: boolean; fillPrice: number }>();
  for (const order of [...orders.filter(isFull), ...orders.filter((o) => !isFull(o))]) {
    const filled = order.price === null || (order.side === 'BUY' ? close <= order.price : close >= order.price);
    const fillPrice = order.kind === '전량매도' && order.price !== null ? order.price : close;
    if (filled) {
      const amount = round2(fillPrice * order.quantity);
      if (order.side === 'BUY') {
        const next = round6(quantity + order.quantity);
        avgPrice = round4((avgPrice * quantity + fillPrice * order.quantity) / next);
        quantity = next;
        cash = round2(cash - amount);
        buyQty += order.quantity;
        buyAmount = round2(buyAmount + amount);
      } else {
        quantity = Math.max(0, round6(quantity - order.quantity));
        cash = round2(cash + amount);
        sellQty += order.quantity;
        sellAmount = round2(sellAmount + amount);
      }
      // 팔고 1주 미만 자투리만 남으면 팔 물량이 없어 T는 0(core/engine.ts applyFill)
      T = order.side === 'SELL' && quantity < 1 ? 0 : tAfterFill(order, T);
    }
    results.set(order, { filled, fillPrice });
  }
  const fills = orders.map((order) => ({ order, ...results.get(order)! }));
  const cycleDone = sellQty > 0 && quantity <= 0.000001;
  return { fills, buyQty, buyAmount, sellQty, sellAmount, after: { ...s, T, quantity, avgPrice, cash }, cycleDone };
}

/** 체결 결과가 달라지는 종가 구간 — 높은 가격부터 */
export function closeZones(s: ImuState, orders: ForecastOrder[]): ForecastZone[] {
  const starts = new Set<number>([0.01]);
  for (const o of orders) {
    if (o.price === null) continue;
    starts.add(o.side === 'BUY' ? round2(o.price + 0.01) : round2(o.price));
  }
  const sorted = [...starts].sort((a, b) => a - b);
  return sorted
    .map((lo, i) => {
      const next = sorted[i + 1];
      const r = simulateClose(s, orders, lo);
      return { lo, hi: next === undefined ? null : round2(next - 0.01), buyQty: r.buyQty, sellQty: r.sellQty, T: r.after.T, cycleDone: r.cycleDone };
    })
    .reverse();
}

export function inZone(z: ForecastZone, close: number): boolean {
  return close >= z.lo && (z.hi === null || close <= z.hi);
}

/** 구간 안에서 기준가에 가장 가까운 가격 */
export function priceInZone(z: ForecastZone, ref: number): number {
  return round2(Math.min(z.hi ?? Infinity, Math.max(z.lo, ref)));
}

/** 전액 매수가 며칠 더 체결되면 소진(T > 19)되는지. 이미 소진이면 0 */
export function daysToExhaust(T: number): number {
  return Math.max(0, Math.floor(SPLITS - 1 - T) + 1);
}
