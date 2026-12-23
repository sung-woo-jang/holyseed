/**
 * 무한매수법 V4.0 일반모드 (SOXL 20분할, 온주 LOC) 판단 로직.
 *
 * 규칙 (방법론 원형):
 * - 별% = (20 - (40/SPLITS)×T)%, 별지점 = 평단 × (1 + 별%)
 * - 1회매수금 = 잔금 / (SPLITS - T)
 * - 전반전 (0 < T < SPLITS/2): P < 평단 → 전액 매수(T+1) / 평단 ≤ P < 별지점 → 절반(T+0.5) / P ≥ 별지점 → 매수 없음
 * - 후반전 (SPLITS/2 ≤ T < SPLITS): P < 별지점 → 전액 매수(T+1)
 * - 매도 (전/후반 공통): P ≥ 별지점 → 보유/4 쿼터매도(T×0.75) / P ≥ 평단×1.20 → 잔량 전량 매도
 * - T = 0: 사이클 시작, 1회매수금 전액 매수
 * - 매도·매수 동시 충족 시 매도 우선
 */

export interface ImuState {
  cycle: number;
  T: number;
  quantity: number; // 보유수량 (소수점 6자리)
  avgPrice: number; // 평단
  cash: number; // 무매 잔금 (계좌잔고 아님)
  principal: number; // 총원금
}

export interface BuyDecision {
  action: 'BUY';
  amountUsd: number; // orderAmount
  kind: '전액' | '절반' | '사이클시작' | '분할' | '리버스매수' | '리버스분할';
  tAfter: number;
}

export interface SellDecision {
  action: 'SELL';
  quantity: number; // 소수점 6자리
  kind: '쿼터매도' | '전량매도' | '리버스첫매도' | '리버스매도';
  tAfter: number;
}

export interface NoActionDecision {
  action: 'NONE';
  reason: string;
}

export type Decision = BuyDecision | SellDecision | NoActionDecision;

export interface Indicators {
  starPct: number; // 별% (소수, 예: 0.05 = 5%)
  starPrice: number; // 별지점
  fullSellPrice: number; // 평단 × 1.20
  oneBuyAmount: number; // 1회매수금
}

const SOXL_STAR_BASE = 20; // 별% = (20 - T)%
const FULL_SELL_PCT = 0.2; // SOXL 20% 지정가 대체
export const SPLITS = 20;

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

export function computeIndicators(s: ImuState): Indicators {
  const starPct = (SOXL_STAR_BASE - (40 / SPLITS) * s.T) / 100;
  return {
    starPct,
    starPrice: round2(s.avgPrice * (1 + starPct)),
    fullSellPrice: round2(s.avgPrice * (1 + FULL_SELL_PCT)),
    oneBuyAmount: round2(s.cash / (SPLITS - s.T)),
  };
}

/** 장마감 30분 전 가격 P 기준 주문 결정 — 매수 분기는 이제 computeBuyLocLegs가 담당, 여기는 매도 판단 전용으로 축소 */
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
  price: number;
  quantity: number;
  halfStep: boolean;
  /** 분할 사다리 leg — 기본 leg(별지점·평단) 아래에 1주씩 깔리며 체결돼도 T를 올리지 않는다 */
  ladder: boolean;
}

/** 분할 사다리 단수 — 방법론 매수표 예시가 7~8단 */
const LADDER_STEPS = 8;

