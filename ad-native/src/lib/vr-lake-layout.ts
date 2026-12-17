/**
 * VR 타일 시트의 "저수지로 보면" 그림 좌표 계산 (viewBox 320×120).
 * 그림 컴포넌트(VrTileGuideSheet의 Lake)와 분리해 둔 순수 함수라 값만 넣어 확인할 수 있다.
 *
 * 저수지(왼쪽): 0부터 그리면 밴드 세 줄이 맨 위에 몰려 차이가 안 보여서, 밴드·평가금 주변만 잘라 그린다
 * (lo = min(최소 밴드, 평가금) × 0.85, hi = max(최대 밴드, 평가금) × 1.08). 바닥의 끊김 표시가 잘린 축이라는 뜻.
 * 연못(오른쪽): 높이 = 사이클 시작 Pool, 수위 = 현재 Pool, 점선 = 사용 한도(시작 Pool × (1 − 한도%)).
 */

export interface LakeInput {
  v: number;
  minBand: number;
  maxBand: number;
  marketValue: number | null;
  pool: number;
  poolStart: number | null;
  limitPct: number;
}

export interface LakeLine {
  key: 'max' | 'v' | 'min';
  y: number;
  label: string;
  /** 라벨 글자 기준선 y (선과 가까운 다른 라벨을 피해 위·아래로 둔다) */
  labelY: number;
  /** 평가금이 이 선을 넘어 매수·매도 구간에 들어갔는지 */
  crossed: boolean;
}

export interface LakeLayout {
  /** 평가금 수면 y — 물은 여기서 바닥(102)까지 */
  waterY: number;
  waterLabel: string;
  lines: LakeLine[];
  pond: { poolY: number; poolLabel: string; poolLabelY: number; limitY: number; startLabel: string } | null;
}

// 저수지 안쪽: 바닥 104, 위쪽 18까지 쓴다
const RES_BOTTOM = 104;
const RES_TOP = 18;
// 연못 안쪽: 바닥 104, 시작 Pool이 닿는 높이 50
const POND_BOTTOM = 104;
const POND_TOP = 50;
const LABEL_GAP = 12;

export const money0 = (v: number) => `${v < 0 ? '−' : ''}$${Math.round(Math.abs(v)).toLocaleString('en-US')}`;

export function computeLake(c: LakeInput): LakeLayout | null {
  const mv = c.marketValue;
  if (mv === null || !(c.maxBand > c.minBand)) return null;

  const lo = Math.min(c.minBand, mv) * 0.85;
  const hi = Math.max(c.maxBand, mv) * 1.08;
  const y = (val: number) => RES_BOTTOM - ((val - lo) / (hi - lo)) * (RES_BOTTOM - RES_TOP);

  const raw: Omit<LakeLine, 'labelY'>[] = [
    { key: 'max', y: y(c.maxBand), label: `최대 밴드 ${money0(c.maxBand)}${mv > c.maxBand ? ' · 매도 구간' : ''}`, crossed: mv > c.maxBand },
    { key: 'v', y: y(c.v), label: `V ${money0(c.v)}`, crossed: false },
    { key: 'min', y: y(c.minBand), label: `최소 밴드 ${money0(c.minBand)}${mv < c.minBand ? ' · 매수 구간' : ''}`, crossed: mv < c.minBand },
  ];
  // 라벨은 선 위에 붙이되, 바로 위 선과 너무 가까우면 선 아래로 내린다
  const lines: LakeLine[] = raw.map((l, i) => {
    const above = raw[i - 1];
    const tight = above !== undefined && l.y - above.y < LABEL_GAP;
    return { ...l, labelY: tight ? l.y + 10 : l.y - 3 };
  });

  let pond: LakeLayout['pond'] = null;
  if (c.poolStart !== null && c.poolStart > 0) {
    const py = (val: number) => POND_BOTTOM - Math.min(Math.max(val / c.poolStart!, 0), 1) * (POND_BOTTOM - POND_TOP);
    const poolY = py(c.pool);
    pond = {
      poolY,
      poolLabel: `Pool ${money0(c.pool)}`,
      // 수면 바로 위, 연못 벽 위로 넘어가지 않게
      poolLabelY: Math.max(poolY - 3, POND_TOP + 6),
      limitY: py(c.poolStart * (1 - c.limitPct / 100)),
      startLabel: `시작 ${money0(c.poolStart)}`,
    };
  }

  return { waterY: y(mv), waterLabel: `평가금 ${money0(mv)}`, lines, pond };
}
