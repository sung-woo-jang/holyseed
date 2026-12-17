import { useState } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import SheetModal from '../../components/sheets/SheetModal';
import { useTheme } from '../../lib/theme';
import { computeLake } from '../../lib/vr-lake-layout';
import { TILE_GUIDE, resolveTxt, type GuideCtx, type LakeFocus } from '../../lib/vr-tile-guide';

const WATER = '#3182F6';
const POOL_COLOR = '#14B8A6';

/** `**굵게**` 표기를 굵은 글씨로 */
function Rich({ text, color, boldColor, size = 13.5 }: { text: string; color: string; boldColor?: string; size?: number }) {
  const parts = text.split('**');
  return (
    <Text style={{ color, fontSize: size, lineHeight: size * 1.6 }}>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <Text key={i} style={{ fontWeight: '800', color: boldColor ?? color }}>
            {p}
          </Text>
        ) : (
          p
        ),
      )}
    </Text>
  );
}

function Lake({ focus, width, ctx }: { focus: LakeFocus; width: number; ctx: GuideCtx }) {
  const theme = useTheme();
  const op = (k: LakeFocus) => (focus === 'all' || focus === k ? 1 : 0.28);
  const waterOp = focus === 'all' || focus === 'water' ? 1 : 0.55;
  const h = (width * 120) / 320;
  // 내 값으로 그린 좌표. 가격 조회 전이면 null → 예전 고정 그림
  const lay = computeLake(ctx);
  const lineColor = (k: 'max' | 'v' | 'min') => (k === 'v' ? WATER : theme.danger);
  const lineName = { max: '최대 밴드 · 매도', v: 'V (목표)', min: '최소 밴드 · 매수' } as const;
  const staticLines = [
    { key: 'max' as const, y: 22, labelY: 17, label: lineName.max, crossed: false },
    { key: 'v' as const, y: 42, labelY: 37, label: lineName.v, crossed: false },
    { key: 'min' as const, y: 64, labelY: 76, label: lineName.min, crossed: false },
  ];
  const lines = lay ? lay.lines : staticLines;
  const waterY = lay ? lay.waterY : 36;
  const pond = lay?.pond ?? null;
  const poolY = pond ? pond.poolY : 62;

  return (
    <Svg width={width} height={h} viewBox="0 0 320 120">
      <G opacity={0.55}>
        <Path d="M16 14 V104 H156 V14" stroke={theme.text} strokeWidth={2} fill="none" />
        <Path d="M200 46 V104 H304 V46" stroke={theme.text} strokeWidth={2} fill="none" />
        <Path d="M156 84 H200" stroke={theme.text} strokeWidth={3} fill="none" />
      </G>
      {lay ? (
        // 세로축을 잘라 그렸다는 표시(왼쪽 벽의 끊김)
        <Path d="M11 99 L21 95 M11 103 L21 99" stroke={theme.text} strokeWidth={1.5} opacity={0.55} />
      ) : null}
      <Rect x={18} y={waterY} width={136} height={Math.max(0, 102 - waterY)} fill={WATER} opacity={0.18 + 0.3 * waterOp} />
      <Rect x={202} y={poolY} width={100} height={Math.max(0, 102 - poolY)} fill={POOL_COLOR} opacity={0.18 + 0.3 * op('pool')} />
      {lines.map((l) => (
        <G key={l.key} opacity={op(l.key)}>
          <Line x1={18} x2={154} y1={l.y} y2={l.y} stroke={lineColor(l.key)} strokeWidth={2} strokeDasharray="5 4" />
          <SvgText
            x={lay ? 152 : 22}
            y={l.labelY}
            fontSize={l.crossed ? 9.5 : 9}
            fontWeight={l.crossed ? '800' : '700'}
            fill={lineColor(l.key)}
            textAnchor={lay ? 'end' : 'start'}
          >
            {l.label}
          </SvgText>
        </G>
      ))}
      <G opacity={op('water')}>
        <SvgText x={22} y={98} fontSize={9.5} fontWeight="700" fill={theme.text}>
          {lay ? lay.waterLabel : '평가금 = 물 높이'}
        </SvgText>
      </G>
      <G opacity={op('pool')}>
        {pond ? (
          <>
            <Line x1={202} x2={302} y1={pond.limitY} y2={pond.limitY} stroke={theme.text} strokeWidth={1.2} strokeDasharray="3 3" opacity={0.7} />
            <SvgText x={300} y={Math.min(pond.limitY + 9, 101)} fontSize={8} fontWeight="700" fill={theme.text} opacity={0.75} textAnchor="end">
              한도선
            </SvgText>
            <SvgText x={204} y={42} fontSize={8} fontWeight="700" fill={theme.text} opacity={0.7}>
              {pond.startLabel}
            </SvgText>
            <SvgText x={206} y={pond.poolLabelY} fontSize={10} fontWeight="700" fill={POOL_COLOR}>
              {pond.poolLabel}
            </SvgText>
          </>
        ) : (
          <SvgText x={214} y={86} fontSize={10} fontWeight="700" fill={POOL_COLOR}>
            Pool (현금)
          </SvgText>
        )}
      </G>
      <G opacity={op('valve')}>
        <Rect x={172} y={78} width={12} height={12} rx={6} fill="none" stroke={theme.text} strokeWidth={2} />
        <SvgText x={158} y={72} fontSize={9} fontWeight="700" fill={theme.text}>
          G 밸브
        </SvgText>
      </G>
      <SvgText x={52} y={116} fontSize={10} fontWeight="700" fill={theme.text} opacity={0.8}>
        저수지 (TQQQ)
      </SvgText>
      <SvgText x={226} y={116} fontSize={10} fontWeight="700" fill={theme.text} opacity={0.8}>
        연못
      </SvgText>
    </Svg>
  );
}