/**
 * 하루에 사는 총 주 수 = floor(1회매수금 ÷ 종가). 방법론 §5 매수표를 역산한 규칙:
 * - 전반전: 별지점 leg = floor(1회매수금/2 ÷ 별지점가), 평단 leg = floor(1회매수금 ÷ 평단) − 별지점 leg 수량
 * - 후반전: 별지점 leg = floor(1회매수금 ÷ 별지점가)
 * - 그 아래 분할: (기본 leg 총 수량 + k)번째 주를 1회매수금 ÷ 그 주 수 가격에 1주씩 (T는 안 올림)
 * 종가 p에서 체결되는 leg는 한도가 ≥ p인 것뿐이라 체결 주 수는 floor(1회매수금/p)이고 쓰는 돈은 1회매수금 이하다.
 *
 * 큰수 매수: refPrice(현재가)를 주면 증권사 괴리 한도(+20%, "큰수")보다 비싼 단의 수량을 모두 기본 leg에 합친다
 * (<큰수 매수> 문서 2번 — 큰수 위의 개수를 다 더해 큰수에 걸고, 그 아래로 1개씩). 분할 단은 큰수 아래에서 시작하므로
 * 급락 뒤에도 8단이 모두 실제로 살 수 있는 가격에 깔린다. 주문가를 큰수로 낮추는 일은 capBuyPrice가 한다.
 *
 * refPrice를 주면 증권사 괴리 한도(-20%) 아래로 내려가는 분할 단은 아예 걸지 않는다 —
 * 한도가를 올려 걸면 더 높은 종가에서도 체결돼 1회매수금을 넘겨 사게 되므로 누르지 않고 뺀다.
 */
export function computeBuyLocLegs(s: ImuState, refPrice?: number): BuyLocLeg[] {
  if (s.T > SPLITS - 1) return [];
  if (s.T === 0 || s.quantity <= 0) return [];

  const ind = computeIndicators(s);
  const buyStarPrice = round2(ind.starPrice - 0.01);
  const firstHalf = s.T < SPLITS / 2;

  // amount(가상 잔금 기준 배정액)가 0 이하여도(급락으로 최소 1주 매수를 계속 강행하면서 가상
  // 잔금이 마이너스로 몰릴 수 있음) leg 자체를 걸러내지 않는다 — 정수 매수 원칙상 항상 최소 1주는
  // 시도하고, 실제 매수 가능 여부는 engine.service.ts의 실계좌 buying power 체크가 담당한다.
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
    const bigNumber = capBuyPrice(Infinity, refPrice).price;
    const total = legs.reduce((a, l) => a + l.quantity, 0);
    // 기본 leg가 모두 큰수보다 비쌀 때만 — 하나라도 아래면 분할 단은 원래 큰수 아래에 있다
    if (last.price > bigNumber) last.quantity += Math.max(0, Math.floor(ind.oneBuyAmount / bigNumber) - total);
  }
  const lowerBound = refPrice !== undefined ? round2(refPrice * (1 - MAX_PRICE_DEVIATION_PCT / 100)) : 0;
  const baseQty = legs.reduce((a, l) => a + l.quantity, 0);
  return [...legs, ...ladderLegs(ind.oneBuyAmount, baseQty, lowerBound)];
}

/** 분할 사다리 — (기본 수량 + k)번째 주를 매수금 ÷ 그 주 수 가격에 1주씩. lowerBound 아래 단은 걸지 않는다 */
function ladderLegs(amount: number, baseQty: number, lowerBound: number): BuyLocLeg[] {
  const legs: BuyLocLeg[] = [];
  for (let k = baseQty + 1; k <= baseQty + LADDER_STEPS; k++) {
    const price = round2(amount / k);
    if (price < 0.01 || price < lowerBound) break;
    legs.push({ price, quantity: 1, halfStep: false, ladder: true });
  }
  return legs;
}

/** 사이클 첫 매수의 큰수 — 전일 종가 +10% (<큰수 매수> 3줄정리 1번) */
const CYCLE_START_MARKUP = 1.1;

/**
 * 사이클 첫 매수(방법론 §5-(1) 매수표) — 큰수(전일 종가 +10%)에 1회매수금만큼, 그 아래로 분할 매수 1주씩.
 * 첫 항목이 큰수매수다. 전일 종가 −20% 아래 단은 증권사가 거부할 수 있어 뺀다.
 */
export function computeCycleStartLegs(oneBuyAmount: number, prevClose: number): BuyLocLeg[] {
  const price = round2(prevClose * CYCLE_START_MARKUP);
  const quantity = Math.max(1, Math.floor(oneBuyAmount / price));
  const lowerBound = round2(prevClose * (1 - MAX_PRICE_DEVIATION_PCT / 100));
  return [{ price, quantity, halfStep: false, ladder: false }, ...ladderLegs(oneBuyAmount, quantity, lowerBound)];
}

