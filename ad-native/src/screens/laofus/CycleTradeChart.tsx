import { useId } from 'react';
import { Pressable, Text, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Svg, { Circle, ClipPath, Defs, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import type { TradeDto } from '../../api/laofus';
import { autoScale, useChartViewport } from '../../lib/chart-viewport';
import { useTheme } from '../../lib/theme';
import ChartLegend from '../../components/charts/ChartLegend';

function n(v: string | number | null | undefined): number {
  return Number(v ?? 0);
}
function usd(v: number, d = 2): string {
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}
function kstDate(iso: string): string {
  return new Date(iso).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' });
}

/** 두 라벨의 y좌표가 minGap보다 가까우면 중간점 기준으로 서로 밀어내 겹침을 방지 */
function resolveLabelPair(y1: number, y2: number, minGap: number): [number, number] {
  const gap = y2 - y1;
  if (Math.abs(gap) >= minGap) return [y1, y2];
  const mid = (y1 + y2) / 2;
  const half = minGap / 2;
  return gap >= 0 ? [mid - half, mid + half] : [mid + half, mid - half];
}

const AVG_COLOR = '#A78BFA';
const H = 240;
const PAD = { l: 8, r: 56, t: 16, b: 24 };
/** 처음 보일 체결 수(최근 기준) */
const INITIAL_SPAN = 30;

interface CycleTradeChartProps {
  trades: TradeDto[];
  width: number;
  /** 점을 탭했을 때 그 체결 — 체결 상세로 이동용 */
  onPick?: (trade: TradeDto) => void;
}

/**
 * 사이클 내 체결가 vs 평단 라인차트 — 트레이딩뷰식 조작(useChartViewport).
 * 좌우로 밀어 이동, 두 손가락 확대, 길게 눌러 십자선(손 떼도 남음), 값은 위 범례에 표시.
 */
export default function CycleTradeChart({ trades, width, onPick }: CycleTradeChartProps) {
  const theme = useTheme();
  const clipId = `cyc-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const pts = trades.filter((t) => t.kind !== '이월');
  const W = Math.max(280, width);
  const plotW = W - PAD.l - PAD.r;
  const vp = useChartViewport({
    n: pts.length,
    plotL: PAD.l,
    plotW,
    initialSpan: INITIAL_SPAN,
    onTapIndex: onPick ? (i) => pts[i] && onPick(pts[i]!) : undefined,
  });
  if (pts.length < 2) return null;

  const { i0, i1, x: xs, cross } = vp;
  const visible = pts.slice(i0, i1 + 1);
  const scale = autoScale(visible.flatMap((t) => [n(t.price), n(t.avgAfter)]));
  const plotH = H - PAD.t - PAD.b;
  const ys = (v: number) => PAD.t + (1 - (v - scale.lo) / (scale.hi - scale.lo || 1)) * plotH;
  const path = (get: (t: TradeDto) => number) =>
    visible.map((t, k) => `${k === 0 ? 'M' : 'L'}${xs(i0 + k).toFixed(1)},${ys(get(t)).toFixed(1)}`).join(' ');

  const last = pts[pts.length - 1]!;
  const shown = cross != null ? pts[cross]! : last;
  const dotR = vp.span > 45 ? 2.5 : 4;
  const every = Math.max(1, Math.ceil(vp.span / 5));
  const inPlot = (x: number) => x >= PAD.l + 14 && x <= W - PAD.r - 14;

  // 매도 라벨: 보이는 것만, 가까우면 위로 쌓기
  let lastLabelX = -Infinity;
  let stack = 0;
  const sellLabels = visible
    .map((t, k) => ({ t, i: i0 + k }))
    .filter(({ t }) => t.side === 'SELL')
    .map(({ t, i }) => {
      const x = xs(i);
      const y = ys(n(t.price));
      stack = x - lastLabelX < 60 ? stack + 1 : 0;
      lastLabelX = x;
      const labelY = Math.min(y - 22, Math.max(PAD.t + 18, y - 40 - stack * 36));
      // 매도 시 평단은 변동 없음(엔진 로직) → avgAfter가 곧 이 매도분의 원가
      const profit = (n(t.price) - n(t.avgAfter)) * n(t.quantity);
      const text = `${t.kind} ${usd(n(t.price))}`;
      const profitText = `${profit >= 0 ? '+' : ''}${usd(profit)}`;
      const boxW = Math.max(text.length, profitText.length) * 6 + 12;
      return { x, y, labelY, text, profitText, profit, boxW };
    });

  const gridColor = theme.dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)';
  const priceColor = theme.brand;
  const tagBg = theme.dark ? '#0F1115' : '#191F28';
  const axisX = W - PAD.r;
  const clampY = (y: number) => Math.min(H - PAD.b - 8, Math.max(PAD.t + 2, y));
  const [lastPriceY, lastAvgY] = resolveLabelPair(clampY(ys(n(last.price))), clampY(ys(n(last.avgAfter))), 18);

  const crossX = cross != null ? xs(cross) : 0;
  const crossY = cross != null ? Math.min(H - PAD.b, Math.max(PAD.t, vp.crossY ?? ys(n(shown.price)))) : 0;
  const crossVal = scale.lo + (1 - (crossY - PAD.t) / plotH) * (scale.hi - scale.lo);
  const crossDate = cross != null ? kstDate(shown.date) : '';
  const dateTagW = crossDate.length * 6.5 + 12;
  const dateTagX = Math.max(PAD.l, Math.min(axisX - dateTagW, crossX - dateTagW / 2));

  return (
    <View>
      <Text style={{ color: theme.textMuted, fontSize: 11.5 }}>
        {`${shown.seq}차 · ${kstDate(shown.date)} · ${shown.kind}${cross == null ? ' · 최근' : ''}  ·  T ${n(shown.tBefore)}→${n(shown.tAfter)} · 잔금 ${usd(n(shown.cashAfter))}`}
      </Text>
      <View style={{ marginBottom: 6, marginTop: -4 }}>
        <ChartLegend
          items={[
            { kind: 'line', color: priceColor, label: '체결가', value: usd(n(shown.price)) },
            { kind: 'line', color: AVG_COLOR, label: '체결 후 평단', value: usd(n(shown.avgAfter)) },
            ...(sellLabels.length > 0 ? [{ kind: 'dash' as const, color: theme.danger, label: '매도 체결 (손익)' }] : []),
          ]}
        />
      </View>

      <GestureDetector gesture={vp.gesture}>
        <View ref={vp.webRef} style={{ width: W, height: H }} collapsable={false}>
          <Svg width={W} height={H}>
            <Defs>
              <ClipPath id={clipId}>
                <Rect x={PAD.l} y={0} width={plotW} height={H - PAD.b} />
              </ClipPath>
            </Defs>

            {scale.ticks.map((v) => (
              <G key={v}>
                <Line x1={PAD.l} x2={axisX} y1={ys(v)} y2={ys(v)} stroke={gridColor} strokeWidth={1} />
                <SvgText x={axisX + 6} y={ys(v) + 4} fontSize={10} fill={theme.textMuted}>
                  {v}
                </SvgText>
              </G>
            ))}
            <Line x1={PAD.l} x2={axisX} y1={H - PAD.b} y2={H - PAD.b} stroke={theme.border} strokeWidth={1} />

            {visible.map((t, k) => {
              const i = i0 + k;
              return i % every === 0 && inPlot(xs(i)) ? (
                <SvgText key={i} x={xs(i)} y={H - PAD.b + 15} textAnchor="middle" fontSize={10} fill={theme.textMuted}>
                  {kstDate(t.date)}
                </SvgText>
              ) : null;
            })}

            <G clipPath={`url(#${clipId})`}>
              <Path d={path((t) => n(t.avgAfter))} fill="none" stroke={AVG_COLOR} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              <Path d={path((t) => n(t.price))} fill="none" stroke={priceColor} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />

              {visible.map((t, k) => (
                <G key={i0 + k}>
                  <Circle cx={xs(i0 + k)} cy={ys(n(t.price))} r={dotR} fill={priceColor} stroke={theme.card} strokeWidth={dotR > 3 ? 2 : 1} />
                  <Circle cx={xs(i0 + k)} cy={ys(n(t.avgAfter))} r={dotR} fill={AVG_COLOR} stroke={theme.card} strokeWidth={dotR > 3 ? 2 : 1} />
                </G>
              ))}

              {sellLabels.map((s, idx) => (
                <G key={idx}>
                  <Line x1={s.x} x2={s.x} y1={s.y - 6} y2={s.labelY + 16} stroke={theme.danger} strokeWidth={1} strokeDasharray="2,2" />
                  <Rect x={s.x - s.boxW / 2} y={s.labelY - 18} width={s.boxW} height={32} rx={4} fill={theme.card} stroke={theme.danger} strokeWidth={1} />
                  <SvgText x={s.x} y={s.labelY - 5} textAnchor="middle" fontSize={11} fontWeight="700" fill={theme.danger}>
                    {s.text}
                  </SvgText>
                  <SvgText x={s.x} y={s.labelY + 10} textAnchor="middle" fontSize={11} fontWeight="700" fill={s.profit >= 0 ? theme.brand : theme.danger}>
                    {s.profitText}
                  </SvgText>
                </G>
              ))}

              {cross != null && (
                <G>
                  <Line x1={crossX} x2={crossX} y1={0} y2={H - PAD.b} stroke={theme.textMuted} strokeWidth={1} strokeDasharray="3,3" />
                  <Line x1={PAD.l} x2={axisX} y1={crossY} y2={crossY} stroke={theme.textMuted} strokeWidth={1} strokeDasharray="3,3" />
                  <Circle cx={crossX} cy={ys(n(shown.price))} r={5.5} fill={theme.card} stroke={priceColor} strokeWidth={2.5} />
                  <Circle cx={crossX} cy={ys(n(shown.avgAfter))} r={5.5} fill={theme.card} stroke={AVG_COLOR} strokeWidth={2.5} />
                </G>
              )}
            </G>

            {/* 오른쪽 축의 마지막 값 태그 — 트레이딩뷰처럼 현재 값 위치 */}
            <Rect x={axisX + 1} y={lastAvgY - 8} width={PAD.r - 1} height={16} rx={3} fill={AVG_COLOR} />
            <SvgText x={axisX + 5} y={lastAvgY + 4} fontSize={10} fontWeight="700" fill="#fff">
              {n(last.avgAfter).toFixed(2)}
            </SvgText>
            <Rect x={axisX + 1} y={lastPriceY - 8} width={PAD.r - 1} height={16} rx={3} fill={priceColor} />
            <SvgText x={axisX + 5} y={lastPriceY + 4} fontSize={10} fontWeight="700" fill="#fff">
              {n(last.price).toFixed(2)}
            </SvgText>

            {cross != null && (
              <G>
                <Rect x={axisX + 1} y={crossY - 8} width={PAD.r - 1} height={16} rx={3} fill={tagBg} />
                <SvgText x={axisX + 5} y={crossY + 4} fontSize={10} fontWeight="700" fill="#fff">
                  {crossVal.toFixed(2)}
                </SvgText>
                <Rect x={dateTagX} y={H - PAD.b + 2} width={dateTagW} height={17} rx={3} fill={tagBg} />
                <SvgText x={dateTagX + dateTagW / 2} y={H - PAD.b + 14} textAnchor="middle" fontSize={10} fontWeight="700" fill="#fff">
                  {crossDate}
                </SvgText>
              </G>
            )}
          </Svg>

          {!vp.atLatest && (
            <Pressable
              onPress={vp.toLatest}
              hitSlop={8}
              style={{ position: 'absolute', right: PAD.r + 6, bottom: PAD.b + 8, backgroundColor: tagBg, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, opacity: 0.92 }}
            >
              <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700' }}>최근 ›</Text>
            </Pressable>
          )}
        </View>
      </GestureDetector>

      <Text style={{ color: theme.textMuted, fontSize: 11, marginTop: 6, opacity: 0.85 }}>
        {`좌우로 밀어 이동 · 두 손가락으로 확대 · 길게 눌러 값 보기${onPick ? ' · 점을 누르면 체결 상세' : ''} · 두 번 탭하면 전체/최근 ${INITIAL_SPAN}개`}
      </Text>
    </View>
  );
}
