import type { SiteWorkType, UsageKind } from '../api/site-memo';

export const WORK_TYPE_LABEL: Record<SiteWorkType, string> = {
  ROOF: '옥상방수',
  PARKING: '주차장 바닥',
  ETC: '기타',
};

export const WORK_TYPES: SiteWorkType[] = ['ROOF', 'PARKING', 'ETC'];

export const UNITS = ['통', 'kg', '말', '롤', '포', '개'];

export const USAGE_KIND_LABEL: Record<UsageKind, string> = {
  USE: '사용',
  RESTOCK: '입고',
  ADJUST: '보정',
  MOVE: '나누기',
};

export function qtyText(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** 수량 입력칸 문자열 → 숫자 (숫자·소수점 외 제거) */
export function parseQty(s: string): number {
  return Number(s.replace(/[^0-9.]/g, '')) || 0;
}

export function timeLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === now.toDateString()) return `오늘 ${hm}`;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `어제 ${hm}`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** YYYY-MM-DD → "12/3 (목)" */
export function dateLabel(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const wd = ['일', '월', '화', '수', '목', '금', '토'][new Date(y!, m! - 1, d).getDay()];
  return `${m}/${d} (${wd})`;
}
