/**
 * 과거 보유 수량·평단 복원 — 거래 이벤트를 순서대로 재생해 일별 상태를 만든다.
 * DB·토스 호출이 없는 순수 함수라 테스트하기 쉽다. 평단은 laofus/core/ledger.ts와 같은 종목별 이동평균 원가
 * (매수 = 지출 달러가 원가에 더해지고, 매도 = 평단 × 매도 수량만큼 원가가 빠진다. 입고·분할은 수량만 바뀐다).
 */

export type HoldingEventKind = 'BUY' | 'SELL' | 'ADJ';

export interface HoldingEvent {
  symbol: string;
  /** 미국 거래일 — 이 날짜 마감 상태부터 반영된다 */
  date: string;
  kind: HoldingEventKind;
  /** BUY·ADJ: 늘어난 수량(ADJ는 음수 가능), SELL: 판 수량(양수) */
  quantity: number;
  /** BUY: 쓴 달러(양수), SELL: 받은 달러(양수), ADJ: 무시 */
  cash: number;
  /** 같은 날짜 안 처리 순서(작은 것 먼저) */
  order: number;
}

export interface DayPosition {
  quantity: number;
  /** 수량이 0이면 null */
  avgPrice: number | null;
}

const EPS = 1e-6;

const usDateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });

/** 체결 시각 → 미국 거래일(뉴욕 날짜). KST 새벽 체결은 전날 미국 거래일이 된다 */
export function usTradeDate(at: Date): string {
  return usDateFormat.format(at);
}

interface State {
  q: number;
  cost: number;
}

/**
 * dates(오름차순) 각 날짜 마감 시점의 종목별 수량·평단.
 * dates보다 이른 이벤트도 모두 반영하므로 시작 시점 보유분이 자동으로 이어진다.
 */
export function replayHoldings(events: HoldingEvent[], dates: string[]): Map<string, Map<string, DayPosition>> {
  const sorted = [...events].sort((a, b) => (a.date === b.date ? a.order - b.order : a.date < b.date ? -1 : 1));
  const state = new Map<string, State>();
  const out = new Map<string, Map<string, DayPosition>>();
  let i = 0;

  const apply = (e: HoldingEvent) => {
    const s = state.get(e.symbol) ?? { q: 0, cost: 0 };
    if (e.kind === 'BUY') {
      s.q += e.quantity;
      s.cost += e.cash;
    } else if (e.kind === 'SELL') {
      const avg = s.q > EPS ? s.cost / s.q : 0;
      s.cost -= avg * e.quantity;
      s.q -= e.quantity;
    } else {
      s.q += e.quantity;
    }
    if (Math.abs(s.q) < EPS) {
      s.q = 0;
      if (Math.abs(s.cost) < 0.01) s.cost = 0;
    }
    state.set(e.symbol, s);
  };

  for (const date of dates) {
    while (i < sorted.length && sorted[i].date <= date) apply(sorted[i++]);
    const day = new Map<string, DayPosition>();
    for (const [symbol, s] of state) {
      day.set(symbol, { quantity: s.q, avgPrice: s.q > EPS ? s.cost / s.q : null });
    }
    out.set(date, day);
  }
  return out;
}

export interface SnapshotPoint {
  date: string;
  /** 종목별 수량 */
  quantities: Record<string, number>;
}

export interface VerifyResult {
  /** 이 날짜부터 현재까지 끝점·스냅샷과 어긋남이 없다 — 확인 못 하면 null */
  verifiedFrom: string | null;
  /** 어긋난 지점 설명(최대 몇 개) */
  mismatches: string[];
  /** 대조에 쓴 스냅샷 수 */
  checked: number;
}

const QTY_TOL = 1e-4;

/**
 * 한 종목의 복원 결과를 실측과 대조한다.
 * - 끝점: 마지막 복원 수량 = 현재 토스 보유 수량이어야 한다(아니면 어느 구간도 확정 못 함 → null).
 * - 스냅샷(`account_snapshots`): 그 날짜 마감 또는 전날 마감 수량과 일치해야 한다(찍은 시각이 장 전후일 수 있어 둘 다 허용).
 *   가장 늦은 불일치 다음 날짜부터 확정으로 본다.
 */
export function verifyHistory(
  symbol: string,
  history: Map<string, Map<string, DayPosition>>,
  currentQuantity: number,
  snapshots: SnapshotPoint[],
): VerifyResult {
  const dates = [...history.keys()].sort();
  const mismatches: string[] = [];
  if (dates.length === 0) return { verifiedFrom: null, mismatches: ['복원할 날짜가 없음'], checked: 0 };

  const qtyOn = (d: string) => history.get(d)?.get(symbol)?.quantity ?? 0;
  const last = dates[dates.length - 1];
  if (Math.abs(qtyOn(last) - currentQuantity) > QTY_TOL) {
    mismatches.push(`${last} 복원 ${round4(qtyOn(last))}주 ≠ 토스 현재 ${round4(currentQuantity)}주`);
    return { verifiedFrom: null, mismatches, checked: 0 };
  }

  let lastBad: string | null = null;
  let checked = 0;
  for (const snap of [...snapshots].sort((a, b) => a.date.localeCompare(b.date))) {
    if (!(symbol in snap.quantities) && !history.has(snap.date)) continue;
    const idx = dates.indexOf(snap.date);
    if (idx < 0) continue;
    const want = snap.quantities[symbol] ?? 0;
    const sameDay = qtyOn(snap.date);
    const prevDay = idx > 0 ? qtyOn(dates[idx - 1]) : sameDay;
    checked++;
    if (Math.abs(sameDay - want) > QTY_TOL && Math.abs(prevDay - want) > QTY_TOL) {
      lastBad = snap.date;
      if (mismatches.length < 5) mismatches.push(`${snap.date} 복원 ${round4(sameDay)}주 ≠ 스냅샷 ${round4(want)}주`);
    }
  }
  if (lastBad === null) return { verifiedFrom: dates[0], mismatches, checked };
  const next = dates.find((d) => d > (lastBad as string));
  return { verifiedFrom: next ?? null, mismatches, checked };
}

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;
