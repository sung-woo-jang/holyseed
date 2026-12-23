/**
 * 무한매수법 V4.0 일반모드 (SOXL 20분할, 온주 LOC) 판단 로직 — 백엔드 laofus/core/engine.ts를 그대로 복제.
 * ad-native는 yarn workspace가 아니라 백엔드 코드를 직접 import할 수 없어서(Metro 번들러 별도 설정 필요) 여기 복제한다.
 * 엔진과 같은지는 백엔드의 laofus/services/app-parity.spec.ts가 검사한다. 고치면 그 테스트를 돌린다.
 */

export interface ImuState {
  cycle: number;
  T: number;
  quantity: number;
  avgPrice: number;
  cash: number;
  principal: number;
}

export interface BuyDecision {
  action: 'BUY';
  amountUsd: number;
  kind: '전액' | '절반' | '사이클시작' | '분할';
  tAfter: number;
}

export interface SellDecision {
  action: 'SELL';
  quantity: number;
  kind: '쿼터매도' | '전량매도';
  tAfter: number;
}

export interface NoActionDecision {
  action: 'NONE';
  reason: string;
}

export type Decision = BuyDecision | SellDecision | NoActionDecision;

export interface Indicators {
  starPct: number;
  starPrice: number;
  fullSellPrice: number;
  oneBuyAmount: number;
}

const SOXL_STAR_BASE = 20;
const FULL_SELL_PCT = 0.2;
export const SPLITS = 20;

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

export function computeIndicators(s: ImuState): Indicators {
  // 별% 계수는 분할수에 따라 달라진다: 40분할은 (20-T)%, 20분할은 (20-2T)% — 계수 = 40/SPLITS
  const starPct = (SOXL_STAR_BASE - (40 / SPLITS) * s.T) / 100;
  return {
    starPct,
    starPrice: round2(s.avgPrice * (1 + starPct)),
    fullSellPrice: round2(s.avgPrice * (1 + FULL_SELL_PCT)),
    oneBuyAmount: round2(s.cash / (SPLITS - s.T)),
  };
}

export function decide(s: ImuState, price: number): Decision {
  if (s.T > SPLITS - 1) {
    return { action: 'NONE', reason: `T=${s.T} > ${SPLITS - 1}: 리버스모드 대상 — 자동화 미지원, 수동 확인 필요` };
  }

  const ind = computeIndicators(s);

  if (s.T === 0 || s.quantity <= 0) {
    if (s.cash < ind.oneBuyAmount) {
      return { action: 'NONE', reason: `잔금 부족: $${s.cash} < 1회매수금 $${ind.oneBuyAmount}` };
    }
    return { action: 'BUY', amountUsd: ind.oneBuyAmount, kind: '사이클시작', tAfter: 1 };
  }

  if (price >= ind.fullSellPrice) {
    return { action: 'SELL', quantity: round6(s.quantity), kind: '전량매도', tAfter: 0 };
  }
  if (price >= ind.starPrice) {
    const q = round6(s.quantity / 4);
    return { action: 'SELL', quantity: q, kind: '쿼터매도', tAfter: round4(s.T * 0.75) };
  }

  const firstHalf = s.T < SPLITS / 2;
  if (firstHalf) {
    if (price < s.avgPrice) {
      return buyOrSkip(s, ind.oneBuyAmount, '전액', s.T + 1);
    }
    return buyOrSkip(s, round2(ind.oneBuyAmount / 2), '절반', s.T + 0.5);
  }
  return buyOrSkip(s, ind.oneBuyAmount, '전액', s.T + 1);
}

function buyOrSkip(s: ImuState, amount: number, kind: '전액' | '절반', tAfter: number): Decision {
  if (amount < 1) {
    return { action: 'NONE', reason: `매수금 $${amount} < 최소 $1` };
  }
  if (s.cash < amount) {
    return { action: 'NONE', reason: `잔금 부족: $${s.cash} < 매수금 $${amount}` };
  }
  return { action: 'BUY', amountUsd: amount, kind, tAfter: round4(tAfter) };
}

export interface BuyLocLeg {
  price: number; // LOC 지정가
  quantity: number; // 온주(정수) 수량
  halfStep: boolean; // true=T+0.5 단위(전반전 2-leg 중 하나), false=T+1 단위(후반전 단일 leg)
  ladder: boolean; // 분할 사다리 — 기본 leg 아래에 1주씩, 체결돼도 T 불변
}

export interface SellLocLeg {
  price: number;
  quantity: number;
  kind: '쿼터매도' | '전량매도';
}

