import { weekdayLabel } from './spacex-insights';

/** 한국 증권 앱 관례 — 상승 빨강, 하락 파랑 (앱 전체 danger/brand 색과 같다) */
export const UP_COLOR = '#FF3B30';
export const DOWN_COLOR = '#3182F6';

export function changeColor(v: number | null | undefined, flat: string): string {
  if (v === null || v === undefined || v === 0) return flat;
  return v > 0 ? UP_COLOR : DOWN_COLOR;
}

export function usd(v: number, d = 2): string {
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}

export function signedUsd(v: number | null | undefined, d = 2): string {
  if (v === null || v === undefined) return '—';
  const abs = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  if (Number(abs.replace(/,/g, '')) === 0) return `$${abs}`;
  return `${v > 0 ? '+' : '−'}$${abs}`;
}

export function compactVolume(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  if (v >= 1e9) return `${(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(0)}K`;
  return String(v);
}

/** 'YYYY-MM-DD' → '12/04 (금)' */
export function dayLabel(date: string): string {
  return `${date.slice(5, 7)}/${date.slice(8, 10)} (${weekdayLabel(date)})`;
}

/** 일기 본문 첫 줄 */
export function firstLine(text: string | null): string | null {
  if (!text) return null;
  return text.split('\n').find((l) => l.trim() !== '')?.trim() ?? null;
}

export const KEYWORD_MAX_LEN = 30;
export const KEYWORDS_MAX = 20;

/** 키워드 한 개 정리(서버 normalizeKeywords와 같은 규칙): 공백 정리·맨 앞 # 제거 */
export function cleanKeyword(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().replace(/^#+\s*/, '').slice(0, KEYWORD_MAX_LEN);
}

/** 목록에 키워드 추가 — 빈 값·대소문자 무시 중복·개수 초과면 그대로 */
export function addKeyword(list: string[], raw: string): string[] {
  const k = cleanKeyword(raw);
  if (!k || list.length >= KEYWORDS_MAX || list.some((x) => x.toLowerCase() === k.toLowerCase())) return list;
  return [...list, k];
}

/** 한 달 달력 칸 — 앞쪽은 null로 채워 일요일 시작 7열에 맞춘다 */
export function monthCells(year: number, month: number): (string | null)[] {
  const first = new Date(year, month - 1, 1).getDay();
  const last = new Date(year, month, 0).getDate();
  const cells: (string | null)[] = Array(first).fill(null);
  for (let d = 1; d <= last; d++) {
    cells.push(`${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }
  return cells;
}
