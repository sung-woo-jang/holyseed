import { useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';
import Button from '../../components/ui/Button';
import TextButton from '../../components/ui/TextButton';
import Segmented from '../../components/common/Segmented';
import SheetModal from '../../components/sheets/SheetModal';
import { laofusRestApi } from '../../api/laofus';
import { avgRow, buildAvgTable, validInputs, type AvgRow, type AvgTableInputs } from '../../lib/laofus-avg-table';
import { KeyboardScrollProvider, useKeyboardScroll, useKeyboardScrollRegistration } from '../../lib/keyboard-scroll';
import { useTheme } from '../../lib/theme';
import { pct, usd } from '../../lib/vr-format';

const MAX_OPTIONS = ['40주', '100주', '200주'];
const STEP_OPTIONS = ['1주', '5주', '10주'];
const SUMMARY_ADD = 20;

function num(s: string): number {
  const v = Number(s.replace(/,/g, ''));
  return Number.isFinite(v) ? v : 0;
}
function trim(v: number, d: number): string {
  return String(Number(v.toFixed(d)));
}

type Theme = ReturnType<typeof useTheme>;

/** 소수점 입력이 필요해서(가격) TextField(number-pad) 대신 decimal-pad 입력칸 — 생김새는 TextField box와 동일 */
function NumField({ label, value, onChangeText, suffix, theme }: { label: string; value: string; onChangeText: (t: string) => void; suffix: string; theme: Theme }) {
  const ref = useRef<TextInput>(null);
  const scrollToInput = useKeyboardScroll();
  return (
    <View style={{ flex: 1 }}>
      <Text style={{ color: theme.textMuted, fontSize: 12, marginBottom: 6 }}>{label}</Text>
      <View style={[styles.field, { backgroundColor: theme.bg }]}>
        <TextInput
          ref={ref}
          style={[styles.input, { color: theme.text }]}
          value={value}
          onChangeText={onChangeText}
          keyboardType="decimal-pad"
          placeholderTextColor={theme.textMuted}
          onFocus={() => scrollToInput?.(ref.current)}
        />
        <Text style={{ color: theme.textMuted, fontSize: 13, marginLeft: 6 }}>{suffix}</Text>
      </View>
    </View>
  );
}

function SummaryRow({ label, now, after, theme, color }: { label: string; now: string; after: string; theme: Theme; color?: string }) {
  return (
    <View style={styles.sumRow}>
      <Text style={{ color: theme.textMuted, fontSize: 13, flex: 1 }}>{label}</Text>
      <Text style={{ color: theme.textMuted, fontSize: 13, width: 78, textAlign: 'right' }}>{now}</Text>
      <Text style={{ color: theme.textMuted, fontSize: 13, width: 18, textAlign: 'center' }}>→</Text>
      <Text style={{ color: color ?? theme.text, fontSize: 14, fontWeight: '800', width: 84, textAlign: 'right' }}>{after}</Text>
    </View>
  );
}

function DetailRow({ label, value, theme, color }: { label: string; value: string; theme: Theme; color?: string }) {
  return (
    <View style={[styles.detailRow, { borderColor: theme.border }]}>
      <Text style={{ color: theme.textMuted, fontSize: 13.5 }}>{label}</Text>
      <Text style={{ color: color ?? theme.text, fontSize: 14, fontWeight: '700' }}>{value}</Text>
    </View>
  );
}

/** 추가매수 주수별 평단 곡선 + 현재가 점선 */
function AvgChart({ inputs, maxAdd, width, theme }: { inputs: AvgTableInputs; maxAdd: number; width: number; theme: Theme }) {
  const W = Math.max(260, width);
  const H = 180;
  const PAD = { l: 44, r: 52, t: 14, b: 24 };
  const pts = useMemo(() => {
    const out: { add: number; avg: number }[] = [];
    for (let a = 0; a <= maxAdd; a++) out.push({ add: a, avg: avgRow(inputs, a).avg });
    return out;
  }, [inputs, maxAdd]);
  const lo = Math.min(inputs.price, ...pts.map((p) => p.avg));
  const hi = Math.max(inputs.price, ...pts.map((p) => p.avg));
  const pad = (hi - lo) * 0.08 || 1;
  const yMin = lo - pad;
  const yMax = hi + pad;
  const xs = (a: number) => PAD.l + (a / (maxAdd || 1)) * (W - PAD.l - PAD.r);
  const ys = (v: number) => PAD.t + (1 - (v - yMin) / (yMax - yMin || 1)) * (H - PAD.t - PAD.b);
  const path = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xs(p.add).toFixed(1)},${ys(p.avg).toFixed(1)}`).join(' ');
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  const priceY = ys(inputs.price);
  return (
    <Svg width={W} height={H}>
      <Line x1={PAD.l} x2={W - PAD.r} y1={priceY} y2={priceY} stroke={theme.danger} strokeWidth={1.5} strokeDasharray="5 4" />
      <SvgText x={W - PAD.r + 4} y={priceY + 4} fontSize={10.5} fontWeight="700" fill={theme.danger}>
        {usd(inputs.price)}
      </SvgText>
      <Path d={path} stroke={theme.brand} strokeWidth={2.5} fill="none" strokeLinejoin="round" />
      <Circle cx={xs(first.add)} cy={ys(first.avg)} r={4} fill={theme.brand} />
      <Circle cx={xs(last.add)} cy={ys(last.avg)} r={4} fill={theme.brand} />
      <SvgText x={xs(first.add)} y={ys(first.avg) - 8} fontSize={10.5} fontWeight="700" fill={theme.text} textAnchor="start">
        {usd(first.avg)}
      </SvgText>
      <SvgText x={xs(last.add)} y={ys(last.avg) - 8} fontSize={10.5} fontWeight="700" fill={theme.text} textAnchor="end">
        {usd(last.avg)}
      </SvgText>
      <SvgText x={PAD.l} y={H - 6} fontSize={10.5} fill={theme.textMuted} textAnchor="start">
        0주
      </SvgText>
      <SvgText x={W - PAD.r} y={H - 6} fontSize={10.5} fill={theme.textMuted} textAnchor="end">
        +{maxAdd}주
      </SvgText>
    </Svg>
  );
}

export default function LaofusAvgTableScreen() {
  const theme = useTheme();
  const { scrollRef, scrollToInput, onScroll, keyboardHeight } = useKeyboardScrollRegistration();

  const statusQ = useQuery({ queryKey: ['laofus-status'], queryFn: laofusRestApi.status, refetchInterval: 30_000 });
  const liveQ = useQuery({ queryKey: ['laofus-live'], queryFn: laofusRestApi.live, refetchInterval: 30_000 });
  const st = statusQ.data?.state;
  const soxl = liveQ.data?.symbols.find((x) => x.symbol === 'SOXL');
  const defQty = st ? trim(Number(st.quantity), 6) : '';
  const defAvg = st ? trim(Number(st.avgPrice), 4) : '';
  const defPrice = soxl && soxl.price !== null ? trim(soxl.price, 2) : '';

  // null = 기본값(라오어 상태/현재가)을 그대로 따라감
  const [qtyO, setQtyO] = useState<string | null>(null);
  const [avgO, setAvgO] = useState<string | null>(null);
  const [priceO, setPriceO] = useState<string | null>(null);
  const [addO, setAddO] = useState<string | null>(null);
  const qtyS = qtyO ?? defQty;
  const avgS = avgO ?? defAvg;
  const priceS = priceO ?? defPrice;
  const addS = addO ?? priceS;
  const edited = qtyO !== null || avgO !== null || priceO !== null || addO !== null;

  const [maxLabel, setMaxLabel] = useState('40주');
  const [stepLabel, setStepLabel] = useState('1주');
  const maxAdd = Number(maxLabel.replace('주', ''));
  const step = Number(stepLabel.replace('주', ''));

  const [chartWidth, setChartWidth] = useState(300);
  const [detail, setDetail] = useState<AvgRow | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftMax, setDraftMax] = useState(maxLabel);
  const [draftStep, setDraftStep] = useState(stepLabel);

  const inputs: AvgTableInputs = { qty: num(qtyS), avg: num(avgS), price: num(priceS), addPrice: num(addS) };
  const ok = validInputs(inputs);
  const rows = useMemo(() => buildAvgTable(inputs, maxAdd, step), [inputs.qty, inputs.avg, inputs.price, inputs.addPrice, maxAdd, step]); // eslint-disable-line react-hooks/exhaustive-deps
  const sum = ok ? avgRow(inputs, SUMMARY_ADD) : null;
  const now = ok ? avgRow(inputs, 0) : null;
  const plSame = ok && inputs.addPrice === inputs.price;
  const rateColor = (v: number) => (v >= 0 ? theme.brand : theme.danger);

  function reset() {
    setQtyO(null);
    setAvgO(null);
    setPriceO(null);
    setAddO(null);
  }
  function applySettings() {
    setMaxLabel(draftMax);
    setStepLabel(draftStep);
    setSettingsOpen(false);
  }

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView
        ref={scrollRef}
        style={[styles.root, { backgroundColor: theme.bg }]}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 + keyboardHeight }}
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
      >
        <KeyboardScrollProvider value={scrollToInput}>
          <View style={[styles.chip, { backgroundColor: theme.brandSoft }]}>
            <Text style={{ color: theme.brand, fontSize: 12.5, fontWeight: '800' }}>SOXL{ok ? ` · 보유 ${trim(inputs.qty, 6)}주` : ''}</Text>
          </View>

          <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <View style={styles.cardHead}>
              <Text style={[styles.cardTitle, { color: theme.text }]}>내 SOXL</Text>
              {edited && (
                <TextButton onPress={reset}>기본값으로 되돌리기</TextButton>
              )}
            </View>
            <View style={styles.inputRow}>
              <NumField label="보유 수량" value={qtyS} onChangeText={setQtyO} suffix="주" theme={theme} />
              <NumField label="현재 평단" value={avgS} onChangeText={setAvgO} suffix="$" theme={theme} />
            </View>
            <View style={[styles.inputRow, { marginTop: 10 }]}>
              <NumField label="현재가" value={priceS} onChangeText={setPriceO} suffix="$" theme={theme} />
              <NumField label="추가매수 가격" value={addS} onChangeText={setAddO} suffix="$" theme={theme} />
            </View>
            <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 10 }}>손익은 현재가 기준이에요. 추가매수 가격을 바꿔 보면 다른 가격에 샀을 때도 볼 수 있어요.</Text>
          </View>

          {!ok && (
            <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Text style={{ color: theme.textMuted, fontSize: 13 }}>보유 수량, 평단, 현재가, 추가매수 가격을 모두 입력하면 평단표가 나와요.</Text>
            </View>
          )}

          {ok && sum && now && (
            <>
              <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <Text style={[styles.cardTitle, { color: theme.text, marginBottom: 6 }]}>지금 → {SUMMARY_ADD}주 더 샀을 때</Text>
                <SummaryRow label="평단" now={usd(now.avg)} after={usd(sum.avg)} theme={theme} />
                <SummaryRow label="손익률" now={pct(now.rate)} after={pct(sum.rate)} theme={theme} color={rateColor(sum.rate)} />
                <SummaryRow label="본전까지 필요한 상승률" now={pct(now.needUp)} after={pct(sum.needUp)} theme={theme} />
                <SummaryRow label="총 수량" now={`${trim(now.qty, 6)}주`} after={`${trim(sum.qty, 6)}주`} theme={theme} />
                <View style={[styles.detailRow, { borderColor: theme.border, marginTop: 4 }]}>
                  <Text style={{ color: theme.textMuted, fontSize: 13 }}>추가 투입금</Text>
                  <Text style={{ color: theme.text, fontSize: 14, fontWeight: '800' }}>{usd(sum.invest)}</Text>
                </View>
                <View style={[styles.detailRow, { borderColor: theme.border }]}>
                  <Text style={{ color: theme.textMuted, fontSize: 13 }}>평가손익</Text>
                  <Text style={{ color: rateColor(sum.pl), fontSize: 14, fontWeight: '800' }}>
                    {usd(sum.pl)}
                    {plSame ? ' (변화 없음)' : ''}
                  </Text>
                </View>
                {plSame && <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 8 }}>현재가로 사면 평가손익($)은 그대로이고, 평단과 손익률만 달라져요.</Text>}
              </View>

              <View
                style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}
                onLayout={(e) => setChartWidth(e.nativeEvent.layout.width - 28)}
              >
                <Text style={[styles.cardTitle, { color: theme.text, marginBottom: 6 }]}>추가매수 주수별 평단</Text>
                <AvgChart inputs={inputs} maxAdd={maxAdd} width={chartWidth} theme={theme} />
              </View>

              <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <View style={styles.cardHead}>
                  <Text style={[styles.cardTitle, { color: theme.text }]}>주수별 표</Text>
                  <Pressable
                    onPress={() => {
                      setDraftMax(maxLabel);
                      setDraftStep(stepLabel);
                      setSettingsOpen(true);
                    }}
                    style={[styles.settingsChip, { backgroundColor: theme.bg }]}
                  >
                    <Text style={{ color: theme.textMuted, fontSize: 12, fontWeight: '700' }}>
                      {step}주 간격 · 최대 {maxAdd}주
                    </Text>
                  </Pressable>
                </View>
                <View style={[styles.tableRow, { borderColor: theme.border }]}>
                  {['추가 주수', '새 평단', '손익률', '본전 상승률'].map((h, i) => (
                    <Text key={h} style={[styles.th, { color: theme.textMuted, flex: i === 0 ? 0.9 : 1, textAlign: i === 0 ? 'left' : 'right' }]}>
                      {h}
                    </Text>
                  ))}
                </View>
                {rows.map((r) => {
                  const isNow = r.add === 0;
                  return (
                    <Pressable
                      key={r.add}
                      disabled={isNow}
                      onPress={() => setDetail(r)}
                      style={[styles.tableRow, { borderColor: theme.border }, isNow && { backgroundColor: theme.brandSoft }]}
                    >
                      <Text style={[styles.td, { color: theme.text, flex: 0.9, textAlign: 'left', fontWeight: '700' }]}>{isNow ? '현재 (0주)' : `+${r.add}주`}</Text>
                      <Text style={[styles.td, { color: theme.text, flex: 1 }]}>{usd(r.avg)}</Text>
                      <Text style={[styles.td, { color: rateColor(r.rate), flex: 1 }]}>{pct(r.rate)}</Text>
                      <Text style={[styles.td, { color: theme.text, flex: 1 }]}>{pct(r.needUp)}</Text>
                    </Pressable>
                  );
                })}
                <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 10 }}>행을 누르면 자세히 볼 수 있어요</Text>
              </View>
            </>
          )}
        </KeyboardScrollProvider>
      </ScrollView>

      <SheetModal
        visible={detail !== null}
        onClose={() => setDetail(null)}
        header={detail ? `+${detail.add}주 추가매수` : undefined}
        cta={
          <Button display="full" size="big" onPress={() => setDetail(null)}>
            닫기
          </Button>
        }
      >
        {detail && (
          <View>
            <DetailRow label="추가 투입금" value={usd(detail.invest)} theme={theme} />
            <DetailRow label="총 수량" value={`${trim(detail.qty, 6)}주`} theme={theme} />
            <DetailRow label="새 평단" value={usd(detail.avg)} theme={theme} />
            <DetailRow label="이번 주수로 평단 변화" value={`${usd(detail.dAvg)}`} theme={theme} />
            <DetailRow label="평단 총 하락률" value={pct(detail.avgDropPct)} theme={theme} />
            <DetailRow label="평가손익" value={usd(detail.pl)} theme={theme} color={rateColor(detail.pl)} />
            <DetailRow label="손익률" value={pct(detail.rate)} theme={theme} color={rateColor(detail.rate)} />
            <DetailRow label="본전까지 필요한 상승률" value={pct(detail.needUp)} theme={theme} />
            <DetailRow label={`평단+20% 목표가 (현재가 대비 ${pct(detail.needTo20)})`} value={usd(detail.target20)} theme={theme} />
          </View>
        )}
      </SheetModal>

      <SheetModal
        visible={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        header="표시 설정"
        cta={
          <Button display="full" size="big" onPress={applySettings}>
            적용
          </Button>
        }
      >
        <View style={{ gap: 14 }}>
          <View>
            <Text style={{ color: theme.textMuted, fontSize: 12.5, marginBottom: 6 }}>최대 주수</Text>
            <Segmented options={MAX_OPTIONS} value={draftMax} onChange={setDraftMax} />
          </View>
          <View>
            <Text style={{ color: theme.textMuted, fontSize: 12.5, marginBottom: 6 }}>간격</Text>
            <Segmented options={STEP_OPTIONS} value={draftStep} onChange={setDraftStep} />
          </View>
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>간격이 최대 주수보다 크면 표에 현재 줄만 나와요.</Text>
        </View>
      </SheetModal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  chip: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5, marginBottom: 12 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 12 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  cardTitle: { fontSize: 14, fontWeight: '700' },
  inputRow: { flexDirection: 'row', gap: 10 },
  field: { flexDirection: 'row', alignItems: 'center', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  input: { flex: 1, fontSize: 15, paddingVertical: 4 },
  sumRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6 },
  detailRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, borderTopWidth: 1 },
  settingsChip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  tableRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9, paddingHorizontal: 4, borderTopWidth: 1 },
  th: { fontSize: 11.5, fontWeight: '700' },
  td: { fontSize: 12.5, fontWeight: '600', textAlign: 'right', fontVariant: ['tabular-nums'] },
});
