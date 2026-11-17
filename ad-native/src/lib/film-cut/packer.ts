/**
 * 필름 재단 배치 계산 (순수 함수, 서버 호출 없음)
 *
 * 폭이 고정된 롤 필름(가로 = 필름 폭) 위에 직사각형 조각을 배치해 사용 길이(세로)를 최소화하는 스트립 패킹.
 * 예전 lab 버전(Bottom-Left 후보 위치 탐색)과 같은 방식이지만,
 * - 정렬 기준을 여러 개 돌려 보고 가장 짧은 배치를 고른다
 * - 조각 간 간격(칼 여유)을 지원한다
 * - 필름 폭보다 커서 못 넣는 조각을 조용히 버리지 않고 따로 돌려준다
 * - 재단 완료한 조각은 그 자리에 고정하고 나머지만 다시 배치한다
 */

export interface FilmPiece {
  id: string;
  /** 가로(mm) */
  w: number;
  /** 세로(mm) */
  h: number;
  qty: number;
  label?: string;
  /** 이 조각은 회전 금지 (무늬·결 방향) */
  noRotate?: boolean;
}

export interface PlacedRect {
  /** `${pieceId}:${몇 번째}` — 완료 표시의 키 */
  key: string;
  pieceId: string;
  /** 조각 목록 번호 (1부터) */
  no: number;
  x: number;
  y: number;
  /** 배치된 방향 기준 가로·세로 */
  w: number;
  h: number;
  rotated: boolean;
}

export interface PackOptions {
  filmWidth: number;
  /** 조각 사이 간격(mm) */
  gap: number;
  allowRotation: boolean;
}

export interface PackResult {
  rects: PlacedRect[];
  /** 배치하지 못한 조각 (필름 폭보다 큼) */
  oversized: { pieceId: string; no: number; count: number }[];
  /** 사용 길이(mm) */
  usedLength: number;
  pieceArea: number;
  /** 손실율(%) = (사용 면적 − 조각 면적) ÷ 사용 면적 */
  wastePct: number;
  totalCount: number;
}

