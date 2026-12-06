import { useLayoutEffect, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Button from '../../../components/ui/Button';
import TextButton from '../../../components/ui/TextButton';
import Loader from '../../../components/ui/Loader';
import QueryError from '../../../components/common/QueryError';
import ConfirmDialog from '../../../components/common/ConfirmDialog';
import AppToast from '../../../components/common/AppToast';
import { siteMemoApi, type Material, type Usage } from '../../../api/site-memo';
import { dateLabel, qtyText } from '../../../lib/site-memo';
import { invalidateSiteMemo } from '../../../queries/site-memo-cache';
import { getErrorMessage } from '../../../lib/error';
import { useTheme } from '../../../lib/theme';
import type { ToolsStackParamList } from '../../../navigation/ToolsStack';
import MaterialSheet from './MaterialSheet';
import UsageSheet from './UsageSheet';
import DistributeSheet from './DistributeSheet';
import { usageLine } from './UsageHistoryScreen';

/** 현장 자재 상세 — 칸별(현장 보관·구역) 남음과 사용, 최근 기록, 나누기·사용·입고 */
export default function MaterialDetailScreen() {
  const theme = useTheme();
  const nav = useNavigation<NativeStackNavigationProp<ToolsStackParamList>>();
  const { params } = useRoute<RouteProp<ToolsStackParamList, 'SiteMaterial'>>();
  const qc = useQueryClient();
  const id = params.id;

  const [editOpen, setEditOpen] = useState(false);
  const [usage, setUsage] = useState<{ open: boolean; mode: 'USE' | 'RESTOCK' }>({ open: false, mode: 'USE' });
  const [splitOpen, setSplitOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [undoIds, setUndoIds] = useState<number[]>([]);
  const [toast, setToast] = useState('');

  const q = useQuery({ queryKey: ['site-memo', 'material', id], queryFn: () => siteMemoApi.material(id) });
  const logsQ = useQuery({ queryKey: ['site-memo', 'usages', { materialId: id }, 5], queryFn: () => siteMemoApi.usages({ materialId: id }, 5) });

  useLayoutEffect(() => {
    nav.setOptions({
      title: q.data?.material.name ?? '',
      headerRight: () => (
        <TextButton color={theme.textMuted} onPress={() => setEditOpen(true)}>
          정보 수정
        </TextButton>
      ),
    });
  }, [nav, q.data, theme.textMuted]);

  const undo = useMutation({
    mutationFn: async (ids: number[]) => {
      // 나누기는 기록이 여러 줄일 수 있어 최신 것부터 되돌린다
      for (const u of [...ids].sort((a, b) => b - a)) await siteMemoApi.undoUsage(u);
    },
    onSuccess: async () => {
      setUndoIds([]);
      await invalidateSiteMemo(qc);
      setToast('되돌렸어요');
    },
    onError: (e) => {
      setUndoIds([]);
      setToast(getErrorMessage(e, '되돌리지 못했어요'));
    },
  });

  const del = useMutation({
    mutationFn: () => siteMemoApi.deleteMaterial(id),
    onSuccess: async () => {
      setConfirmDelete(false);
      await invalidateSiteMemo(qc);
      nav.goBack();
    },
    onError: (e) => {
      setConfirmDelete(false);
      setToast(getErrorMessage(e, '삭제하지 못했어요'));
    },
  });

  if (q.isLoading) return <View style={[styles.center, { backgroundColor: theme.bg }]}><Loader color={theme.brand} /></View>;
  if (q.isError || !q.data) return <QueryError onRetry={() => q.refetch()} />;

  const { material: m, site } = q.data;
  const unit = m.unit;

  function onRecorded({ material, usage: u }: { material: Material; usage: Usage }, mode: 'USE' | 'RESTOCK') {
    setUndoIds([u.id]);
    setToast(`${material.name} ${qtyText(u.amount)}${material.unit} ${mode === 'USE' ? '사용' : '입고'} 기록`);
  }

  const summaryCell = (label: string, value: number, color: string) => (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Text style={{ color: theme.textMuted, fontSize: 12 }}>{label}</Text>
      <Text style={{ color, fontSize: 21, fontWeight: '800', marginTop: 4 }}>{qtyText(value)}</Text>
    </View>
  );

  const slotRow = (key: string, name: string, sub: string, quantity: number | null, brand: boolean, onPress?: () => void, first = false) => (
    <Pressable
      key={key}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [
        styles.slotRow,
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
        { opacity: pressed ? 0.6 : 1 },
      ]}
    >
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ color: brand ? theme.brand : theme.text, fontSize: 14.5, fontWeight: '800' }} numberOfLines={1}>
          {name}
          {onPress ? '  ›' : ''}
        </Text>
        <Text style={{ color: theme.textMuted, fontSize: 12 }}>{sub}</Text>
      </View>
      <Text style={{ color: quantity === null ? theme.textMuted : theme.text, fontSize: 15.5, fontWeight: '800' }}>
        {quantity === null ? '—' : `남음 ${qtyText(quantity)}${unit}`}
      </Text>
    </Pressable>
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 24, gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {m.photos[0] ? (
            <Pressable onPress={() => setPreview(m.photos[0]!.url)}>
              <Image source={{ uri: m.photos[0].url }} style={styles.thumb} />
            </Pressable>
          ) : null}
          <Text style={{ color: theme.textMuted, fontSize: 12.5, flex: 1 }}>
            {[m.spec, `단위 ${unit}`, site.name].filter(Boolean).join(' · ')}
            {m.memo ? `\n${m.memo}` : ''}
          </Text>
        </View>

        <View style={[styles.card, { backgroundColor: theme.card, flexDirection: 'row', paddingVertical: 16 }]}>
          {summaryCell('총', m.total, theme.text)}
          {summaryCell('현장 보관', m.storage, theme.brand)}
          {summaryCell('구역 배정', m.assigned, theme.text)}
          {summaryCell('사용', m.used, theme.text)}
        </View>

        <Text style={[styles.section, { color: theme.text }]}>칸별 수량</Text>
        <View style={[styles.card, { backgroundColor: theme.card, paddingVertical: 4 }]}>
          {slotRow('storage', '현장 보관', `구역 미배정 · 사용 ${qtyText(m.storageUsed)}`, m.storage, true, undefined, true)}
          {m.slots.map((s) =>
            slotRow(
              String(s.zoneId),
              s.zoneName,
              s.quantity > 0 || s.used > 0 ? `배정 ${qtyText(s.quantity + s.used)} · 사용 ${qtyText(s.used)}` : '아직 안 나눔',
              s.quantity > 0 || s.used > 0 ? s.quantity : null,
              false,
              () => nav.navigate('Zone', { id: s.zoneId }),
            ),
          )}
        </View>
        {m.slots.length === 0 && (
          <Text style={{ color: theme.textMuted, fontSize: 12.5 }}>구역이 없어요. 현장 화면의 구역 탭에서 구역을 추가하면 나눌 수 있어요.</Text>
        )}

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
          <Text style={[styles.section, { color: theme.text }]}>최근 기록</Text>
          <TextButton onPress={() => nav.navigate('SiteUsages', { materialId: id, title: m.name })}>전체 보기</TextButton>
        </View>
        <View style={[styles.card, { backgroundColor: theme.card, paddingVertical: 6 }]}>
          {(logsQ.data ?? []).length === 0 ? (
            <Text style={{ color: theme.textMuted, fontSize: 13, paddingVertical: 10 }}>아직 기록이 없어요</Text>
          ) : (
            (logsQ.data ?? []).map((u, i) => (
              <View key={u.id} style={[styles.logRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}>
                <Text style={{ color: theme.textMuted, fontSize: 12.5, width: 58 }}>{dateLabel(u.usedOn)}</Text>
                <Text style={{ color: theme.text, fontSize: 13.5, flex: 1 }} numberOfLines={2}>
                  {usageLine(u)}
                </Text>
              </View>
            ))
          )}
        </View>
      </ScrollView>

      <View style={[styles.footer, { backgroundColor: theme.bg }]}>
        <View style={{ flex: 2 }}>
          <Button display="full" size="big" disabled={m.slots.length === 0} onPress={() => setSplitOpen(true)}>
            구역에 나누기
          </Button>
        </View>
        <View style={{ flex: 1 }}>
          <Button display="full" size="big" style="weak" onPress={() => setUsage({ open: true, mode: 'USE' })}>
            사용
          </Button>
        </View>
        <View style={{ flex: 1 }}>
          <Button display="full" size="big" style="weak" onPress={() => setUsage({ open: true, mode: 'RESTOCK' })}>
            입고
          </Button>
        </View>
      </View>

      <MaterialSheet
        visible={editOpen}
        onClose={() => setEditOpen(false)}
        siteId={site.id}
        siteName={site.name}
        workType={site.workType}
        material={m}
        onToast={setToast}
        onRequestDelete={() => {
          setEditOpen(false);
          setConfirmDelete(true);
        }}
      />
      <UsageSheet
        visible={usage.open}
        onClose={() => setUsage((u) => ({ ...u, open: false }))}
        material={m}
        initialMode={usage.mode}
        onRecorded={onRecorded}
      />
      <DistributeSheet
        visible={splitOpen}
        onClose={() => setSplitOpen(false)}
        material={m}
        onDone={({ usages }) => {
          setUndoIds(usages.map((u) => u.id));
          setToast(`${usages.length}건 나눴어요`);
        }}
      />

      <ConfirmDialog
        visible={confirmDelete}
        title="자재를 삭제할까요?"
        description={`"${m.name}"의 모든 칸 수량과 기록이 지워지고 되돌릴 수 없어요.`}
        confirmText="삭제"
        danger
        loading={del.isPending}
        onConfirm={() => del.mutate()}
        onClose={() => setConfirmDelete(false)}
      />

      <Modal visible={!!preview} transparent animationType="fade" onRequestClose={() => setPreview(null)}>
        <Pressable style={styles.previewBackdrop} onPress={() => setPreview(null)}>
          {preview ? <Image source={{ uri: preview }} style={{ width: '100%', height: '80%' }} resizeMode="contain" /> : null}
        </Pressable>
      </Modal>

      <AppToast
        open={!!toast}
        text={toast}
        onClose={() => {
          setToast('');
          setUndoIds([]);
        }}
        actionText={undoIds.length > 0 ? '되돌리기' : undefined}
        onAction={undoIds.length > 0 ? () => undo.mutate(undoIds) : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: 16, paddingHorizontal: 16 },
  section: { fontSize: 16, fontWeight: '800', marginTop: 4 },
  slotRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  logRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
  thumb: { width: 56, height: 56, borderRadius: 10 },
  footer: { flexDirection: 'row', gap: 8, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 },
  previewBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.9)', alignItems: 'center', justifyContent: 'center' },
});
