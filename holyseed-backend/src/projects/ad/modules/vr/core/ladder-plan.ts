/**
 * VR 예약주문 계단(ladder) 계획 — 순수함수.
 *
 * 매일 트레이딩 데이(KST 09:00~다음날 08:50) 동안 "1주씩 지정가 DAY" 예약주문을 매수·매도 각각
 * steps단계만큼 걸어두고, 체결돼서 상태가 바뀌면 5분 틱마다 부족한 단계만 채워 넣는다.
 * 매수 트리거가 = 최소밴드 ÷ 직전 보유수량, 매도 트리거가 = 최대밴드 ÷ 직전 보유수량 (ladder.ts와 동일 공식).
 * 밴드는 사이클 안에서 고정이라 한 단계가 체결돼도 나머지 단계 가격은 안 변한다 — 그래서 "없는 단계만 추가"로 충분하다.
 *
 * 칸당 수량(lot, 2026-12-21): 1주씩이면 보유가 늘수록 칸 간격(≈ 1/보유)이 좁아져 칸 몇 개로는 하루 변동을 못 덮는다.
 * 그래서 칸 간격이 목표(기본 1%)쯤 되도록 lot = max(1, round(보유 × 목표%))주씩 건다. 칸 i의 직전 보유는 보유 ± i×lot,
 * 가격은 같은 공식(밴드 ÷ 직전 보유) — lot=1이면 예전과 똑같다.
 */

export interface LadderRung {
  side: 'BUY' | 'SELL';
  /** 체결 직전 보유수량 (clientOrderId 식별용) */
  prevQty: number;
  price: number;
  /** 이 칸에서 사고팔 수량 (lot, 매도 마지막 칸은 남은 보유만큼) */
  quantity: number;
}

export interface OpenOrderLite {
  side: 'BUY' | 'SELL';
  price: number;
  quantity: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** 반올림 방식 차이(예: 100.775 → 100.77/100.78)로 1센트 어긋난 같은 단계를 중복으로 안 걸도록 1센트까지 같은 가격으로 본다 */
const TICK_TOLERANCE = 0.011;

/** 기본 목표 칸 간격(%) */
export const DEFAULT_LADDER_STEP_PCT = 1;

/** 칸 수 — vr_settings.ladder_steps(1~10). 예전 env VR_LADDER_STEPS는 2026-12-21부터 쓰지 않는다 */
export function ladderStepsFor(settings: { ladderSteps?: number | null }): number {
  const n = Math.floor(Number(settings.ladderSteps ?? 3));
  return Number.isFinite(n) ? Math.min(10, Math.max(1, n)) : 3;
}

/** 칸당 수량 — 칸 간격이 목표 %쯤 되도록 보유의 목표%를 반올림(최소 1주) */
export function lotSizeFor(quantity: number, stepPct: number = DEFAULT_LADDER_STEP_PCT): number {
  if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(stepPct) || stepPct <= 0) return 1;
  return Math.max(1, Math.round((quantity * stepPct) / 100));
}

export function planLadder(params: {
  quantity: number;
  minBand: number;
  maxBand: number;
  pool: number;
  cyclePoolStart: number;
  poolLimitPct: number;
  steps: number;
  /** 칸당 수량 (기본 1) */
  lot?: number;
}): { buys: LadderRung[]; sells: LadderRung[] } {
  const { quantity, minBand, maxBand, pool, cyclePoolStart, poolLimitPct, steps } = params;
  const lot = Math.max(1, Math.floor(params.lot ?? 1));

  // decision.ts와 같은 Pool 사용한도: 사이클 시작 Pool의 (100-한도%) 밑으로는 못 내려간다
  const reserveFloor = round2((cyclePoolStart * (100 - poolLimitPct)) / 100);
  const usablePool = round2(pool - reserveFloor);

  const buys: LadderRung[] = [];
  let used = 0;
  for (let i = 0; i < steps; i++) {
    const prevQty = quantity + i * lot;
    if (prevQty <= 0) break;
    const price = round2(minBand / prevQty);
    used = round2(used + price * lot);
    if (used > usablePool) break;
    buys.push({ side: 'BUY', prevQty, price, quantity: lot });
  }

  const sells: LadderRung[] = [];
  for (let i = 0; i < steps; i++) {
    const prevQty = quantity - i * lot;
    if (prevQty <= 0) break;
    sells.push({ side: 'SELL', prevQty, price: round2(maxBand / prevQty), quantity: Math.min(lot, prevQty) });
  }
  return { buys, sells };
}

/** 이미 걸려 있는 주문(같은 방향·같은 가격, 남은 수량 1 이상 — 부분 체결된 칸도 걸린 것으로 봄)은 제외하고 새로 걸어야 할 단계만 남긴다 */
export function missingRungs(planned: LadderRung[], open: OpenOrderLite[]): LadderRung[] {
  const remaining = open.map((o) => ({ ...o }));
  return planned.filter((rung) => {
    const idx = remaining.findIndex(
      (o) => o.side === rung.side && Math.abs(o.price - rung.price) <= TICK_TOLERANCE && o.quantity >= 1,
    );
    if (idx < 0) return true;
    remaining.splice(idx, 1);
    return false;
  });
}

/** 현재가에서 지금 바로 체결될 주문(매수: 지정가 ≥ 현재가, 매도: 지정가 ≤ 현재가)의 수량 합 */
export function marketableQty(orders: OpenOrderLite[], side: 'BUY' | 'SELL', price: number): number {
  return orders
    .filter((o) => o.side === side && (side === 'BUY' ? o.price >= price : o.price <= price))
    .reduce((sum, o) => sum + o.quantity, 0);
}
