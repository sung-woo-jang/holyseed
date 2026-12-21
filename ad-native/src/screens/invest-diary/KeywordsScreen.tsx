import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import EmptyState from '../../components/common/EmptyState';
import QueryError from '../../components/common/QueryError';
import Loader from '../../components/ui/Loader';
import { investDiaryApi } from '../../api/invest-diary';
import type { InvestDiaryStackParamList } from '../../navigation/InvestDiaryStack';
import { dayLabel } from '../../lib/invest-diary';
import { useTheme } from '../../lib/theme';

type Nav = NativeStackNavigationProp<InvestDiaryStackParamList, 'Keywords'>;

/** 지금까지 쓴 키워드와 횟수(많은 순) — 누르면 그 키워드 일기 모아 보기 */
export default function KeywordsScreen() {
  const theme = useTheme();
  const navigation = useNavigation<Nav>();
  const q = useQuery({ queryKey: ['invest-diary', 'keywords'], queryFn: investDiaryApi.keywords });

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />}
    >
      {q.isLoading && <Loader size="large" />}
      {q.isError && <QueryError onRetry={() => void q.refetch()} />}
      {q.data && q.data.length === 0 && (
        <EmptyState title="아직 키워드가 없어요" desc="일기를 쓰거나 고칠 때 키워드를 붙이면 여기서 모아 볼 수 있어요." />
      )}
      {q.data && q.data.length > 0 && (
        <View style={[styles.card, { backgroundColor: theme.card }]}>
          {q.data.map((k, i) => (
            <Pressable
              key={k.keyword.toLowerCase()}
              onPress={() => navigation.navigate('KeywordEntries', { keyword: k.keyword })}
              style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontSize: 15, fontWeight: '700' }}>#{k.keyword}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 2 }}>
                  마지막 {dayLabel(k.lastUsed)}
                  {k.variants.length > 1 ? ` · 표기 ${k.variants.join(', ')}` : ''}
                </Text>
              </View>
              <Text style={{ color: theme.textMuted, fontSize: 14, fontWeight: '700' }}>{k.count}편 ›</Text>
            </Pressable>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 18, paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, gap: 10 },
});
