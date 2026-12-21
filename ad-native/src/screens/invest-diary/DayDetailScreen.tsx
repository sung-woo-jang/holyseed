import { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import EmptyState from '../../components/common/EmptyState';
import QueryError from '../../components/common/QueryError';
import Loader from '../../components/ui/Loader';
import Button from '../../components/ui/Button';
import { investDiaryApi, type InvestQuoteDto } from '../../api/invest-diary';
import type { InvestDiaryStackParamList } from '../../navigation/InvestDiaryStack';
import { changeColor, compactVolume, dayLabel, signedUsd, usd } from '../../lib/invest-diary';
import { signedPct } from '../../lib/live-format';
import { shiftDay, todayLocal } from '../../lib/date';
import { useTheme } from '../../lib/theme';
import EntrySheet from './EntrySheet';
import { KeywordChip } from './DayCard';

type Nav = NativeStackNavigationProp<InvestDiaryStackParamList, 'DayDetail'>;

function OhlcCell({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return (
    <View style={styles.ohlc}>
      <Text style={{ color: theme.textMuted, fontSize: 10.5 }}>{label}</Text>
      <Text style={{ color: theme.text, fontSize: 13, fontWeight: '700', marginTop: 2 }}>{value}</Text>
    </View>
  );
}

function QuoteCard({ q, onPress }: { q: InvestQuoteDto; onPress: () => void }) {
  const theme = useTheme();
  const color = changeColor(q.changeRate, theme.textMuted);
  const held = q.quantity !== null && q.quantity > 0;
  return (
    <Pressable onPress={onPress} style={[styles.card, { backgroundColor: theme.card }]}>
      <View style={styles.rowBetween}>
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: '800' }}>{q.symbol}</Text>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={{ color: theme.text, fontSize: 16, fontWeight: '800' }}>{usd(q.close)}</Text>
          <Text style={{ color, fontSize: 12, fontWeight: '700' }}>{signedPct(q.changeRate)}</Text>
        </View>
      </View>
      <View style={styles.ohlcRow}>
        <OhlcCell label="시가" value={usd(q.open)} />
        <OhlcCell label="고가" value={usd(q.high)} />
        <OhlcCell label="저가" value={usd(q.low)} />
        <OhlcCell label="종가" value={usd(q.close)} />
      </View>
      <Text style={{ color: theme.textMuted, fontSize: 11.5 }}>거래량 {compactVolume(q.volume)}</Text>
      {held && (
        <View style={[styles.holdBox, { backgroundColor: theme.bg }]}>
          <Text style={{ color: theme.textMuted, fontSize: 11.5 }}>
            내 {q.quantity}주 · 평단 {q.avgPrice !== null ? usd(q.avgPrice) : '—'}
          </Text>
          <Text style={{ color: changeColor(q.profitLoss, theme.textMuted), fontSize: 11.5, fontWeight: '700' }}>
            평가손익 {signedUsd(q.profitLoss)} ({signedPct(q.profitRate)})
          </Text>
        </View>
      )}
    </Pressable>
  );
}

