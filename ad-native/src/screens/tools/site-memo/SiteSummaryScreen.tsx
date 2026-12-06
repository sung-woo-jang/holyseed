import { useLayoutEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import Button from '../../../components/ui/Button';
import Loader from '../../../components/ui/Loader';
import EmptyState from '../../../components/common/EmptyState';
import QueryError from '../../../components/common/QueryError';
import AppToast from '../../../components/common/AppToast';
import { siteMemoApi } from '../../../api/site-memo';
import { WORK_TYPE_LABEL, qtyText } from '../../../lib/site-memo';
import { useTheme } from '../../../lib/theme';
import { TE } from '../../../lib/toss-emoji';
import type { ToolsStackParamList } from '../../../navigation/ToolsStack';

export default function SiteSummaryScreen() {
  const theme = useTheme();
  const nav = useNavigation<NativeStackNavigationProp<ToolsStackParamList>>();
  const { params } = useRoute<RouteProp<ToolsStackParamList, 'SiteSummary'>>();
  const [toast, setToast] = useState('');
  const q = useQuery({ queryKey: ['site-memo', 'summary', params.id], queryFn: () => siteMemoApi.summary(params.id) });

  useLayoutEffect(() => {
    nav.setOptions({ title: '현장 요약' });
  }, [nav]);

  async function copy() {
    if (!q.data) return;
    await Clipboard.setStringAsync(q.data.text);
    setToast('복사했어요. 카톡에 붙여 넣으세요');
  }

  if (q.isLoading) return <View style={[styles.center, { backgroundColor: theme.bg }]}><Loader color={theme.brand} /></View>;
  if (q.isError || !q.data) return <QueryError onRetry={() => q.refetch()} />;

  const { site, items, finished, zoneTotals } = q.data;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        <View style={{ paddingHorizontal: 20, paddingTop: 14 }}>
          <Text style={{ color: theme.text, fontSize: 17, fontWeight: '800' }}>{site.name}</Text>
          <Text style={{ color: theme.textMuted, fontSize: 12.5, marginTop: 4 }}>{WORK_TYPE_LABEL[site.workType]} · 구역 {zoneTotals.length}</Text>
        </View>

        {finished.length > 0 && (
          <View style={[styles.note, { backgroundColor: theme.card }]}>
            <Text style={{ color: theme.text, fontSize: 14, fontWeight: '800' }}>다 쓴 것 {finished.length}개</Text>
            <Text style={{ color: theme.textMuted, fontSize: 13, marginTop: 4 }}>
              {finished.map((f) => `${f.name} ${qtyText(f.used)}${f.unit}`).join(' · ')}
            </Text>
          </View>
        )}

        {items.length === 0 ? (
          <EmptyState iconCode={TE.folder} title="등록된 자재가 없어요" />
        ) : (
          <View style={{ paddingHorizontal: 20, paddingTop: 14, gap: 10 }}>
            {items.map((it) => {
              const parts = [
                ...(it.storage > 0 ? [`보관 ${qtyText(it.storage)}`] : []),
                ...it.slots.filter((z) => z.quantity > 0).map((z) => `${z.zoneName} ${qtyText(z.quantity)}`),
              ];
              return (
                <View key={it.id} style={[styles.card, { backgroundColor: theme.card }]}>
                  <Text style={{ color: theme.text, fontSize: 15.5, fontWeight: '800' }}>
                    {it.name}
                    {it.spec ? <Text style={{ color: theme.textMuted, fontSize: 12.5, fontWeight: '600' }}>  {it.spec}</Text> : null}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 6, marginTop: 10 }}>
                    {(
                      [
                        ['남음', it.remaining],
                        ['사용', it.used],
                        ['총', it.total],
                      ] as const
                    ).map(([label, v]) => (
                      <View key={label} style={[styles.cell, { backgroundColor: theme.bg }]}>
                        <Text style={{ color: theme.textMuted, fontSize: 11.5, fontWeight: '600' }}>{label}</Text>
                        <Text style={{ color: label === '남음' ? theme.brand : theme.text, fontSize: 17, fontWeight: '800', marginTop: 2 }}>
                          {qtyText(v)}
                          <Text style={{ fontSize: 11.5, fontWeight: '600', color: theme.textMuted }}> {it.unit}</Text>
                        </Text>
                      </View>
                    ))}
                  </View>
                  {parts.length > 0 && (
                    <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 10, lineHeight: 17 }}>{'남은 곳  ' + parts.join(' | ')}</Text>
                  )}
                </View>
              );
            })}
            {zoneTotals.some((z) => z.items.length > 0) && (
              <View style={[styles.card, { backgroundColor: theme.card }]}>
                <Text style={{ color: theme.text, fontSize: 14.5, fontWeight: '800' }}>구역별 남음</Text>
                {zoneTotals
                  .filter((z) => z.items.length > 0)
                  .map((z) => (
                    <Text key={z.zoneId} style={{ color: theme.textMuted, fontSize: 13, marginTop: 6, lineHeight: 18 }}>
                      <Text style={{ color: theme.text, fontWeight: '700' }}>{z.name}</Text>  {z.items.map((i) => `${i.name} ${qtyText(i.quantity)}${i.unit}`).join(', ')}
                    </Text>
                  ))}
              </View>
            )}
          </View>
        )}
      </ScrollView>

      <View style={[styles.footer, { backgroundColor: theme.bg }]}>
        <Button display="full" size="big" onPress={copy}>
          텍스트 복사 (카톡용)
        </Button>
      </View>
      <AppToast open={!!toast} text={toast} onClose={() => setToast('')} />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  note: { marginHorizontal: 20, marginTop: 14, borderRadius: 14, padding: 14 },
  cell: { flex: 1, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10 },
  card: { borderRadius: 16, padding: 16 },
  footer: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 },
});
