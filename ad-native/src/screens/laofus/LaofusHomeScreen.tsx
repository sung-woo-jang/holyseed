import { useEffect, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Loader from '../../components/ui/Loader';
import { laofusRestApi, type EventDto } from '../../api/laofus';
import { computeIndicators, computeBuyLocLegs, computeSellLocLegs, SPLITS, type ImuState } from '../../lib/laofus-core';
import { forecastSource, simulateClose } from '../../lib/laofus-forecast';
import { useTheme } from '../../lib/theme';
import { useLiveInterval, useNowTick } from '../../lib/use-live-interval';
import { freshnessTag, signedPct } from '../../lib/live-format';
import { useKeyboardScrollRegistration, KeyboardScrollProvider } from '../../lib/keyboard-scroll';
import { getLaofusDismissedErrorId, setLaofusDismissedErrorId } from '../../lib/prefs';
import type { StrategyStackParamList } from '../../navigation/StrategyStack';
import QueryError from '../../components/common/QueryError';

type Props = NativeStackScreenProps<StrategyStackParamList, 'LaofusHome'>;

function n(v: string | number | null | undefined): number {
  return Number(v ?? 0);
}
function usd(v: number, d = 2): string {
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}
function kst(iso: string): string {
  return new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function Tile({ label, labelRight, value, sub, color, theme }: { label: string; labelRight?: string; value: string; sub?: string; color?: string; theme: ReturnType<typeof useTheme> }) {
  return (
    <View style={[styles.tile, { backgroundColor: theme.card, borderColor: theme.border }]}>
      {labelRight ? (
        <View style={styles.tileLabelRow}>
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>{label}</Text>
          <Text style={{ color: theme.brand, fontSize: 11, fontWeight: '700' }}>{labelRight}</Text>
        </View>
      ) : (
        <Text style={{ color: theme.textMuted, fontSize: 12 }}>{label}</Text>
      )}
      <Text style={{ color: color ?? theme.text, fontSize: 19, fontWeight: '800', marginTop: 2 }}>{value}</Text>
      {sub && <Text style={{ color: theme.textMuted, fontSize: 11.5, marginTop: 2 }}>{sub}</Text>}
    </View>
  );
}

/** 온주 LOC 스탠딩 주문은 engine_state만으로 계산되고 현재가와 무관 — 매수/매도 legs를 그대로 나열해서 보여준다 */
function LegsCard({ s, price, theme }: { s: ImuState; price: number | null; theme: ReturnType<typeof useTheme> }) {
  const distance = (legPrice: number) => (price ? signedPct(((legPrice - price) / price) * 100) : '');
  const buyLegs = computeBuyLocLegs(s, price ?? undefined);
  const sellLegs = computeSellLocLegs(s);
  if (buyLegs.length === 0 && sellLegs.length === 0) {
    return <Text style={{ color: theme.textMuted, fontSize: 13 }}>오늘 걸릴 주문 없음 (리버스모드 대상이거나 사이클 시작 대기)</Text>;
  }
  return (
    <View style={{ gap: 8 }}>
      {buyLegs.map((leg, i) => (
        <View key={`b${i}`} style={styles.legRow}>
          <Text style={{ color: theme.brand, fontSize: 12, fontWeight: '800', width: 54 }}>매수</Text>
          <Text style={{ color: theme.text, fontSize: 13, fontWeight: '600', flex: 1 }}>
            {leg.quantity}주 @ {usd(leg.price)}
          </Text>
          <Text style={{ color: theme.textMuted, fontSize: 11.5 }}>{leg.ladder ? '분할' : leg.halfStep ? '절반' : '전액'}</Text>
          <Text style={[styles.legDistance, { color: theme.text }]}>{distance(leg.price)}</Text>
        </View>
      ))}
      {sellLegs.map((leg, i) => (
        <View key={`s${i}`} style={styles.legRow}>
          <Text style={{ color: theme.danger, fontSize: 12, fontWeight: '800', width: 54 }}>{leg.kind}</Text>
          <Text style={{ color: theme.text, fontSize: 13, fontWeight: '600', flex: 1 }}>
            {leg.quantity}주 @ {usd(leg.price)}
          </Text>
          <Text style={[styles.legDistance, { color: theme.text }]}>{distance(leg.price)}</Text>
        </View>
      ))}
    </View>
  );
}

export default function LaofusHomeScreen({ navigation }: Props) {
  const theme = useTheme();
  const [refreshing, setRefreshing] = useState(false);
  const { scrollRef, scrollToInput, onScroll, keyboardHeight } = useKeyboardScrollRegistration();

  const interval = useLiveInterval(5_000);
  const nowMs = useNowTick(interval !== false);
  const statusQ = useQuery({ queryKey: ['laofus-status'], queryFn: laofusRestApi.status, refetchInterval: 30_000 });
  const liveQ = useQuery({ queryKey: ['laofus-live'], queryFn: laofusRestApi.live, refetchInterval: interval });

  const [dismissedErrorId, setDismissedErrorId] = useState<number | null>(null);
  useEffect(() => {
    getLaofusDismissedErrorId().then(setDismissedErrorId);
  }, []);

  async function onRefresh() {
    setRefreshing(true);
    try {
      await Promise.all([statusQ.refetch(), liveQ.refetch()]);
    } finally {
      setRefreshing(false);
    }
  }

  const status = statusQ.data;
  const soxl = liveQ.data?.symbols.find((x) => x.symbol === 'SOXL');
  const price = soxl && soxl.price !== null ? { price: soxl.price } : undefined;

  const s: ImuState | null = useMemo(() => {
    const st = status?.state;
    if (!st) return null;
    return { cycle: st.cycleNo, T: n(st.t), quantity: n(st.quantity), avgPrice: n(st.avgPrice), cash: n(st.cash), principal: n(st.principal) };
  }, [status]);

  /** 오늘 걸릴 주문 카드 한 줄 요약 — 현재가로 마감하면 체결되는 수량 */
  const forecastLine: string | null = useMemo(() => {
    if (!status || !s || !soxl || soxl.price === null) return null;
    const src = forecastSource(status, soxl, s, liveQ.data?.partial ?? false);
    if (src.status === 'none') return src.reason;
    const r = simulateClose(s, src.orders, soxl.price);
    return `지금 ${usd(soxl.price)}로 마감하면 매수 ${r.buyQty > 0 ? `${r.buyQty}주` : '없음'} · 매도 ${r.sellQty > 0 ? `${r.sellQty}주` : '없음'}`;
  }, [status, s, soxl, liveQ.data?.partial]);

  const latestError: EventDto | null = useMemo(() => {
    if (!status) return null;
    const err = status.events.find((e) => e.level === 'error');
    if (!err) return null;
    if (dismissedErrorId !== null && err.id <= dismissedErrorId) return null;
    const newerInfo = status.events.find((e) => e.level === 'info' && e.id > err.id);
    return newerInfo ? null : err;
  }, [status, dismissedErrorId]);

  function dismissError() {
    if (!latestError) return;
    setDismissedErrorId(latestError.id);
    setLaofusDismissedErrorId(latestError.id);
  }

  if (statusQ.isLoading) {
    return (
      <View style={[styles.center, { backgroundColor: theme.bg }]}>
        <Loader size="large" />
      </View>
    );
  }
  if ((statusQ.isError && !statusQ.data)) return <QueryError onRetry={() => { void statusQ.refetch(); }} />;

  const ind = s ? computeIndicators(s) : null;
  const pnl = s && price ? (price.price - s.avgPrice) * s.quantity : null;

  const engine = status?.engine;
  const live = engine?.mode === 'live';
  // 사이클이 종료돼 있으면 엔진은 매일 돌아도 주문을 내지 않는다 — 다음 실행·스케줄러 상태를 보여주면 오해하기 쉽다
  const cycleEnded = status?.state?.cycleDone === true;
  const paused = status?.state?.paused === true;
  const next = cycleEnded || paused ? null : engine?.nextRuns?.[0] ?? null;

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
    <ScrollView
      ref={scrollRef}
      style={[styles.root, { backgroundColor: theme.bg }]}
      contentContainerStyle={{ padding: 16, paddingBottom: 32 + keyboardHeight }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.brand} colors={[theme.brand]} />}
      onScroll={onScroll}
      scrollEventThrottle={16}
    >
      <KeyboardScrollProvider value={scrollToInput}>
      {latestError && (
        <View style={[styles.errorBanner, { borderColor: theme.danger, backgroundColor: theme.danger + '15' }]}>
          <View style={styles.errorHeaderRow}>
            <Text style={{ color: theme.danger, fontWeight: '700', fontSize: 13 }}>⚠ 엔진 오류</Text>
            <Pressable onPress={dismissError} hitSlop={8}>
              <Text style={{ color: theme.textMuted, fontSize: 15, fontWeight: '700' }}>✕</Text>
            </Pressable>
          </View>
          <Text style={{ color: theme.text, fontSize: 12.5, marginTop: 2 }}>
            {kst(latestError.ts)} — {latestError.message}
          </Text>
        </View>
      )}

      {engine && (
        <View style={[styles.engineBar, { backgroundColor: theme.card, borderColor: theme.border }]}>
          {cycleEnded || paused ? (
            <View style={styles.engineRow}>
              <View style={[styles.dot, { backgroundColor: '#FF7A1A' }]} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontSize: 12.5, fontWeight: '700' }}>
                  {cycleEnded ? `일시정지 · ${status?.state?.cycleNo ?? ''}차 종료` : `일시정지 · ${status?.state?.cycleNo ?? ''}차 진행 중 (T ${s?.T ?? 0})`}
                </Text>
                <Text style={{ color: theme.textMuted, fontSize: 11.5, marginTop: 2 }}>
                  {cycleEnded ? '새 사이클을 시작할 때까지 주문 없음' : '체결 회수만 · 재개하면 다음 실행부터 주문'}
                </Text>
              </View>
              <Pressable style={[styles.opsChip, { borderColor: theme.brand }]} onPress={() => navigation.navigate('LaofusOps')}>
                <Text style={{ color: theme.brand, fontSize: 12.5, fontWeight: '700' }}>운영 ›</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.engineRow}>
              <View style={[styles.dot, { backgroundColor: engine.schedulerEnabled ? theme.brand : theme.danger }]} />
              <Text style={{ color: theme.text, fontSize: 12.5 }}>스케줄러 {engine.schedulerEnabled ? '활성' : '비활성'}</Text>
              <View style={[styles.liveBadge, { backgroundColor: live ? theme.danger : theme.bg }]}>
                <Text style={{ color: live ? '#fff' : theme.text, fontSize: 11, fontWeight: '700' }}>{live ? 'LIVE' : 'DRY-RUN'}</Text>
              </View>
              <Pressable style={[styles.opsChip, { borderColor: theme.brand }]} onPress={() => navigation.navigate('LaofusOps')}>
                <Text style={{ color: theme.brand, fontSize: 12.5, fontWeight: '700' }}>운영 ›</Text>
              </Pressable>
            </View>
          )}
          {next && (
            <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 6 }}>
              다음 실행 {kst(next.at)}
            </Text>
          )}
        </View>
      )}

      {s && ind && (
        <>
          <View style={styles.tileGrid}>
            <Tile theme={theme} label={`T값 (${s.cycle}차 · ${SPLITS}분할)`} value={String(s.T)} sub={status?.state?.cycleDone ? '사이클 종료' : s.T < SPLITS / 2 ? '전반전' : '후반전'} />
            <Tile theme={theme} label="투자원금" value={usd(s.principal, 0)} />
            <Tile theme={theme} label="남은잔금" value={usd(s.cash)} color={theme.brand} sub={`원금의 ${((s.cash / s.principal) * 100).toFixed(1)}%`} />
            <Tile theme={theme} label="보유수량" value={s.quantity.toFixed(6)} />
            <Tile theme={theme} label="평단가" value={usd(s.avgPrice)} />
            <Tile
              theme={theme}
              label="현재가"
              labelRight={liveQ.data ? freshnessTag(liveQ.data.session, liveQ.dataUpdatedAt, nowMs, !!soxl?.stale) : undefined}
              value={price ? usd(price.price) : '—'}
              sub={pnl !== null ? `평가손익 ${pnl >= 0 ? '+' : ''}${usd(pnl)}` : undefined}
              color={pnl !== null ? (pnl >= 0 ? theme.brand : theme.danger) : undefined}
            />
            <Tile theme={theme} label="별지점" value={usd(ind.starPrice)} sub={`별 ${(ind.starPct * 100).toFixed(2)}%`} />
            <Tile theme={theme} label="전량매도가" value={usd(ind.fullSellPrice)} sub="평단 +20%" />
          </View>

          <Pressable
            onPress={() => navigation.navigate('LaofusAvgTable')}
            style={[styles.sectionCard, styles.avgEntry, { backgroundColor: theme.card, borderColor: theme.border }]}
          >
            <View style={{ flex: 1 }}>
              <Text style={[styles.sectionTitle, { color: theme.text }]}>추가매수 평단표</Text>
              <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 2 }}>한 주 살 때마다 평단·손익률이 어떻게 바뀌는지 봐요</Text>
            </View>
            <Text style={{ color: theme.brand, fontSize: 18, fontWeight: '700' }}>›</Text>
          </Pressable>

          <View style={[styles.sectionCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Pressable onPress={() => navigation.navigate('LaofusForecast')} hitSlop={8}>
              <View style={styles.sectionHeaderRow}>
                <Text style={[styles.sectionTitle, { color: theme.text }]}>오늘 걸릴 주문</Text>
                <Text style={{ color: theme.brand, fontSize: 13, fontWeight: '700' }}>예상 체결 ›</Text>
              </View>
              {forecastLine && <Text style={{ color: theme.brand, fontSize: 12.5, marginBottom: 6 }}>{forecastLine}</Text>}
            </Pressable>
            <Text style={{ color: theme.textMuted, fontSize: 11.5, marginBottom: 10 }}>
              engine_state로 미리 계산되는 온주 LOC — 현재가와 무관, 장마감 종가로 자동 판정
            </Text>
            <LegsCard s={s} price={price?.price ?? null} theme={theme} />
          </View>
        </>
      )}

      <View style={[styles.sectionCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>최근 이벤트</Text>
          <Pressable onPress={() => navigation.navigate('LaofusSystem')}>
            <Text style={{ color: theme.brand, fontSize: 12, fontWeight: '700' }}>전체 보기 →</Text>
          </Pressable>
        </View>
        {(status?.events ?? []).slice(0, 5).map((e) => (
          <View key={e.id} style={[styles.eventRow, { borderColor: theme.border }]}>
            <Text style={{ color: theme.textMuted, fontSize: 11.5 }}>{kst(e.ts)}</Text>
            <Text style={{ color: e.level === 'error' ? theme.danger : e.level === 'warn' ? '#F5A623' : theme.textMuted, fontSize: 11.5, fontWeight: '700', width: 36 }}>{e.level}</Text>
            <Text style={{ color: theme.text, fontSize: 12.5, flex: 1 }} numberOfLines={1}>
              {e.message}
            </Text>
          </View>
        ))}
      </View>
      </KeyboardScrollProvider>
    </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  errorBanner: { borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12 },
  errorHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  engineBar: { borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12 },
  engineRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  opsChip: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5 },
  liveBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, marginLeft: 'auto' },
  tileGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  tile: { width: '48%', borderWidth: 1, borderRadius: 12, padding: 12 },
  tileLabelRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  sectionCard: { borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 12 },
  sectionTitle: { fontSize: 14, fontWeight: '700' },
  avgEntry: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sectionHeaderRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 4 },
  legRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  legDistance: { width: 52, textAlign: 'right', fontSize: 11.5, fontWeight: '600', fontVariant: ['tabular-nums'] },
  eventRow: { flexDirection: 'row', gap: 10, paddingVertical: 6, borderTopWidth: 1, alignItems: 'center' },
});
