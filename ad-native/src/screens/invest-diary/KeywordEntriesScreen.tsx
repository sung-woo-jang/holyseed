import { RefreshControl, ScrollView, Text } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import EmptyState from '../../components/common/EmptyState';
import QueryError from '../../components/common/QueryError';
import Loader from '../../components/ui/Loader';
import { investDiaryApi } from '../../api/invest-diary';
import type { InvestDiaryStackParamList } from '../../navigation/InvestDiaryStack';
import { useTheme } from '../../lib/theme';
import DayCard from './DayCard';

type Nav = NativeStackNavigationProp<InvestDiaryStackParamList, 'KeywordEntries'>;

/** 한 키워드가 붙은 일기만 최신순으로 — 카드의 다른 키워드를 누르면 그 키워드로 이어서 이동 */
export default function KeywordEntriesScreen() {
  const theme = useTheme();
  const navigation = useNavigation<Nav>();
  const { keyword } = useRoute<RouteProp<InvestDiaryStackParamList, 'KeywordEntries'>>().params;
  const q = useQuery({
    queryKey: ['invest-diary', 'search', keyword.toLowerCase()],
    queryFn: () => investDiaryApi.search({ keywords: [keyword], limit: 400 }),
  });

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 12 }}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />}
    >
      <Text style={{ color: theme.text, fontSize: 24, fontWeight: '800' }}>
        #{keyword}
        {q.data ? <Text style={{ color: theme.textMuted, fontSize: 15, fontWeight: '700' }}>{`  ${q.data.length}편`}</Text> : null}
      </Text>
      {q.isLoading && <Loader size="large" />}
      {q.isError && <QueryError onRetry={() => void q.refetch()} />}
      {q.data && q.data.length === 0 && <EmptyState title="이 키워드가 붙은 일기가 없어요" desc="일기에서 키워드를 지웠거나 표기가 바뀌었을 수 있어요." />}
      {q.data?.map((d) => (
        <DayCard
          key={d.date}
          day={d}
          onPress={() => navigation.navigate('DayDetail', { date: d.date })}
          onKeyword={(k) => k.toLowerCase() !== keyword.toLowerCase() && navigation.push('KeywordEntries', { keyword: k })}
        />
      ))}
    </ScrollView>
  );
}