/**
 * 접수할 LOC 매수 leg들이 최악의 종가에서 쓰는 돈 — LOC는 종가 한 값에 한도가 ≥ 종가인 leg가 전부 체결되므로
 * 한도가 하나하나를 종가 후보로 놓고 (그 가격 이상 한도의 수량 합 × 그 가격)의 최댓값을 구한다.
 * 분할 leg까지 한도가×수량을 단순 합산하면 실제 지출보다 훨씬 커져 매수가능금액 검사가 과하게 막힌다.
 */
export function worstCaseLocSpend(legs: { orderPrice: number; quantity: number }[]): number {
  let worst = 0;
  for (const cand of legs) {
    const qty = legs.reduce((a, l) => a + (l.orderPrice >= cand.orderPrice ? l.quantity : 0), 0);
    worst = Math.max(worst, qty * cand.orderPrice);
  }
  return round2(worst);
}

export interface SellLocLeg {
  price: number;
  quantity: number;
  kind: '쿼터매도' | '전량매도';
}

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

/**
 * 전량매도(보유 3/4 지정가) 체결 후 T — 방법론 §2-(4): 지정가매도 후엔 T×0.25에서 이어간다.
 * 일부만 체결된 채 만료되면 체결 비율만큼만 줄인다(문서에 없는 경우라 비례로 정함).
 */
export function tAfterFullSell(T: number, filledQty: number, orderedQty: number): number {
  const ratio = orderedQty > 0 ? Math.min(filledQty / orderedQty, 1) : 1;
  return round4(T * (1 - 0.75 * ratio));
}

/**
 * 회수 순서 — 전량매도는 장중, LOC는 종가에 체결되므로 같은 날 주문 중 전량매도를 먼저 반영한다.
 * 그 외는 접수(id) 순서. 날짜는 clientOrderId(imu-YYYYMMDD-…)에서 읽는다.
 */
export function sortForReconcile<T extends { id: number; clientOrderId: string; kind: string }>(pendings: T[]): T[] {
  const day = (p: T) => /^imu-(\d{8})-/.exec(p.clientOrderId)?.[1] ?? '';
  const rank = (p: T) => (p.kind === '전량매도' ? 0 : 1);
  return [...pendings].sort((a, b) => {
    const da = day(a);
    const db = day(b);
    return da && da === db ? rank(a) - rank(b) || a.id - b.id : a.id - b.id;
  });
}

/** 다시 건 주문의 clientOrderId 꼬리표 — 첫 번째 `-r`, 두 번째부터 `-r2`, `-r3` … */
const REPLACED_SUFFIX = /-r(\d*)$/;

export interface ReplaceTarget<T> {
  /** 그날 처음 낸 주문 — 다시 걸 가격의 기준 */
  original: T;
  /** 마지막으로 낸 주문(취소됨) */
  last: T;
  /** 다시 걸 때 쓸 clientOrderId */
  clientOrderId: string;
}

/**
 * 그날(usDate) 낸 주문 중 체결 없이 취소돼 다시 걸어야 하는 것 — 다시 건 주문이 또 취소되면 그것도 포함한다.
 * 접수 뒤 가격이 크게 움직이면 주문가가 시세와 너무 멀어져 증권사가 LOC를 취소한다(2026-12-22 실제 발생).
 */
export function canceledOrdersToReplace<T extends { id: number; clientOrderId: string; status: string }>(
  rows: T[],
  usDate: string,
): ReplaceTarget<T>[] {
  const prefix = `imu-${usDate.replaceAll('-', '')}-`;
  const groups = new Map<string, T[]>();
  for (const r of [...rows].sort((a, b) => a.id - b.id)) {
    if (!r.clientOrderId.startsWith(prefix)) continue;
    const root = r.clientOrderId.replace(REPLACED_SUFFIX, '');
    groups.set(root, [...(groups.get(root) ?? []), r]);
  }
  const targets: ReplaceTarget<T>[] = [];
  for (const [root, group] of groups) {
    const last = group[group.length - 1]!;
    if (last.status !== 'FAILED') continue;
    const attempt = Math.max(
      ...group.map((r) => {
        const m = REPLACED_SUFFIX.exec(r.clientOrderId);
        return m ? Number(m[1] || 1) : 0;
      }),
    );
    targets.push({
      // 전부 취소된 뒤 [지금 실행]으로 새로 냈으면 같은 번호가 둘일 수 있다 — 나중 것이 기준
      original: group.filter((r) => r.clientOrderId === root).pop() ?? group[0]!,
      last,
      clientOrderId: `${root}-r${attempt === 0 ? '' : attempt + 1}`,
    });
  }
  return targets.sort((a, b) => a.last.id - b.last.id);
}