/**
 * 온주(정수) LOC 매수 — 그날 현재가를 관찰하지 않고 engine_state만으로 미리 걸어둘 매수 주문을 계산한다.
 * 하루 총 주 수 = floor(1회매수금 ÷ 종가) (백엔드 core/engine.ts와 동일 규칙):
 * - 전반전(T<SPLITS/2): 별지점 leg = floor(1회매수금/2 ÷ 별지점가), 평단 leg = floor(1회매수금 ÷ 평단) − 별지점 leg
 * - 후반전: 별지점 leg = floor(1회매수금 ÷ 별지점가)
 * - 그 아래 분할: (기본 leg 총 수량 + k)번째 주를 1회매수금 ÷ 주 수 가격에 1주씩 (T 안 올림)
 * - 큰수 매수: refPrice(현재가)를 주면 +20%보다 비싼 단의 수량을 모두 기본 leg에 합친다(분할은 그 아래에서 시작)
 * refPrice(현재가)를 주면 −20% 아래로 내려가는 분할 단은 걸지 않는다.
 */
export function computeBuyLocLegs(s: ImuState, refPrice?: number): BuyLocLeg[] {
  if (s.T > SPLITS - 1) return [];
  if (s.T === 0 || s.quantity <= 0) return [];

  const ind = computeIndicators(s);
  // 방법론 3-(5): 별지점이 매수·매도에서 겹치는 걸 막기 위해 매수 쪽 별지점만 0.01 낮춘다(매도는 그대로).
  const buyStarPrice = round2(ind.starPrice - 0.01);
  const firstHalf = s.T < SPLITS / 2;

  const legs: BuyLocLeg[] = [];
  if (firstHalf) {
    const starQty = Math.max(Math.floor(round2(ind.oneBuyAmount / 2) / buyStarPrice), 1);
    const avgQty = Math.max(Math.floor(ind.oneBuyAmount / s.avgPrice) - starQty, 1);
    legs.push({ price: buyStarPrice, quantity: starQty, halfStep: true, ladder: false });
    legs.push({ price: s.avgPrice, quantity: avgQty, halfStep: true, ladder: false });
  } else {
    const starQty = Math.max(Math.floor(ind.oneBuyAmount / buyStarPrice), 1);
    legs.push({ price: buyStarPrice, quantity: starQty, halfStep: false, ladder: false });
  }

  if (ind.oneBuyAmount <= 0) return legs;
  const last = legs[legs.length - 1]!;
  if (refPrice !== undefined) {
    const bigNumber = round2(refPrice * 1.2);
    const total = legs.reduce((a, l) => a + l.quantity, 0);
    if (last.price > bigNumber) last.quantity += Math.max(0, Math.floor(ind.oneBuyAmount / bigNumber) - total);
  }
  const lowerBound = refPrice !== undefined ? round2(refPrice * 0.8) : 0;
  const baseQty = legs.reduce((a, l) => a + l.quantity, 0);
  for (let k = baseQty + 1; k <= baseQty + 8; k++) {
    const price = round2(ind.oneBuyAmount / k);
    if (price < 0.01 || price < lowerBound) break;
    legs.push({ price, quantity: 1, halfStep: false, ladder: true });
  }
  return legs;
}

/**
 * 온주(정수) LOC 매도 — 보유수량을 1/4(별지점가) + 나머지(평단×1.2가)로 미리 쪼개 동시에 걸어둔다.
 * 두 leg를 더하면 정확히 보유수량(정수부)이라 오버셀 없음.
 */
export function computeSellLocLegs(s: ImuState): SellLocLeg[] {
  if (s.T > SPLITS - 1) return [];
  if (s.quantity <= 0) return [];

  const ind = computeIndicators(s);
  const wholeQty = Math.floor(s.quantity);
  const quarterQty = Math.floor(s.quantity / 4);
  const restQty = wholeQty - quarterQty;

  const legs: SellLocLeg[] = [];
  if (quarterQty > 0) legs.push({ price: ind.starPrice, quantity: quarterQty, kind: '쿼터매도' });
  if (restQty > 0) legs.push({ price: ind.fullSellPrice, quantity: restQty, kind: '전량매도' });
  return legs;
}

export function applyFill(s: ImuState, d: Decision, fill: { quantity: number; price: number; amount: number }): ImuState {
  if (d.action === 'BUY') {
    const newQty = round6(s.quantity + fill.quantity);
    const newAvg = newQty > 0 ? round4((s.avgPrice * s.quantity + fill.price * fill.quantity) / newQty) : s.avgPrice;
    return { ...s, quantity: newQty, avgPrice: newAvg, cash: round2(s.cash - fill.amount), T: d.tAfter };
  }
  if (d.action === 'SELL') {
    const newQty = round6(s.quantity - fill.quantity);
    const cycleDone = newQty <= 0.000001;
    return { ...s, quantity: cycleDone ? 0 : newQty, cash: round2(s.cash + fill.amount), T: newQty < 1 ? 0 : d.tAfter };
  }
  return s;
}
