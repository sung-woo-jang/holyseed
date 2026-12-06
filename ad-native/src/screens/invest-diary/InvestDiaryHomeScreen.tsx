import { useState } from 'react';
import { Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import EmptyState from '../../components/common/EmptyState';
import QueryError from '../../components/common/QueryError';
import Loader from '../../components/ui/Loader';
import { investDiaryApi, type DaySummaryDto } from '../../api/invest-diary';
import type { InvestDiaryStackParamList } from '../../navigation/InvestDiaryStack';
import { changeColor, dayLabel, firstLine, monthCells, signedUsd, usd } from '../../lib/invest-diary';
import { signedPct } from '../../lib/live-format';
import { todayLocal } from '../../lib/date';
import { useTheme } from '../../lib/theme';

type Nav = NativeStackNavigationProp<InvestDiaryStackParamList, 'DiaryHome'>;
type Mode = 'timeline' | 'calendar';
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

function SymbolChip({ symbol, rate }: { symbol: string; rate: number | null }) {
  const theme = useTheme();
  const color = changeColor(rate, theme.textMuted);
  return (
    <View style={[styles.chip, { backgroundColor: color + '1A' }]}>
      <Text style={{ color, fontSize: 11.5, fontWeight: '700' }}>
        {symbol} {signedPct(rate)}
      </Text>
    </View>
  );
}

function DayCard({ day, onPress, onWrite }: { day: DaySummaryDto; onPress: () => void; onWrite: () => void }) {
  const theme = useTheme();
  const line = firstLine(day.content);
  return (
    <Pressable onPress={onPress} style={[styles.card, { backgroundColor: theme.card, opacity: day.hasEntry ? 1 : 0.8 }]}>
      <View style={styles.cardTop}>
        <Text style={{ color: theme.text, fontSize: 15, fontWeight: '800' }}>{dayLabel(day.date)}</Text>
        {day.dailyPnl !== null && (
          <Text style={{ color: changeColor(day.dailyPnl, theme.textMuted), fontSize: 12.5, fontWeight: '700' }}>
            {signedUsd(day.dailyPnl)} ({signedPct(day.dailyPnlRate)})
          </Text>
        )}
      </View>
      {day.hasEntry ? (
        <View style={styles.entryRow}>
          <Text style={[styles.entryText, { color: theme.text }]} numberOfLines={3}>
            {line ?? '(사진만 있는 일기)'}
          </Text>
          {day.photos[0] && <Image source={{ uri: day.photos[0] }} style={styles.thumb} />}
        </View>
      ) : (
        <View style={styles.entryRow}>
          <Text style={{ color: theme.textMuted, fontSize: 12.5, flex: 1 }}>일기 없음 · 시세만 기록됨</Text>
          <Pressable onPress={onWrite} hitSlop={6} style={[styles.writeBtn, { backgroundColor: theme.brand }]}>
            <Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>일기 쓰기</Text>
          </Pressable>
        </View>
      )}
      <View style={styles.chips}>
        {day.quotes.map((q) => (
          <SymbolChip key={q.symbol} symbol={q.symbol} rate={q.changeRate} />
        ))}
      </View>
    </Pressable>
  );
}

function Calendar({ onPickDate }: { onPickDate: (date: string) => void }) {
  const theme = useTheme();
  const today = todayLocal();
  const [ym, setYm] = useState({ y: Number(today.slice(0, 4)), m: Number(today.slice(5, 7)) });
  const from = `${ym.y}-${String(ym.m).padStart(2, '0')}-01`;
  // 서버가 date 타입으로 받으므로 실제 말일을 보낸다 (11월 31일 같은 날짜는 500)
  const to = `${ym.y}-${String(ym.m).padStart(2, '0')}-${String(new Date(ym.y, ym.m, 0).getDate()).padStart(2, '0')}`;
  const q = useQuery({ queryKey: ['invest-diary', 'month', from], queryFn: () => investDiaryApi.days({ from, to, limit: 62 }) });
  const byDate = new Map((q.data ?? []).map((d) => [d.date, d]));
  const cells = monthCells(ym.y, ym.m);
  const move = (delta: number) => {
    const d = new Date(ym.y, ym.m - 1 + delta, 1);
    setYm({ y: d.getFullYear(), m: d.getMonth() + 1 });
  };
  const entryDays = (q.data ?? []).filter((d) => d.hasEntry).length;
  const quoteDays = (q.data ?? []).filter((d) => d.quotes.length > 0).length;
  const pnlSum = (q.data ?? []).reduce((s, d) => s + (d.dailyPnl ?? 0), 0);

  return (
    <View>
      <View style={[styles.calCard, { backgroundColor: theme.card }]}>
        <View style={styles.calNav}>
          <Pressable onPress={() => move(-1)} hitSlop={10}>
            <Text style={{ color: theme.text, fontSize: 26 }}>‹</Text>
          </Pressable>
          <Text style={{ color: theme.text, fontSize: 16, fontWeight: '800' }}>
            {ym.y}년 {ym.m}월
          </Text>
          <Pressable onPress={() => move(1)} hitSlop={10}>
            <Text style={{ color: theme.text, fontSize: 26 }}>›</Text>
          </Pressable>
        </View>
        <View style={styles.weekRow}>
          {WEEKDAYS.map((w) => (
            <Text key={w} style={[styles.weekCell, { color: theme.textMuted }]}>
              {w}
            </Text>
          ))}
        </View>
        <View style={styles.grid}>
          {cells.map((date, i) => {
            if (!date) return <View key={`e${i}`} style={styles.dayCell} />;
            const day = byDate.get(date);
            const hasQuote = !!day && day.quotes.length > 0;
            const rate = day?.dailyPnlRate ?? null;
            const isToday = date === today;
            return (
              <Pressable key={date} style={styles.dayCell} onPress={() => (date <= today ? onPickDate(date) : undefined)}>
                <View style={[styles.dayInner, isToday && { borderWidth: 1.5, borderColor: theme.brand }]}>
                  <Text style={{ color: hasQuote ? theme.text : theme.border, fontSize: 14, fontWeight: '700' }}>{Number(date.slice(8))}</Text>
                  {rate !== null && (
                    <Text style={{ color: changeColor(rate, theme.textMuted), fontSize: 9, fontWeight: '700' }}>{signedPct(rate)}</Text>
                  )}
                  {day?.hasEntry && <View style={[styles.dot, { backgroundColor: theme.brand }]} />}
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>
      <View style={[styles.calCard, { backgroundColor: theme.card, marginTop: 12 }]}>
        <Text style={{ color: theme.text, fontSize: 14, fontWeight: '800', marginBottom: 10 }}>{ym.m}월 요약</Text>
        <View style={styles.sumRow}>
          <View>
            <Text style={[styles.sumVal, { color: theme.text }]}>{entryDays}일</Text>
            <Text style={[styles.sumLbl, { color: theme.textMuted }]}>일기 쓴 날</Text>
          </View>
          <View>
            <Text style={[styles.sumVal, { color: theme.text }]}>{quoteDays}일</Text>
            <Text style={[styles.sumLbl, { color: theme.textMuted }]}>시세 수집된 날</Text>
          </View>
          <View>
            <Text style={[styles.sumVal, { color: changeColor(pnlSum, theme.text) }]}>{signedUsd(Math.round(pnlSum), 0)}</Text>
            <Text style={[styles.sumLbl, { color: theme.textMuted }]}>월 일간손익 합</Text>
          </View>
        </View>
        <Text style={{ color: theme.textMuted, fontSize: 10.5, marginTop: 8 }}>휴장일·주말은 시세 행이 없어 회색으로 표시돼요.</Text>
      </View>
    </View>
  );
}

export default function InvestDiaryHomeScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<Nav>();
  const [mode, setMode] = useState<Mode>('timeline');
  const days = useQuery({ queryKey: ['invest-diary', 'days'], queryFn: () => investDiaryApi.days({ limit: 60 }) });
  const latest = days.data?.find((d) => d.totalValue !== null) ?? null;
  const open = (date: string, edit = false) => navigation.navigate('DayDetail', { date, edit });

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg, paddingTop: insets.top }}>
      <View style={styles.topRow}>
        <View style={[styles.seg, { backgroundColor: theme.border }]}>
          {(['timeline', 'calendar'] as const).map((m) => (
            <Pressable key={m} onPress={() => setMode(m)} style={[styles.segItem, mode === m && { backgroundColor: theme.card }]}>
              <Text style={{ fontSize: 13, fontWeight: '700', color: mode === m ? theme.text : theme.textMuted }}>
                {m === 'timeline' ? '타임라인' : '달력'}
              </Text>
            </Pressable>
          ))}
        </View>
        <Pressable onPress={() => navigation.navigate('DiarySettings')} style={[styles.settingsBtn, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={{ color: theme.text, fontSize: 13, fontWeight: '700' }}>설정</Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 12 }}
        refreshControl={<RefreshControl refreshing={days.isRefetching} onRefresh={() => void days.refetch()} />}
      >
        {days.isLoading && <Loader size="large" />}
        {days.isError && <QueryError onRetry={() => void days.refetch()} />}
        {days.data && mode === 'timeline' && (
          <>
            {latest && latest.totalValue !== null && (
              <View style={[styles.card, { backgroundColor: theme.card }]}>
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>총 평가액 · {latest.date.slice(5).replace('-', '/')} 마감 기준</Text>
                <Text style={{ color: theme.text, fontSize: 26, fontWeight: '800', marginTop: 2 }}>{usd(latest.totalValue)}</Text>
                <Text style={{ color: changeColor(latest.dailyPnl, theme.textMuted), fontSize: 13, fontWeight: '700' }}>
                  {signedUsd(latest.dailyPnl)} ({signedPct(latest.dailyPnlRate)}) 일간
                </Text>
              </View>
            )}
            {days.data.length === 0 ? (
              <EmptyState title="아직 기록이 없어요" desc="매일 오전 7시에 보유 종목 시세가 저장돼요. 설정에서 지금 수집하거나 과거 시세를 채울 수 있어요." />
            ) : (
              days.data.map((d) => (
                <DayCard key={d.date} day={d} onPress={() => open(d.date)} onWrite={() => open(d.date, true)} />
              ))
            )}
          </>
        )}
        {mode === 'calendar' && <Calendar onPickDate={(date) => open(date)} />}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 },
  seg: { flexDirection: 'row', borderRadius: 12, padding: 3 },
  segItem: { paddingVertical: 7, paddingHorizontal: 18, borderRadius: 9 },
  settingsBtn: { paddingVertical: 8, paddingHorizontal: 18, borderRadius: 17, borderWidth: 1 },
  card: { borderRadius: 18, padding: 16, gap: 8 },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  entryRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  entryText: { flex: 1, fontSize: 13.5, lineHeight: 19 },
  thumb: { width: 56, height: 56, borderRadius: 10 },
  writeBtn: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingVertical: 4, paddingHorizontal: 9, borderRadius: 12 },
  calCard: { borderRadius: 18, padding: 14 },
  calNav: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  weekRow: { flexDirection: 'row' },
  weekCell: { flex: 1, textAlign: 'center', fontSize: 11.5, paddingVertical: 6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  dayCell: { width: `${100 / 7}%`, aspectRatio: 0.85, alignItems: 'center', justifyContent: 'center' },
  dayInner: { width: 42, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 5, height: 5, borderRadius: 3, marginTop: 2 },
  sumRow: { flexDirection: 'row', justifyContent: 'space-between' },
  sumVal: { fontSize: 20, fontWeight: '800' },
  sumLbl: { fontSize: 11, marginTop: 2 },
});
