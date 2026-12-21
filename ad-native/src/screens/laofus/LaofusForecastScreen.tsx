import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import Loader from '../../components/ui/Loader';
import QueryError from '../../components/common/QueryError';
import { laofusRestApi } from '../../api/laofus';
import { round2, type ImuState } from '../../lib/laofus-core';
import { closeZones, daysToExhaust, forecastSource, inZone, priceInZone, simulateClose, type ForecastOrder, type ForecastZone } from '../../lib/laofus-forecast';
import { freshnessTag, signedPct, usd } from '../../lib/live-format';
import { useLiveInterval, useNowTick } from '../../lib/use-live-interval';
import { useTheme } from '../../lib/theme';

type Theme = ReturnType<typeof useTheme>;

const WARN = '#F5A623';
/** 전액 매수 며칠 안에 소진되면 경고를 보여줄지 */
const EXHAUST_WARN_DAYS = 3;

function hm(iso: string): string {
  return new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function Chip({ label, active, onPress, theme }: { label: string; active: boolean; onPress: () => void; theme: Theme }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, { backgroundColor: active ? theme.brand : theme.bg }]}>
      <Text style={{ color: active ? '#fff' : theme.text, fontSize: 12.5, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
}

function ChangeRow({ label, before, after, theme, color }: { label: string; before: string; after: string; theme: Theme; color?: string }) {
  return (
    <View style={styles.row}>
      <Text style={{ color: theme.textMuted, fontSize: 13, flex: 1 }}>{label}</Text>
      <Text style={[styles.num, { color: color ?? theme.text, fontSize: 13.5, fontWeight: '700' }]}>
        {before} → {after}
      </Text>
    </View>
  );
}

/** 같은 종류·가격·수량 주문은 한 줄로 묶는다 (매수는 비싼 것부터, 매도는 싼 것부터) */
function groupFills(fills: { order: ForecastOrder; filled: boolean }[]): { order: ForecastOrder; filled: boolean; count: number }[] {
  const out: { order: ForecastOrder; filled: boolean; count: number }[] = [];
  for (const f of fills) {
    const same = out.find((g) => g.order.side === f.order.side && g.order.kind === f.order.kind && g.order.price === f.order.price && g.order.quantity === f.order.quantity);
    if (same) same.count++;
    else out.push({ ...f, count: 1 });
  }
  return out.sort((a, b) => {
    if (a.order.side !== b.order.side) return a.order.side === 'BUY' ? -1 : 1;
    const d = (a.order.price ?? 0) - (b.order.price ?? 0);
    return a.order.side === 'BUY' ? -d : d;
  });
}

function condition(o: ForecastOrder): string {
  if (o.price === null) return '';
  if (o.kind === '전량매도') return `장중 ${usd(o.price)} 닿으면`;
  return `${usd(o.price)} ${o.side === 'BUY' ? '이하면' : '이상이면'}`;
}

function zoneRange(z: ForecastZone): string {
  if (z.hi === null) return `${usd(z.lo)} 이상`;
  if (z.lo <= 0.01) return `${usd(z.hi)} 이하`;
  return `${usd(z.lo)} ~ ${usd(z.hi)}`;
}

function zoneResult(z: ForecastZone): string {
  if (z.cycleDone) return '전량매도 · 사이클 종료';
  const parts = [z.buyQty > 0 ? `매수 ${z.buyQty}주` : null, z.sellQty > 0 ? `매도 ${z.sellQty}주` : null].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : '체결 없음';
}

/** 오늘 예상 체결 — 종가를 가정하면 걸린 주문 중 무엇이 체결되고 T·평단·잔금이 어떻게 되는지 */
export default function LaofusForecastScreen() {
  const theme = useTheme();
  const interval = useLiveInterval(5_000);
  const nowMs = useNowTick(interval !== false);
  const statusQ = useQuery({ queryKey: ['laofus-status'], queryFn: laofusRestApi.status, refetchInterval: 30_000 });
  const liveQ = useQuery({ queryKey: ['laofus-live'], queryFn: laofusRestApi.live, refetchInterval: interval });
  const [refreshing, setRefreshing] = useState(false);

  // null = 현재가를 그대로 따라감
  const [picked, setPicked] = useState<{ price: number; chip: '-5' | '+5' | null } | null>(null);
  // null = 직접 입력칸 닫힘
  const [draft, setDraft] = useState<string | null>(null);

  const status = statusQ.data;
  const soxl = liveQ.data?.symbols.find((x) => x.symbol === 'SOXL');
  const current = soxl?.price ?? null;
  const partial = liveQ.data?.partial ?? false;

  const s: ImuState | null = useMemo(() => {
    const st = status?.state;
    if (!st) return null;
    return { cycle: st.cycleNo, T: Number(st.t), quantity: Number(st.quantity), avgPrice: Number(st.avgPrice), cash: Number(st.cash), principal: Number(st.principal) };
  }, [status]);

  const source = useMemo(() => (status && s ? forecastSource(status, soxl, s, partial) : null), [status, soxl, s, partial]);
  const orders = source && source.status !== 'none' ? source.orders : null;
  const zones = useMemo(() => (s && orders ? closeZones(s, orders) : []), [s, orders]);

  async function onRefresh() {
    setRefreshing(true);
    try {
      await Promise.all([statusQ.refetch(), liveQ.refetch()]);
    } finally {
      setRefreshing(false);
    }
  }

  if (statusQ.isLoading || liveQ.isLoading) {
    return (
      <View style={[styles.center, { backgroundColor: theme.bg }]}>
        <Loader size="large" />
      </View>
    );
  }
  if ((statusQ.isError && !statusQ.data) || (liveQ.isError && !liveQ.data)) return <QueryError onRetry={() => { void onRefresh(); }} />;

  const close = picked?.price ?? (current !== null ? round2(current) : null);
  const result = s && orders && close !== null ? simulateClose(s, orders, close) : null;
  const card = [styles.card, { backgroundColor: theme.card, borderColor: theme.border }];

  function pick(price: number, chip: '-5' | '+5' | null = null) {
    setDraft(null);
    setPicked({ price: Math.max(0.01, round2(price)), chip });
  }
  function step(dir: 1 | -1) {
    if (close === null) return;
    pick(close + dir * (close < 20 ? 0.1 : close < 100 ? 0.5 : 1));
  }
  function onDraft(text: string) {
    setDraft(text);
    const v = Number(text.replace(/,/g, ''));
    if (text.trim() !== '' && Number.isFinite(v) && v > 0) setPicked({ price: Math.max(0.01, round2(v)), chip: null });
  }

  const profitPct = (avg: number) => (close !== null && avg > 0 ? signedPct((close / avg - 1) * 100) : '—');
  const reverse = status?.state?.mode === 'reverse';
  const daysLeft = result && !result.cycleDone && !reverse ? daysToExhaust(result.after.T) : null;

  return (
    <ScrollView
      style={[styles.root, { backgroundColor: theme.bg }]}
      contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.brand} colors={[theme.brand]} />}
    >
      {!s || !source || source.status === 'none' || close === null || !result ? (
        <View style={card}>
          <Text style={[styles.title, { color: theme.text }]}>지금은 예상할 주문이 없어요</Text>
          <Text style={{ color: theme.textMuted, fontSize: 13, marginTop: 4, lineHeight: 19 }}>
            {source?.status === 'none' ? source.reason : '현재가를 불러오지 못했어요'}
          </Text>
        </View>
      ) : (
        <>
          <View style={card}>
            <Text style={{ color: theme.textMuted, fontSize: 12.5 }}>이 가격으로 마감하면</Text>
            <View style={styles.priceRow}>
              <Pressable onPress={() => step(-1)} hitSlop={8} accessibilityLabel="가격 내리기" style={[styles.stepBtn, { backgroundColor: theme.bg }]}>
                <Text style={{ color: theme.text, fontSize: 20, fontWeight: '700' }}>−</Text>
              </Pressable>
              {draft !== null ? (
                <TextInput
                  autoFocus
                  value={draft}
                  onChangeText={onDraft}
                  onBlur={() => setDraft(null)}
                  keyboardType="decimal-pad"
                  placeholder={close.toFixed(2)}
                  placeholderTextColor={theme.textMuted}
                  style={[styles.price, styles.priceInput, { color: theme.text, borderColor: theme.brand }]}
                />
              ) : (
                <Text style={[styles.price, { color: theme.text }]}>{usd(close)}</Text>
              )}
              <Pressable onPress={() => step(1)} hitSlop={8} accessibilityLabel="가격 올리기" style={[styles.stepBtn, { backgroundColor: theme.bg }]}>
                <Text style={{ color: theme.text, fontSize: 20, fontWeight: '700' }}>+</Text>
              </Pressable>
            </View>
            {current !== null && (
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                현재가 {usd(current)} · {freshnessTag(liveQ.data?.session ?? null, liveQ.dataUpdatedAt, nowMs, !!soxl?.stale)}
                {picked ? ` · 현재가 대비 ${signedPct((close / current - 1) * 100)}` : ''}
              </Text>
            )}
            <View style={styles.chips}>
              <Chip label="현재가" active={picked === null && draft === null} onPress={() => { setDraft(null); setPicked(null); }} theme={theme} />
              {current !== null && <Chip label="−5%" active={picked?.chip === '-5'} onPress={() => pick(current * 0.95, '-5')} theme={theme} />}
              {current !== null && <Chip label="+5%" active={picked?.chip === '+5'} onPress={() => pick(current * 1.05, '+5')} theme={theme} />}
              <Chip label="직접 입력" active={draft !== null} onPress={() => setDraft('')} theme={theme} />
            </View>
          </View>

          <View style={[styles.summary, { backgroundColor: theme.brandSoft }]}>
            <Text style={{ color: theme.brand, fontSize: 16, fontWeight: '800' }}>
              {result.buyQty === 0 && result.sellQty === 0
                ? '체결 없음'
                : [
                    result.buyQty > 0 ? `매수 ${result.buyQty}주 · 약 ${usd(result.buyAmount)}` : null,
                    result.sellQty > 0 ? `매도 ${result.sellQty}주 · 약 ${usd(result.sellAmount)}` : null,
                  ]
                    .filter(Boolean)
                    .join('\n')}
            </Text>
            <Text style={{ color: theme.text, fontSize: 12.5, marginTop: 4 }}>LOC는 주문가가 아니라 종가로 체결돼요</Text>
          </View>

          <View style={card}>
            <Text style={[styles.title, { color: theme.text }]}>
              {source.status === 'placed' ? `걸려 있는 주문 ${source.orders.length}건` : `걸릴 주문 ${source.orders.length}건`}
            </Text>
            {source.status === 'planned' && (
              <Text style={{ color: theme.textMuted, fontSize: 11.5, marginTop: 2 }}>
                아직 접수 전이에요{source.runAt ? ` · ${hm(source.runAt)} 실행 예정` : ''} · 매수 주문가는 접수 때 현재가에 따라 달라질 수 있어요
              </Text>
            )}
            {source.status === 'placed' && source.closedCount > 0 && (
              <Text style={{ color: WARN, fontSize: 11.5, marginTop: 2 }}>{source.closedCount}건은 이미 체결됐거나 종료돼 이 계산에서 빠졌어요</Text>
            )}
            {groupFills(result.fills).map((g) => (
              <View key={g.order.id} style={styles.row}>
                <Text style={{ color: g.filled ? (g.order.side === 'BUY' ? theme.brand : theme.danger) : theme.textMuted, fontSize: 12, fontWeight: '700', width: 72 }}>
                  {g.order.kind}
                </Text>
                <Text style={[styles.num, { color: g.filled ? theme.text : theme.textMuted, fontSize: 13.5, fontWeight: g.filled ? '700' : '400', flex: 1 }]}>
                  {g.order.quantity}주 @ {g.order.price === null ? '시장가' : usd(g.order.price)}
                  {g.count > 1 ? ` × ${g.count}` : ''}
                </Text>
                <Text style={[styles.num, { color: g.filled ? theme.brand : theme.textMuted, fontSize: 12, fontWeight: g.filled ? '700' : '400' }]}>
                  {g.filled ? '✓ 체결' : condition(g.order)}
                </Text>
              </View>
            ))}
          </View>

          <View style={card}>
            <Text style={[styles.title, { color: theme.text }]}>마감 뒤 예상 상태</Text>
            <ChangeRow label="T" before={String(s.T)} after={String(result.after.T)} theme={theme} />
            <ChangeRow label="보유" before={`${s.quantity}주`} after={`${result.after.quantity}주`} theme={theme} />
            <ChangeRow label="평단" before={usd(s.avgPrice)} after={result.cycleDone ? '—' : usd(result.after.avgPrice)} theme={theme} />
            <ChangeRow label="잔금" before={usd(s.cash)} after={usd(result.after.cash)} theme={theme} />
            <ChangeRow label="손익률" before={profitPct(s.avgPrice)} after={result.cycleDone ? '—' : profitPct(result.after.avgPrice)} theme={theme} />
            {result.cycleDone && <Text style={{ color: theme.brand, fontSize: 12.5, fontWeight: '700', marginTop: 6 }}>모두 팔려 사이클이 끝나요</Text>}
            {daysLeft !== null && daysLeft <= EXHAUST_WARN_DAYS && (
              <View style={[styles.warn, { backgroundColor: WARN + '22' }]}>
                <Text style={{ color: theme.text, fontSize: 12.5, lineHeight: 18 }}>
                  {daysLeft === 0
                    ? 'T가 19를 넘어 다음 실행 때 리버스모드 확인을 요청해요'
                    : `전액 매수가 ${daysLeft}일 더 체결되면 T가 19를 넘어 리버스모드 확인을 요청해요`}
                </Text>
              </View>
            )}
          </View>

          <View style={card}>
            <Text style={[styles.title, { color: theme.text }]}>종가가 어디서 끝나면</Text>
            <View style={styles.zoneRow}>
              <Text style={[styles.zoneHead, { color: theme.textMuted, width: 124 }]}>종가</Text>
              <Text style={[styles.zoneHead, { color: theme.textMuted, flex: 1 }]}>체결</Text>
              <Text style={[styles.zoneHead, { color: theme.textMuted }]}>마감 뒤 T</Text>
            </View>
            {zones.map((z) => {
              const on = inZone(z, close);
              const here = current !== null && inZone(z, round2(current));
              const color = z.sellQty > 0 ? theme.danger : z.buyQty > 0 ? theme.brand : theme.textMuted;
              return (
                <Pressable
                  key={z.lo}
                  onPress={() => (here ? (setDraft(null), setPicked(null)) : pick(priceInZone(z, current ?? close)))}
                  style={[styles.zoneRow, on && { backgroundColor: theme.brandSoft }]}
                >
                  <Text style={[styles.num, { color: theme.text, fontSize: 12, fontWeight: on ? '700' : '400', width: 124 }]}>{zoneRange(z)}</Text>
                  <Text style={{ color, fontSize: 12.5, fontWeight: '700', flex: 1 }}>
                    {zoneResult(z)}
                    {here ? ' ← 지금' : ''}
                  </Text>
                  <Text style={[styles.num, { color: theme.text, fontSize: 12.5, fontWeight: on ? '700' : '400' }]}>{z.T}</Text>
                </Pressable>
              );
            })}
            <Text style={{ color: theme.textMuted, fontSize: 11.5, marginTop: 6 }}>행을 누르면 위 가격이 그 구간으로 바뀌어요</Text>
          </View>

          <Text style={{ color: theme.textMuted, fontSize: 11.5, lineHeight: 17 }}>
            수수료는 빼고 계산한 값이에요. 실제 체결은 정규장 마감 약 5분 뒤 회수하면서 확정돼요.
          </Text>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 12 },
  title: { fontSize: 14, fontWeight: '700' },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 8 },
  stepBtn: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  price: { fontSize: 28, fontWeight: '800', minWidth: 116, textAlign: 'center', fontVariant: ['tabular-nums'] },
  priceInput: { borderBottomWidth: 2, paddingVertical: 0 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  chip: { borderRadius: 14, paddingHorizontal: 12, paddingVertical: 7 },
  summary: { borderRadius: 14, padding: 14, marginBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 7 },
  num: { fontVariant: ['tabular-nums'] },
  warn: { borderRadius: 10, padding: 10, marginTop: 6 },
  zoneRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 8 },
  zoneHead: { fontSize: 11, fontWeight: '700' },
});
