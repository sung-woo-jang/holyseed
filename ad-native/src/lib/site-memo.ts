import type { MaterialStatus, SiteWorkType, StatusCounts } from '../api/site-memo';

export const STATUS_ORDER: MaterialStatus[] = ['NEW', 'IN_USE', 'LEFTOVER', 'DAMAGED'];

export const STATUS_LABEL: Record<MaterialStatus, string> = {
  NEW: '미개봉',
  IN_USE: '사용 중',
  LEFTOVER: '잔량',
  DAMAGED: '불량·파손',
};

/** 색만으로 구분하지 않도록 항상 글자와 함께 쓴다 (햇빛 아래에서도 읽히게) */
export const STATUS_COLOR: Record<MaterialStatus, { bg: string; fg: string }> = {
  NEW: { bg: '#E3EEFF', fg: '#1B64DA' },
  IN_USE: { bg: '#DDF5E5', fg: '#1E8A43' },
  LEFTOVER: { bg: '#FFF1CC', fg: '#A66B00' },
  DAMAGED: { bg: '#FFE0DE', fg: '#D1281E' },
};

export const WORK_TYPE_LABEL: Record<SiteWorkType, string> = {
  ROOF: '옥상방수',
  PARKING: '주차장 바닥',
  ETC: '기타',
};

export const WORK_TYPES: SiteWorkType[] = ['ROOF', 'PARKING', 'ETC'];

export const UNITS = ['통', 'kg', '말', '롤', '포', '개'];

export function qtyText(n: number): string {
  return String(Math.round(n * 100) / 100);
}

export function countsLine(c: StatusCounts): string {
  return STATUS_ORDER.filter((s) => c[s] > 0)
    .map((s) => `${STATUS_LABEL[s]} ${c[s]}`)
    .join(' · ');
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