export function applyFill(
  s: ImuState,
  d: Decision,
  fill: { quantity: number; price: number; amount: number },
): ImuState {
  if (d.action === 'BUY') {
    const newQty = round6(s.quantity + fill.quantity);
    const newAvg = newQty > 0 ? round4((s.avgPrice * s.quantity + fill.price * fill.quantity) / newQty) : s.avgPrice;
    return { ...s, quantity: newQty, avgPrice: newAvg, cash: round2(s.cash - fill.amount), T: d.tAfter };
  }
  if (d.action === 'SELL') {
    const newQty = round6(s.quantity - fill.quantity);
    const cycleDone = newQty <= 0.000001;
    // 1주 미만 자투리만 남으면 팔 수 있는 물량이 없으므로 T는 0으로 돌린다
    return { ...s, quantity: cycleDone ? 0 : newQty, cash: round2(s.cash + fill.amount), T: newQty < 1 ? 0 : d.tAfter };
  }
  return s;
}

/**
 * LOC 매수 leg 가격이 기준가(현재가)에서 너무 멀면 증권사가 "전일 종가와 괴리가 크다"며
 * 주문 자체를 거부한다 — <큰수 매수> 문서(원래 키움 기준)와 동일한 현상이 토스에서도 실제
 * 발생함(2026-09-15, 사이클 초반 평단 고정 상태로 며칠 급락하자 평단 leg가 매일 REJECTED).
 * 문서 원칙대로 leg 가격을 기준가 근처로 눌러서 반드시 체결되게 하되, 수량은 그대로 둔다
 * (매수 의도·수량은 안 바뀌고 가격만 보정). 정확한 토스 임계값은 확인된 바 없어 문서 권장
 * 범위(10~20%) 중 여유 있게 20%로 시작 — 실제 REJECTED 로그가 더 보이면(임계값이 이보다
 * 낮다는 뜻) 더 줄이고, 정상적인 변동에도 자주 클램프되면(너무 타이트하다는 뜻) 늘릴 것.
 * TODO: 이 값은 추정치 — 실거래 로그(REJECTED 발생 여부·클램프 발동 빈도) 몇 사이클 지켜보고
 * 조정 필요.
 */
const MAX_PRICE_DEVIATION_PCT = 20;

/** 매수가 보정 — 기준가 +20%로 내리기만 한다. 올리면 별지점보다 비싸게 살 수 있다 */
export function capBuyPrice(
  legPrice: number,
  refPrice: number,
  maxDeviationPct: number = MAX_PRICE_DEVIATION_PCT,
): { price: number; capped: boolean } {
  const upper = round2(refPrice * (1 + maxDeviationPct / 100));
  return legPrice > upper ? { price: upper, capped: true } : { price: legPrice, capped: false };
}

/** 매도가 보정 — 기준가 −20%로 올리기만 한다. 내리면 별지점보다 싸게 팔 수 있다(높은 매도가는 토스가 받아 준다) */
export function capSellPrice(
  legPrice: number,
  refPrice: number,
  maxDeviationPct: number = MAX_PRICE_DEVIATION_PCT,
): { price: number; capped: boolean } {
  const lower = belowDeviationPrice(refPrice, maxDeviationPct);
  return legPrice < lower ? { price: lower, capped: true } : { price: legPrice, capped: false };
}

/** 이 값보다 낮은 주문가는 기준가와 너무 멀어 증권사가 거부할 수 있다 */
export function belowDeviationPrice(refPrice: number, maxDeviationPct: number = MAX_PRICE_DEVIATION_PCT): number {
  return round2(refPrice * (1 - maxDeviationPct / 100));
}
