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
import { STATUS_COLOR, STATUS_LABEL, STATUS_ORDER, WORK_TYPE_LABEL, qtyText } from '../../../lib/site-memo';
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

  const { site, items, damaged, zoneTotals } = q.data;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        <View style={{ paddingHorizontal: 20, paddingTop: 14 }}>
          <Text style={{ color: theme.text, fontSize: 17, fontWeight: '800' }}>{site.name}</Text>
          <Text style={{ color: theme.textMuted, fontSize: 12.5, marginTop: 4 }}>{WORK_TYPE_LABEL[site.workType]} · 구역 {zoneTotals.length}</Text>
        </View>

        {damaged.length > 0 && (
          <View style={[styles.alert, { backgroundColor: STATUS_COLOR.DAMAGED.bg }]}>
            <Text style={{ color: STATUS_COLOR.DAMAGED.fg, fontSize: 14, fontWeight: '800' }}>▲ 불량·파손 {damaged.length}건</Text>
            {damaged.map((d, i) => (
              <Text key={i} style={{ color: STATUS_COLOR.DAMAGED.fg, fontSize: 13, marginTop: 4 }}>
                {d.name} {qtyText(d.quantity)}{d.unit} · {d.zoneName}{d.memo ? ` · ${d.memo}` : ''}
              </Text>
            ))}
          </View>
        )}

        {items.length === 0 ? (
          <EmptyState iconCode={TE.folder} title="등록된 자재가 없어요" />
        ) : (
          <View style={{ paddingHorizontal: 20, paddingTop: 14, gap: 10 }}>
            {items.map((it) => (
              <View key={`${it.name}-${it.unit}`} style={[styles.card, { backgroundColor: theme.card }]}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
                  <Text style={{ color: theme.text, fontSize: 15.5, fontWeight: '800', flexShrink: 1 }}>{it.name}</Text>
                  <Text style={{ color: theme.text, fontSize: 17, fontWeight: '800' }}>{qtyText(it.total)}{it.unit}</Text>
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                  {STATUS_ORDER.filter((s) => it.byStatus[s] > 0).map((s) => (
                    <View key={s} style={{ backgroundColor: STATUS_COLOR[s].bg, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 }}>
                      <Text style={{ color: STATUS_COLOR[s].fg, fontSize: 12, fontWeight: '800' }}>
                        {STATUS_LABEL[s]} {qtyText(it.byStatus[s])}
                      </Text>
                    </View>
                  ))}
                </View>
                {it.zones.length > 0 && (
                  <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 8, lineHeight: 17 }}>
                    {it.zones
                      .map((z) => `${z.zoneName} ${qtyText(STATUS_ORDER.reduce((a, s) => a + z.byStatus[s], 0))}`)
                      .join(' | ')}
                  </Text>
                )}
              </View>
            ))}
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
  alert: { marginHorizontal: 20, marginTop: 14, borderRadius: 14, padding: 14 },
  card: { borderRadius: 16, padding: 16 },
  footer: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 },
});
