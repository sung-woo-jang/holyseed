/**
 * 무한매수법 V4.0 소진 후 리버스모드 (20분할) 판단 로직 — 순수 함수.
 * 근거: docs/laofus/방법론/무한매수법 V4.0 방법론 _ 2.소진후 리버스모드 (수정).md
 *
 * - 발동: 일반모드에서 T > 19 (남은 잔금도 리버스에서 같이 쓴다)
 * - 첫날: 보유 ÷ 10(내림)을 무조건 매도(원문 MOC), 매수 없음
 *   토스는 장 마감 시장가가 없어(timeInForce CLS는 LIMIT만) 기준가 × 0.8 LOC로 대신한다 —
 *   증권사 괴리 한도 안에서 가장 낮은 값이라 종가가 하루 −20% 넘게 빠지지 않는 한 체결된다.
 *   체결되지 않으면 다음 날 첫매도를 다시 건다.
 * - 이후: 별지점 = 직전 5거래일 종가 평균
 *   매도: 별지점 LOC, 직전 보유 ÷ 10(내림)
 *   매수: 잔금 ÷ 4 (쿼터매수) — 별지점 − 0.01 LOC + 그 아래 분할 사다리(일반모드와 같은 방식)
 * - T: 매도 T × 0.9, 매수 T + (20 − T) × 0.25 (분할 사다리는 T 그대로)
 * - 종료: 종가 > 평단 × 0.8 → 일반모드 복귀(T 유지, 1회매수금 = 잔금 ÷ (20 − T))
 */
import { round2, round4, SPLITS } from './engine';

/** 20분할 리버스 매도 단위 — 보유를 10등분 */
export const REVERSE_SELL_DIVISOR = 10;
/** 쿼터매수 — 잔금의 1/4 */
export const REVERSE_BUY_FRACTION = 0.25;
/** 복귀 기준 — SOXL은 평단 −20%보다 종가가 크면 일반모드 */
export const REVERSE_EXIT_DROP = 0.2;
/** 별지점 = 직전 이 개수 거래일 종가 평균 */
export const REVERSE_STAR_DAYS = 5;
/** 증권사 괴리 한도(engine.ts MAX_PRICE_DEVIATION_PCT와 같은 값) — 첫매도 가격과 사다리 하한에 쓴다 */
const DEVIATION = 0.2;
const LADDER_STEPS = 8;

export type ReverseSellKind = '리버스첫매도' | '리버스매도';
export type ReverseBuyKind = '리버스매수' | '리버스분할';

export interface ReverseState {
  T: number;
  quantity: number;
  avgPrice: number;
  cash: number;
}

export interface ReverseSellLeg {
  price: number;
  quantity: number;
  kind: ReverseSellKind;
}

export interface ReverseBuyLeg {
  price: number;
  quantity: number;
  kind: ReverseBuyKind;
}

/** 일반모드에서 리버스로 넘어갈 때인가 — T > 19 */
export function isExhausted(T: number): boolean {
  return T > SPLITS - 1;
}

/** 직전 5거래일 종가 평균(최신순·오래된순 무관). 5개가 안 되면 null — 계산하지 않고 주문을 멈춘다 */
export function reverseStarPrice(closes: number[]): number | null {
  const xs = closes.filter((c) => Number.isFinite(c) && c > 0);
  if (xs.length < REVERSE_STAR_DAYS) return null;
  const last5 = xs.slice(0, REVERSE_STAR_DAYS);
  return round2(last5.reduce((a, c) => a + c, 0) / REVERSE_STAR_DAYS);
}

/** 복귀 조건 — 종가가 평단 × 0.8보다 크다 */
export function shouldExitReverse(lastClose: number, avgPrice: number): boolean {
  return lastClose > round2(avgPrice * (1 - REVERSE_EXIT_DROP));
}

export function reverseExitPrice(avgPrice: number): number {
  return round2(avgPrice * (1 - REVERSE_EXIT_DROP));
}

export function reverseSellQty(quantity: number): number {
  return Math.floor(quantity / REVERSE_SELL_DIVISOR);
}

export function reverseTAfterSell(T: number): number {
  return round4(T * 0.9);
}

export function reverseTAfterBuy(T: number): number {
  return round4(T + (SPLITS - T) * 0.25);
}

/** 리버스 체결 종류별 체결 후 T — 체결 시점의 T 기준 */
export function reverseTAfterFill(kind: ReverseSellKind | ReverseBuyKind, T: number): number {
  if (kind === '리버스첫매도' || kind === '리버스매도') return reverseTAfterSell(T);
  if (kind === '리버스매수') return reverseTAfterBuy(T);
  return T;
}

export function isReverseKind(kind: string): kind is ReverseSellKind | ReverseBuyKind {
  return kind === '리버스첫매도' || kind === '리버스매도' || kind === '리버스매수' || kind === '리버스분할';
}

/**
 * 오늘 걸 리버스 주문.
 * @param refPrice 현재가(주문 직전) — 첫매도 가격(×0.8)과 분할 사다리 하한에 쓴다
 * @param star 직전 5거래일 종가 평균 (첫날엔 쓰지 않음)
 */
export function computeReverseLegs(
  s: ReverseState,
  opts: { firstSold: boolean; refPrice: number; star: number },
): { sell: ReverseSellLeg[]; buy: ReverseBuyLeg[] } {
  const sellQty = reverseSellQty(s.quantity);
  const lower = round2(opts.refPrice * (1 - DEVIATION));

  if (!opts.firstSold) {
    return {
      sell: sellQty > 0 ? [{ price: lower, quantity: sellQty, kind: '리버스첫매도' }] : [],
      buy: [],
    };
  }

  const sell: ReverseSellLeg[] = sellQty > 0 ? [{ price: opts.star, quantity: sellQty, kind: '리버스매도' }] : [];

  const buy: ReverseBuyLeg[] = [];
  const amount = round2(s.cash * REVERSE_BUY_FRACTION);
  const buyStar = round2(opts.star - 0.01);
  // 큰수 매수 — 별지점이 현재가 +20%보다 비싸면 그 위 단의 수량까지 합쳐 건다(주문가는 엔진이 capBuyPrice로 낮춘다)
  const effectivePrice = Math.min(buyStar, round2(opts.refPrice * (1 + DEVIATION)));
  const starQty = effectivePrice > 0 ? Math.floor(amount / effectivePrice) : 0;
  // 쿼터매수 금액으로 별지점에서 1주도 못 사면 매수하지 않는다(최소 1주 강행 없음 — 잔금이 바닥난 리버스에서 넘쳐 사지 않게)
  if (starQty >= 1) {
    buy.push({ price: buyStar, quantity: starQty, kind: '리버스매수' });
    for (let k = starQty + 1; k <= starQty + LADDER_STEPS; k++) {
      const price = round2(amount / k);
      if (price < 0.01 || price < lower) break;
      buy.push({ price, quantity: 1, kind: '리버스분할' });
    }
  }
  return { sell, buy };
}
