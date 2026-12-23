/**
 * 미국 정규장 마감시각 확인 및 "마감 30분 전 창" 판단 — 순수함수 (API 클라이언트 비의존).
 *
 * 주의: 토스 market-calendar API의 `today`는 KST 날짜 기준이다 — KST 새벽(예: 04:30)에는
 * 진행 중인 세션(그날 05:00 마감)이 `previousBusinessDay`에 들어있다.
 * 따라서 previous/today/next 세 날짜의 세션을 모두 검사한다.
 * (2026-07-15 새벽 실제 미체결 사고의 원인 — today만 봐서 창을 놓침)
 */

export interface MarketSessionTime {
  startTime: string; // KST ISO 8601
  endTime: string;
}

export interface UsMarketDay {
  date: string;
  dayMarket: MarketSessionTime | null;
  preMarket: MarketSessionTime | null;
  regularMarket: MarketSessionTime | null; // 휴장 시 null
  afterMarket: MarketSessionTime | null;
}

export interface UsMarketCalendar {
  today: UsMarketDay;
  previousBusinessDay: UsMarketDay;
  nextBusinessDay: UsMarketDay;
}

export interface MarketWindow {
  ok: boolean;
  reason: string;
  usDate?: string;
  closeAt?: Date;
}

export interface WindowOptions {
  /** 마감 최소 N분 전까지 유효 (기본 20) */
  minBefore?: number;
  /** 마감 최대 N분 전부터 유효 (기본 35) */
  maxBefore?: number;
}

/** now가 어떤 거래일이든 정규장 마감 전 [maxBefore, minBefore]분 창 안인지 확인 (기본 [35, 20]) */
export function checkWindow(cal: UsMarketCalendar, now: Date = new Date(), opts: WindowOptions = {}): MarketWindow {
  const minBefore = opts.minBefore ?? 20;
  const maxBefore = opts.maxBefore ?? 35;
  const days: UsMarketDay[] = [cal.previousBusinessDay, cal.today, cal.nextBusinessDay];

  let nearest: { day: UsMarketDay; closeAt: Date; minutes: number } | null = null;
  for (const day of days) {
    if (!day?.regularMarket) continue;
    const closeAt = new Date(day.regularMarket.endTime);
    const minutes = (closeAt.getTime() - now.getTime()) / 60000;
    if (minutes >= minBefore && minutes <= maxBefore) {
      return { ok: true, reason: `마감 ${minutes.toFixed(1)}분 전 — 실행 창`, usDate: day.date, closeAt };
    }
    if (minutes > 0 && (!nearest || minutes < nearest.minutes)) {
      nearest = { day, closeAt, minutes };
    }
  }

  if (!nearest) {
    return { ok: false, reason: `가까운 정규장 세션 없음 (휴장?)` };
  }
  return {
    ok: false,
    reason: `마감까지 ${nearest.minutes.toFixed(1)}분 — 창(${minBefore}~${maxBefore}분 전) 아님`,
    usDate: nearest.day.date,
    closeAt: nearest.closeAt,
  };
}

export interface RegularSessionCheck {
  active: boolean;
  usDate: string | null;
}

/**
 * now가 정규장(본장) 시간 안인지 판별 — 장중 매도 감시용.
 * checkWindow와 동일한 이유(자정 근처 KST 날짜 경계, 2026-07-15 사고 재발 방지)로 3영업일을 모두 검사한다.
 */
export function activeRegularSession(cal: UsMarketCalendar, now: Date = new Date()): RegularSessionCheck {
  const days: UsMarketDay[] = [cal.previousBusinessDay, cal.today, cal.nextBusinessDay];
  const t = now.getTime();
  for (const day of days) {
    if (!day?.regularMarket) continue;
    const start = new Date(day.regularMarket.startTime).getTime();
    const end = new Date(day.regularMarket.endTime).getTime();
    if (t >= start && t <= end) return { active: true, usDate: day.date };
  }
  return { active: false, usDate: null };
}

/**
 * 지금 내는 주문이 들어갈 미국 거래일 — 정규장 중이면 그 장, 아니면 오늘(KST) 밤에 열릴 장. 휴장이면 null.
 * KST 자정이 지나면 캘린더의 today가 다음 장을 가리키므로, 장중에는 반드시 열려 있는 장을 써야 한다.
 */
export function orderUsDate(cal: UsMarketCalendar, now: Date = new Date()): string | null {
  const open = activeRegularSession(cal, now);
  if (open.active) return open.usDate;
  return cal.today.regularMarket ? cal.today.date : null;
}

/** 가장 최근에 끝난 정규장의 미국 날짜 */
export function lastClosedUsDate(cal: UsMarketCalendar, now: Date = new Date()): string | null {
  const done = [cal.previousBusinessDay, cal.today, cal.nextBusinessDay]
    .filter((d) => d?.regularMarket && new Date(d.regularMarket.endTime).getTime() <= now.getTime())
    .map((d) => d.date)
    .sort();
  return done[done.length - 1] ?? null;
}