export default function DayDetailScreen() {
  const theme = useTheme();
  const navigation = useNavigation<Nav>();
  const route = useRoute<RouteProp<InvestDiaryStackParamList, 'DayDetail'>>();
  const qc = useQueryClient();
  const date = route.params.date;
  const [editing, setEditing] = useState(!!route.params.edit);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const day = useQuery({ queryKey: ['invest-diary', 'day', date], queryFn: () => investDiaryApi.day(date) });

  useEffect(() => {
    navigation.setOptions({ title: dayLabel(date) });
  }, [navigation, date]);

  const remove = useMutation({
    mutationFn: () => investDiaryApi.removeEntry(date),
    onSuccess: async () => {
      setConfirmDelete(false);
      await qc.invalidateQueries({ queryKey: ['invest-diary'] });
    },
  });

  const go = (delta: number) => {
    const next = shiftDay(date, delta);
    if (next > todayLocal()) return;
    navigation.setParams({ date: next, edit: false });
  };

  if (day.isLoading) return <Loader size="large" />;
  if (day.isError || !day.data) return <QueryError onRetry={() => void day.refetch()} />;
  const d = day.data;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 12 }}>
        <View style={styles.rowBetween}>
          <Pressable onPress={() => go(-1)} hitSlop={10}>
            <Text style={{ color: theme.text, fontSize: 26 }}>‹</Text>
          </Pressable>
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>날짜 이동</Text>
          <Pressable onPress={() => go(1)} hitSlop={10}>
            <Text style={{ color: theme.text, fontSize: 26 }}>›</Text>
          </Pressable>
        </View>

        <View style={[styles.card, { backgroundColor: theme.card }]}>
          <View style={styles.rowBetween}>
            <Text style={{ color: theme.brand, fontSize: 12.5, fontWeight: '800' }}>내 일기</Text>
            {d.hasEntry && (
              <View style={{ flexDirection: 'row', gap: 14 }}>
                <Pressable onPress={() => setEditing(true)} hitSlop={8}>
                  <Text style={{ color: theme.textMuted, fontSize: 12.5 }}>수정</Text>
                </Pressable>
                <Pressable onPress={() => setConfirmDelete(true)} hitSlop={8}>
                  <Text style={{ color: theme.danger, fontSize: 12.5 }}>삭제</Text>
                </Pressable>
              </View>
            )}
          </View>
          {d.hasEntry ? (
            <>
              {(d.keywords ?? []).length > 0 && (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {d.keywords.map((k) => (
                    <KeywordChip key={k} label={k} onPress={() => navigation.navigate('KeywordEntries', { keyword: k })} />
                  ))}
                </View>
              )}
              {!!d.content && <Text style={{ color: theme.text, fontSize: 14.5, lineHeight: 22 }}>{d.content}</Text>}
              {d.photos.length > 0 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                  {d.photos.map((u) => (
                    <Image key={u} source={{ uri: u }} style={styles.photo} />
                  ))}
                </ScrollView>
              )}
            </>
          ) : (
            <View style={{ gap: 10 }}>
              <Text style={{ color: theme.textMuted, fontSize: 13 }}>이 날 쓴 일기가 없어요.</Text>
              <Button display="full" size="medium" onPress={() => setEditing(true)}>
                일기 쓰기
              </Button>
            </View>
          )}
        </View>

        <View style={styles.rowBetween}>
          <Text style={{ color: theme.text, fontSize: 15, fontWeight: '800' }}>보유 종목 시세 ({d.details.length})</Text>
          {d.totalValue !== null && (
            <Text style={{ color: changeColor(d.dailyPnl, theme.textMuted), fontSize: 12.5, fontWeight: '700' }}>
              {usd(d.totalValue)} · {signedUsd(d.dailyPnl)}
            </Text>
          )}
        </View>
        {d.details.length === 0 ? (
          <EmptyState compact title="이 날 시세 기록이 없어요" desc="주말·미국 휴장일이거나 아직 수집 전이에요." />
        ) : (
          d.details.map((q) => (
            <QuoteCard key={q.symbol} q={q} onPress={() => navigation.navigate('SymbolDetail', { symbol: q.symbol, date })} />
          ))
        )}
      </ScrollView>

      <EntrySheet visible={editing} onClose={() => setEditing(false)} date={date} entry={d.entry} />
      <ConfirmDialog
        visible={confirmDelete}
        title="이 날 일기를 삭제할까요?"
        description="글과 사진 연결이 지워져요. 시세 기록은 그대로 남아요."
        confirmText="삭제"
        danger
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
        onClose={() => setConfirmDelete(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  card: { borderRadius: 18, padding: 16, gap: 10 },
  photo: { width: 120, height: 120, borderRadius: 12 },
  ohlcRow: { flexDirection: 'row' },
  ohlc: { flex: 1 },
  holdBox: { borderRadius: 10, padding: 10, gap: 2 },
});
