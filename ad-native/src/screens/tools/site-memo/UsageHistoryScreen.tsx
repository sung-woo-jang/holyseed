import { useLayoutEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import TextButton from '../../../components/ui/TextButton';
import Loader from '../../../components/ui/Loader';
import EmptyState from '../../../components/common/EmptyState';
import QueryError from '../../../components/common/QueryError';
import ConfirmDialog from '../../../components/common/ConfirmDialog';
import AppToast from '../../../components/common/AppToast';
import { siteMemoApi, type Usage } from '../../../api/site-memo';
import { USAGE_KIND_LABEL, dateLabel, qtyText } from '../../../lib/site-memo';
import { invalidateSiteMemo } from '../../../queries/site-memo-cache';
import { getErrorMessage } from '../../../lib/error';
import { useTheme } from '../../../lib/theme';
import { TE } from '../../../lib/toss-emoji';
import type { ToolsStackParamList } from '../../../navigation/ToolsStack';

/** 기록 한 줄 설명 — "A구역에서 사용 4말", "현장 보관 → A구역 16말" */
export function usageLine(u: Usage): string {
  const q = `${qtyText(Math.abs(u.amount))}${u.unit}`;
  switch (u.kind) {
    case 'USE':
      return `${u.zoneName}에서 사용 ${q}`;
    case 'RESTOCK':
      return `입고 ${q} (현장 보관)`;
    case 'MOVE':
      return `${u.fromZoneName ?? '현장 보관'} → ${u.zoneName} ${q}`;
    case 'ADJUST':
      return `${u.zoneName} 보정 ${u.amount < 0 ? '−' : '+'}${q}`;
  }
}

/** 자재 한 줄 또는 구역 전체의 기록(사용·입고·나누기·보정). 기록마다 되돌리기 가능 */
export default function UsageHistoryScreen() {
  const theme = useTheme();
  const nav = useNavigation<NativeStackNavigationProp<ToolsStackParamList>>();
  const { params } = useRoute<RouteProp<ToolsStackParamList, 'SiteUsages'>>();
  const qc = useQueryClient();
  const scope = params.materialId !== undefined ? { materialId: params.materialId } : { zoneId: params.zoneId };
  const [target, setTarget] = useState<Usage | null>(null);
  const [toast, setToast] = useState('');

  const q = useQuery({ queryKey: ['site-memo', 'usages', scope], queryFn: () => siteMemoApi.usages(scope) });

  useLayoutEffect(() => {
    nav.setOptions({ title: `${params.title} 기록` });
  }, [nav, params.title]);

  const undo = useMutation({
    mutationFn: (id: number) => siteMemoApi.undoUsage(id),
    onSuccess: async () => {
      setTarget(null);
      await invalidateSiteMemo(qc);
      setToast('되돌렸어요');
    },
    onError: (e) => {
      setTarget(null);
      setToast(getErrorMessage(e, '되돌리지 못했어요'));
    },
  });

  if (q.isLoading) return <View style={[styles.center, { backgroundColor: theme.bg }]}><Loader color={theme.brand} /></View>;
  if (q.isError || !q.data) return <QueryError onRetry={() => q.refetch()} />;

  const showName = params.materialId === undefined;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        {q.data.length === 0 ? (
          <EmptyState iconCode={TE.folder} title="아직 기록이 없어요" desc="사용·입고·나누기를 기록하면 여기에 쌓여요" />
        ) : (
          <View style={{ paddingHorizontal: 20, paddingTop: 14, gap: 10 }}>
            {q.data.map((u) => (
              <View key={u.id} style={[styles.card, { backgroundColor: theme.card }]}>
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                    {dateLabel(u.usedOn)} · {USAGE_KIND_LABEL[u.kind]}
                  </Text>
                  {showName && (
                    <Text style={{ color: theme.text, fontSize: 15, fontWeight: '800' }} numberOfLines={1}>
                      {u.materialName}
                    </Text>
                  )}
                  <Text style={{ color: u.kind === 'USE' ? theme.text : theme.brand, fontSize: 15.5, fontWeight: '800' }}>{usageLine(u)}</Text>
                  {u.memo ? <Text style={{ color: theme.textMuted, fontSize: 12.5 }}>{u.memo}</Text> : null}
                </View>
                <TextButton color={theme.danger} onPress={() => setTarget(u)}>
                  되돌리기
                </TextButton>
              </View>
            ))}
          </View>
        )}
      </ScrollView>

      <ConfirmDialog
        visible={!!target}
        title="이 기록을 되돌릴까요?"
        description={
          target ? `${dateLabel(target.usedOn)} ${target.materialName} — ${usageLine(target)}을(를) 취소하고 수량을 원래대로 돌려요.` : undefined
        }
        confirmText="되돌리기"
        danger
        loading={undo.isPending}
        onConfirm={() => target && undo.mutate(target.id)}
        onClose={() => setTarget(null)}
      />
      <AppToast open={!!toast} text={toast} onClose={() => setToast('')} />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: 16, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
});
