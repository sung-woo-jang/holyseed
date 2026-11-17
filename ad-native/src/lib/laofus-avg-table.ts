/** 추가매수 평단표 계산 — 서버 호출 없이 입력값만으로 계산 (순수 함수) */

export interface AvgTableInputs {
  /** 보유 수량 */
  qty: number;
  /** 현재 평단 */
  avg: number;
  /** 현재가 (손익 기준) */
  price: number;
  /** 추가매수 가격 */
  addPrice: number;
}

export interface AvgRow {
  /** 추가 주수 (0 = 현재) */
  add: number;
  /** 추가 투입금 */
  invest: number;
  /** 총 수량 */
  qty: number;
  /** 새 평단 */
  avg: number;
  /** 평단 변화(원 평단 대비) */
  dAvg: number;
  /** 평단 총 하락률 (음수 = 하락) */
  avgDropPct: number;
  /** 평가손익 ($) */
  pl: number;
  /** 손익률 (현재가 ÷ 새 평단 − 1) */
  rate: number;
  /** 본전까지 필요한 상승률 (새 평단 ÷ 현재가 − 1) */
  needUp: number;
  /** 평단 +20% 목표가 */
  target20: number;
  /** 목표가까지 필요한 상승률 (목표가 ÷ 현재가 − 1) */
  needTo20: number;
}

export const AVG_TARGET_PCT = 0.2;

export function validInputs(i: AvgTableInputs): boolean {
  return i.qty > 0 && i.avg > 0 && i.price > 0 && i.addPrice > 0;
}

/** add주를 추가매수했을 때의 한 행 */
export function avgRow(i: AvgTableInputs, add: number): AvgRow {
  const invest = add * i.addPrice;
  const qty = i.qty + add;
  const avg = (i.qty * i.avg + invest) / qty;
  const target20 = avg * (1 + AVG_TARGET_PCT);
  return {
    add,
    invest,
    qty,
    avg,
    dAvg: avg - i.avg,
    avgDropPct: (avg / i.avg - 1) * 100,
    pl: (i.price - avg) * qty,
    rate: (i.price / avg - 1) * 100,
    needUp: (avg / i.price - 1) * 100,
    target20,
    needTo20: (target20 / i.price - 1) * 100,
  };
}

/** 현재(0주) + step 간격으로 maxAdd주까지의 행 */
export function buildAvgTable(i: AvgTableInputs, maxAdd: number, step: number): AvgRow[] {
  if (!validInputs(i)) return [];
  const rows: AvgRow[] = [avgRow(i, 0)];
  for (let a = step; a <= maxAdd; a += step) rows.push(avgRow(i, a));
  return rows;
}