interface Props {
  /** 열린 타일 id — null이면 닫힘 */
  id: string | null;
  ctx: GuideCtx;
  /** 타일 id → 표시 이름·값 */
  tiles: Record<string, { label: string; value: string }>;
  onSelect: (id: string) => void;
  onClose: () => void;
}

export default function VrTileGuideSheet({ id, ctx, tiles, onSelect, onClose }: Props) {
  const theme = useTheme();
  const [lakeW, setLakeW] = useState(300);
  const guide = id ? TILE_GUIDE[id] : undefined;
  const tile = id ? tiles[id] : undefined;
  const mine = guide ? guide.mine(ctx) : null;
  const calc = guide?.calc ? guide.calc(ctx) : null;

  function onLakeLayout(e: LayoutChangeEvent) {
    setLakeW(Math.max(200, Math.floor(e.nativeEvent.layout.width)));
  }

  return (
    <SheetModal
      visible={!!(id && guide && tile)}
      onClose={onClose}
      scrollResetKey={id}
      header={tile?.label}
      headerRight={tile ? <Text style={{ color: theme.brand, fontSize: 14, fontWeight: '800' }}>{tile.value}</Text> : undefined}
    >
      {guide && tile ? (
        <View style={{ gap: 16 }}>
          <Text style={{ color: theme.text, fontSize: 15, fontWeight: '700', lineHeight: 22 }}>{guide.sum}</Text>

          {calc ? (
            <View style={[styles.calc, { borderColor: theme.border }]}>
              {calc.map((r, i) => {
                const last = i === calc.length - 1;
                return (
                  <View
                    key={r.label}
                    style={[
                      styles.calcRow,
                      !last && { borderBottomWidth: 1, borderBottomColor: i === calc.length - 2 ? theme.text : theme.border },
                    ]}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={{ color: theme.text, fontSize: last ? 14 : 13.5, fontWeight: last ? '800' : '700' }}>{r.label}</Text>
                      {r.sub ? <Text style={{ color: theme.textMuted, fontSize: 11.5 }}>{r.sub}</Text> : null}
                    </View>
                    <Text style={{ color: last ? theme.brand : theme.text, fontSize: last ? 16 : 14, fontWeight: last ? '800' : '700', fontVariant: ['tabular-nums'] }}>
                      {r.value}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : null}

          <View>
            <Text style={[styles.k, { color: theme.textMuted }]}>공식적인 뜻</Text>
            <Rich text={resolveTxt(guide.formal, ctx)} color={theme.text} />
            <View style={[styles.eq, { backgroundColor: theme.bg }]}>
              <Text style={{ color: theme.text, fontSize: 12.5, fontWeight: '700' }}>{guide.eq}</Text>
            </View>
          </View>

          <View>
            <Text style={[styles.k, { color: theme.textMuted }]}>저수지로 보면</Text>
            <View onLayout={onLakeLayout} style={[styles.lakeBox, { borderColor: theme.border, backgroundColor: theme.bg }]}>
              <Lake focus={guide.focus} width={lakeW - 22} ctx={ctx} />
            </View>
            <Rich text={guide.lake} color={theme.text} />
          </View>

          {mine ? (
            <View style={[styles.mine, { backgroundColor: theme.brandSoft }]}>
              <Text style={{ color: theme.brand, fontSize: 13, fontWeight: '800', marginBottom: 4 }}>내 값으로 읽으면</Text>
              <Rich text={mine} color={theme.text} boldColor={theme.brand} size={13} />
            </View>
          ) : null}

          {guide.warn ? (
            <View style={[styles.warn, { borderColor: theme.border }]}>
              <Text style={{ color: theme.danger, fontSize: 12.5, fontWeight: '800', marginBottom: 4 }}>헷갈리기 쉬워요</Text>
              <Rich text={guide.warn} color={theme.text} size={13} />
            </View>
          ) : null}

          <View>
            <Text style={[styles.k, { color: theme.textMuted }]}>함께 보면 좋은 타일</Text>
            <View style={styles.relRow}>
              {guide.rel
                .filter((r) => tiles[r])
                .map((r) => (
                  <Pressable key={r} onPress={() => onSelect(r)} style={[styles.relChip, { backgroundColor: theme.bg }]}>
                    <Text style={{ color: theme.text, fontSize: 12, fontWeight: '700' }}>{tiles[r]!.label}</Text>
                  </Pressable>
                ))}
            </View>
          </View>
        </View>
      ) : null}
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  k: { fontSize: 12.5, fontWeight: '700', marginBottom: 5 },
  eq: { marginTop: 8, borderRadius: 8, paddingHorizontal: 11, paddingVertical: 9 },
  lakeBox: { borderWidth: 1, borderRadius: 12, padding: 10, marginBottom: 8, alignItems: 'center' },
  calc: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 4 },
  calcRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  mine: { borderRadius: 12, padding: 12 },
  warn: { borderWidth: 1, borderRadius: 12, padding: 12 },
  relRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  relChip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
});