interface Item {
  key: string;
  pieceId: string;
  no: number;
  w: number;
  h: number;
  canRotate: boolean;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function overlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** 간격까지 포함한(부풀린) 박스들 사이에서 w×h가 들어갈 가장 위(y 최소)·왼쪽 위치 */
function findSpot(w: number, h: number, stripW: number, boxes: Box[]): { x: number; y: number } {
  const ys = new Set<number>([0]);
  for (const b of boxes) ys.add(b.y + b.h);
  const ySorted = [...ys].sort((a, b) => a - b);
  for (const y of ySorted) {
    const band = boxes.filter((b) => b.y < y + h && b.y + b.h > y);
    const xs = new Set<number>([0]);
    for (const b of band) xs.add(b.x + b.w);
    const xSorted = [...xs].sort((a, b) => a - b);
    for (const x of xSorted) {
      if (x + w > stripW) break;
      const cand = { x, y, w, h };
      if (!band.some((b) => overlap(cand, b))) return { x, y };
    }
  }
  const bottom = boxes.reduce((m, b) => Math.max(m, b.y + b.h), 0);
  return { x: 0, y: bottom };
}

function packOnce(items: Item[], fixed: PlacedRect[], o: PackOptions): PlacedRect[] {
  const g = o.gap;
  const stripW = o.filmWidth + g; // 오른쪽 끝 조각은 간격이 필요 없으므로 그만큼 폭을 늘려 계산
  const boxes: Box[] = fixed.map((r) => ({ x: r.x, y: r.y, w: r.w + g, h: r.h + g }));
  const out: PlacedRect[] = [];
  for (const it of items) {
    const tries: { w: number; h: number; rotated: boolean }[] = [];
    if (it.w <= o.filmWidth) tries.push({ w: it.w, h: it.h, rotated: false });
    if (it.canRotate && it.w !== it.h && it.h <= o.filmWidth) tries.push({ w: it.h, h: it.w, rotated: true });
    let best: { x: number; y: number; w: number; h: number; rotated: boolean; score: number } | null = null;
    for (const t of tries) {
      const p = findSpot(t.w + g, t.h + g, stripW, boxes);
      // 점수: 놓은 뒤 끝 위치(짧을수록) → 같으면 더 왼쪽
      const score = (p.y + t.h) * 1e6 + p.x;
      if (!best || score < best.score) best = { ...p, ...t, score };
    }
    if (!best) continue;
    boxes.push({ x: best.x, y: best.y, w: best.w + g, h: best.h + g });
    out.push({ key: it.key, pieceId: it.pieceId, no: it.no, x: best.x, y: best.y, w: best.w, h: best.h, rotated: best.rotated });
  }
  return out;
}

const ORDERS: ((a: Item, b: Item) => number)[] = [
  (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.w * b.h - a.w * a.h,
  (a, b) => b.w * b.h - a.w * a.h,
  (a, b) => b.h - a.h || b.w - a.w,
  (a, b) => b.w - a.w || b.h - a.h,
  (a, b) => b.w + b.h - (a.w + a.h),
];

export function packFilm(pieces: FilmPiece[], o: PackOptions, done: Record<string, PlacedRect> = {}): PackResult {
  const items: Item[] = [];
  const fixed: PlacedRect[] = [];
  const oversized: PackResult['oversized'] = [];
  let totalCount = 0;

  pieces.forEach((p, idx) => {
    const no = idx + 1;
    const canRotate = o.allowRotation && !p.noRotate;
    const fits = p.w <= o.filmWidth || (canRotate && p.h <= o.filmWidth);
    totalCount += p.qty;
    if (!fits) {
      oversized.push({ pieceId: p.id, no, count: p.qty });
      return;
    }
    for (let i = 0; i < p.qty; i++) {
      const key = `${p.id}:${i}`;
      const d = done[key];
      if (d) fixed.push({ ...d, key, pieceId: p.id, no });
      else items.push({ key, pieceId: p.id, no, w: p.w, h: p.h, canRotate });
    }
  });

  let best: PlacedRect[] | null = null;
  let bestLen = Infinity;
  // 조각이 아주 많으면 계산이 무거워져 정렬 하나만 사용
  const orders = items.length > 160 ? ORDERS.slice(0, 1) : ORDERS;
  for (const cmp of orders) {
    const placed = packOnce([...items].sort(cmp), fixed, o);
    const len = [...fixed, ...placed].reduce((m, r) => Math.max(m, r.y + r.h), 0);
    if (len < bestLen) {
      bestLen = len;
      best = placed;
    }
  }

  const rects = [...fixed, ...(best ?? [])];
  const usedLength = rects.reduce((m, r) => Math.max(m, r.y + r.h), 0);
  const pieceArea = rects.reduce((s, r) => s + r.w * r.h, 0);
  const usedArea = usedLength * o.filmWidth;
  return {
    rects,
    oversized,
    usedLength,
    pieceArea,
    wastePct: usedArea > 0 ? ((usedArea - pieceArea) / usedArea) * 100 : 0,
    totalCount,
  };
}

/** 재단 순서표 텍스트 — 롤 시작점에서 가까운 순(위→아래, 왼→오른) */
export function cutListText(name: string, pieces: FilmPiece[], r: PackResult, o: PackOptions): string {
  const byId = new Map(pieces.map((p) => [p.id, p]));
  const sorted = [...r.rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [
    `[${name}] 필름 폭 ${o.filmWidth}mm · 사용 길이 ${(r.usedLength / 1000).toFixed(2)}m · 손실 ${r.wastePct.toFixed(1)}%`,
    '',
    ...sorted.map((x, i) => {
      const p = byId.get(x.pieceId);
      const label = p?.label ? ` ${p.label}` : '';
      return `${i + 1}. #${x.no} ${x.w}×${x.h}${x.rotated ? ' (회전)' : ''}${label} — 시작 ${x.y}mm, 왼쪽 ${x.x}mm`;
    }),
  ];
  if (r.oversized.length) {
    lines.push('', `⚠ 필름 폭보다 커서 못 넣은 조각: ${r.oversized.map((o2) => `#${o2.no}(${o2.count}개)`).join(', ')}`);
  }
  return lines.join('\n');
}
