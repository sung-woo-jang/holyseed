import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import LineChart from '../../components/charts/LineChart';
import EmptyState from '../../components/common/EmptyState';
import QueryError from '../../components/common/QueryError';
import Segmented from '../../components/common/Segmented';
import Loader from '../../components/ui/Loader';
import { investDiaryApi } from '../../api/invest-diary';
import type { InvestDiaryStackParamList } from '../../navigation/InvestDiaryStack';
import { changeColor, compactVolume, usd } from '../../lib/invest-diary';
import { signedPct } from '../../lib/live-format';
import { useTheme } from '../../lib/theme';

type Nav = NativeStackNavigationProp<InvestDiaryStackParamList, 'SymbolDetail'>;
const RANGES = { '1주': 7, '1달': 30, '3달': 90 } as const;
type Range = keyof typeof RANGES;

export default function SymbolDetailScreen() {
  const theme = useTheme();
  const navigation = useNavigation<Nav>();
  const { symbol } = useRoute<RouteProp<InvestDiaryStackParamList, 'SymbolDetail'>>().params;
  const { width } = useWindowDimensions();
  const [range, setRange] = useState<Range>('1달');
  const q = useQuery({
    queryKey: ['invest-diary', 'symbol', symbol, range],
    queryFn: () => investDiaryApi.symbolHistory(symbol, RANGES[range]),
  });

  if (q.isLoading) return <Loader size="large" />;
  if (q.isError || !q.data) return <QueryError onRetry={() => void q.refetch()} />;
  const rows = q.data.rows;
  const last = rows[rows.length - 1];
  const avg = [...rows].reverse().find((r) => r.avgPrice !== null)?.avgPrice ?? null;

  return (
    <ScrollView style={{ backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 12 }}>
      {!last ? (
        <EmptyState title="저장된 시세가 없어요" desc="설정에서 과거 시세를 채워 보세요." />
      ) : (
        <>
          <View>
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>{q.data.name ?? symbol}</Text>
            <Text style={{ color: theme.text, fontSize: 28, fontWeight: '800' }}>{usd(last.close)}</Text>
            <Text style={{ color: changeColor(last.changeRate, theme.textMuted), fontSize: 13, fontWeight: '700' }}>
              {signedPct(last.changeRate)} · {last.date.slice(5).replace('-', '/')} 종가
            </Text>
          </View>
          <Segmented options={Object.keys(RANGES)} value={range} onChange={(v) => setRange(v as Range)} small alignment="fluid" />
          <View style={[styles.card, { backgroundColor: theme.card }]}>
            <LineChart
              data={rows.map((r) => ({ date: r.date, value: r.close }))}
              width={width - 32 - 32}
              height={190}
              dark={theme.dark}
              formatValue={(v) => usd(v)}
            />
            {avg !== null && <Text style={{ color: theme.textMuted, fontSize: 11, marginTop: 6 }}>내 평단 {usd(avg)}</Text>}
          </View>

          <View style={[styles.card, { backgroundColor: theme.card }]}>
            <View style={styles.head}>
              {['날짜', '시가', '고가', '저가', '종가', '거래량'].map((h, i) => (
                <Text key={h} style={[styles.cell, i === 0 && { flex: 1.2, textAlign: 'left' }, { color: theme.textMuted }]}>
                  {h}
                </Text>
              ))}
            </View>
            {[...rows].reverse().map((r) => (
              <Pressable key={r.date} style={styles.head} onPress={() => navigation.navigate('DayDetail', { date: r.date })}>
                <Text style={[styles.cell, { flex: 1.2, textAlign: 'left', color: theme.text }]}>
                  {r.date.slice(5).replace('-', '/')}
                  {r.hasEntry ? ' ●' : ''}
                </Text>
                <Text style={[styles.cell, { color: theme.text }]}>{r.open.toFixed(2)}</Text>
                <Text style={[styles.cell, { color: theme.text }]}>{r.high.toFixed(2)}</Text>
                <Text style={[styles.cell, { color: theme.text }]}>{r.low.toFixed(2)}</Text>
                <Text style={[styles.cell, { color: changeColor(r.changeRate, theme.text), fontWeight: '800' }]}>{r.close.toFixed(2)}</Text>
                <Text style={[styles.cell, { color: theme.textMuted }]}>{compactVolume(r.volume)}</Text>
              </Pressable>
            ))}
            <Text style={{ color: theme.textMuted, fontSize: 10.5, marginTop: 8 }}>● 표시는 일기를 쓴 날 · 행을 누르면 그날 일기로 이동해요.</Text>
          </View>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 18, padding: 16 },
  head: { flexDirection: 'row', paddingVertical: 7 },
  cell: { flex: 1, fontSize: 11.5, textAlign: 'right' },
});
