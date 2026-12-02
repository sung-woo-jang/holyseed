import { useLayoutEffect, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Button from '../../../components/ui/Button';
import TextButton from '../../../components/ui/TextButton';
import Loader from '../../../components/ui/Loader';
import EmptyState from '../../../components/common/EmptyState';
import QueryError from '../../../components/common/QueryError';
import ConfirmDialog from '../../../components/common/ConfirmDialog';
import AppToast from '../../../components/common/AppToast';
import SheetModal from '../../../components/sheets/SheetModal';
import { siteMemoApi, type Material, type MaterialStatus } from '../../../api/site-memo';
import { STATUS_COLOR, STATUS_LABEL, STATUS_ORDER, qtyText, timeLabel } from '../../../lib/site-memo';
import { invalidateSiteMemo } from '../../../queries/site-memo-cache';
import { getErrorMessage } from '../../../lib/error';
import { useTheme } from '../../../lib/theme';
import { TE } from '../../../lib/toss-emoji';
import type { ToolsStackParamList } from '../../../navigation/ToolsStack';
import StatusBadge from './StatusBadge';
import MaterialSheet from './MaterialSheet';

export default function ZoneScreen() {
  const theme = useTheme();
  const nav = useNavigation<NativeStackNavigationProp<ToolsStackParamList>>();
  const { params } = useRoute<RouteProp<ToolsStackParamList, 'Zone'>>();
  const qc = useQueryClient();
  const zoneId = params.id;

  const [filter, setFilter] = useState<MaterialStatus | 'ALL'>('ALL');
  const [sheet, setSheet] = useState<{ open: boolean; material: Material | null }>({ open: false, material: null });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editMemo, setEditMemo] = useState('');
  const [confirm, setConfirm] = useState<'zone' | { material: Material } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');

  const q = useQuery({ queryKey: ['site-memo', 'zone', zoneId], queryFn: () => siteMemoApi.zone(zoneId) });

  useLayoutEffect(() => {
    nav.setOptions({
      title: q.data?.zone.name ?? '',
      headerRight: () => (
        <TextButton
          color={theme.textMuted}
          onPress={() => {
            if (!q.data) return;
            setEditName(q.data.zone.name);
            setEditMemo(q.data.zone.memo ?? '');
            setError('');
            setSettingsOpen(true);
          }}
        >
          구역 설정
        </TextButton>
      ),
    });
  }, [nav, q.data, theme.textMuted]);

  const patch = useMutation({
    mutationFn: ({ id, quantity }: { id: number; quantity: number }) => siteMemoApi.updateMaterial(id, { quantity }),
    onSuccess: () => invalidateSiteMemo(qc),
    onError: (e) => setToast(getErrorMessage(e, '수량을 바꾸지 못했어요')),
  });

  const delMaterial = useMutation({
    mutationFn: (id: number) => siteMemoApi.deleteMaterial(id),
    onSuccess: async () => {
      setConfirm(null);
      await invalidateSiteMemo(qc);
    },
    onError: (e) => {
      setConfirm(null);
      setToast(getErrorMessage(e, '삭제하지 못했어요'));
    },
  });

  const saveZone = useMutation({
    mutationFn: () => siteMemoApi.updateZone(zoneId, { name: editName.trim(), memo: editMemo.trim() || null }),
    onSuccess: async () => {
      await invalidateSiteMemo(qc);
      setSettingsOpen(false);
    },
    onError: (e) => setError(getErrorMessage(e, '저장하지 못했어요')),
  });

  const delZone = useMutation({
    mutationFn: () => siteMemoApi.deleteZone(zoneId),
    onSuccess: async () => {
      setConfirm(null);
      setSettingsOpen(false);
      await invalidateSiteMemo(qc);
      nav.goBack();
    },
    onError: (e) => {
      setConfirm(null);
      setError(getErrorMessage(e, '삭제하지 못했어요'));
    },
  });

  function step(m: Material, delta: number) {
    const next = Math.max(0, Math.round((m.quantity + delta) * 100) / 100);
    if (next <= 0) {
      setConfirm({ material: m });
      return;
    }
    patch.mutate({ id: m.id, quantity: next });
  }

  if (q.isLoading) return <View style={[styles.center, { backgroundColor: theme.bg }]}><Loader color={theme.brand} /></View>;
  if (q.isError || !q.data) return <QueryError onRetry={() => q.refetch()} />;

  const { zone, site, materials, siblings } = q.data;
  const counts: Record<MaterialStatus, number> = { NEW: 0, IN_USE: 0, LEFTOVER: 0, DAMAGED: 0 };
  materials.forEach((m) => (counts[m.status] += 1));
  const shown = filter === 'ALL' ? materials : materials.filter((m) => m.status === filter);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
          {(['ALL', ...STATUS_ORDER] as const).map((f) => {
            const on = filter === f;
            const label = f === 'ALL' ? `전체 ${materials.length}` : `${STATUS_LABEL[f]} ${counts[f]}`;
            return (
              <Pressable
                key={f}
                onPress={() => setFilter(f)}
                style={[styles.filterChip, { backgroundColor: on ? theme.text : theme.card }]}
              >
                <Text style={{ color: on ? theme.card : f === 'DAMAGED' && counts.DAMAGED > 0 ? STATUS_COLOR.DAMAGED.fg : theme.text, fontSize: 13.5, fontWeight: '700' }}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        {zone.memo ? <Text style={{ color: theme.textMuted, fontSize: 12.5, paddingHorizontal: 20, paddingTop: 4 }}>{zone.memo}</Text> : null}
        {shown.length === 0 ? (
          <EmptyState
            iconCode={TE.folder}
            title={materials.length === 0 ? '자재를 추가해 보세요' : '해당 상태의 자재가 없어요'}
            desc={materials.length === 0 ? '아래 "+ 자재 추가"를 눌러 고르면 돼요' : undefined}
          />
        ) : (
          <View style={{ paddingHorizontal: 20, paddingTop: 10, gap: 10 }}>
            {shown.map((m) => (
              <Pressable
                key={m.id}
                onPress={() => setSheet({ open: true, material: m })}
                style={({ pressed }) => [styles.card, { backgroundColor: theme.card, opacity: pressed ? 0.75 : 1 }]}
              >
                {m.photos[0] ? (
                  <Pressable onPress={() => setPreview(m.photos[0]!.url)}>
                    <Image source={{ uri: m.photos[0].url }} style={styles.thumb} />
                    {m.photos.length > 1 && (
                      <View style={styles.thumbCount}>
                        <Text style={{ color: '#fff', fontSize: 10, fontWeight: '800' }}>+{m.photos.length - 1}</Text>
                      </View>
                    )}
                  </Pressable>
                ) : (
                  <View style={[styles.thumb, { backgroundColor: theme.bg, alignItems: 'center', justifyContent: 'center' }]}>
                    <Text style={{ color: theme.textMuted, fontSize: 11 }}>사진</Text>
                  </View>
                )}
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={{ color: theme.text, fontSize: 15.5, fontWeight: '800' }} numberOfLines={1}>{m.name}</Text>
                  <Text style={{ color: theme.textMuted, fontSize: 12 }} numberOfLines={1}>
                    {[m.spec, m.memo, timeLabel(m.updatedAt)].filter(Boolean).join(' · ')}
                  </Text>
                  <StatusBadge status={m.status} />
                </View>
                <View style={{ alignItems: 'center' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Pressable onPress={() => step(m, -1)} hitSlop={6} style={[styles.miniBtn, { backgroundColor: theme.bg }]}>
                      <Text style={{ color: theme.text, fontSize: 22, fontWeight: '700', lineHeight: 26 }}>−</Text>
                    </Pressable>
                    <Text style={{ color: theme.text, fontSize: 19, fontWeight: '800', minWidth: 30, textAlign: 'center' }}>{qtyText(m.quantity)}</Text>
                    <Pressable onPress={() => step(m, 1)} hitSlop={6} style={[styles.miniBtn, { backgroundColor: theme.bg }]}>
                      <Text style={{ color: theme.text, fontSize: 22, fontWeight: '700', lineHeight: 26 }}>+</Text>
                    </Pressable>
                  </View>
                  <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 2 }}>{m.unit}</Text>
                </View>
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>

      <View style={[styles.footer, { backgroundColor: theme.bg }]}>
        <Button display="full" size="big" onPress={() => setSheet({ open: true, material: null })}>
          + 자재 추가
        </Button>
      </View>

      <MaterialSheet
        visible={sheet.open}
        onClose={() => setSheet({ open: false, material: null })}
        zoneId={zoneId}
        zoneName={zone.name}
        workType={site.workType}
        siblings={siblings}
        material={sheet.material}
        onToast={setToast}
      />

      <SheetModal
        visible={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        header="구역 설정"
        cta={
          <View style={{ gap: 8 }}>
            {error ? <Text style={{ color: theme.danger, fontSize: 12.5, textAlign: 'center' }}>{error}</Text> : null}
            <Button display="full" size="big" loading={saveZone.isPending} disabled={!editName.trim()} onPress={() => { setError(''); saveZone.mutate(); }}>
              저장
            </Button>
          </View>
        }
      >
        <Text style={[styles.label, { color: theme.textMuted }]}>구역 이름</Text>
        <TextInput style={[styles.input, { backgroundColor: theme.bg, color: theme.text }]} value={editName} onChangeText={setEditName} maxLength={100} />
        <Text style={[styles.label, { color: theme.textMuted, marginTop: 16 }]}>구역 메모</Text>
        <TextInput
          style={[styles.input, { backgroundColor: theme.bg, color: theme.text, minHeight: 72, textAlignVertical: 'top' }]}
          value={editMemo}
          onChangeText={setEditMemo}
          placeholder="예: 계단실 옆, 물 고임 있음"
          placeholderTextColor={theme.textMuted}
          multiline
          maxLength={2000}
        />
        <View style={{ marginTop: 20 }}>
          <Button display="full" size="medium" type="danger" style="weak" onPress={() => setConfirm('zone')}>
            구역 삭제
          </Button>
        </View>
      </SheetModal>

      <ConfirmDialog
        visible={confirm === 'zone'}
        title="구역을 삭제할까요?"
        description="이 구역의 자재 기록이 모두 지워지고 되돌릴 수 없어요."
        confirmText="삭제"
        danger
        loading={delZone.isPending}
        onConfirm={() => delZone.mutate()}
        onClose={() => setConfirm(null)}
      />
      <ConfirmDialog
        visible={!!confirm && confirm !== 'zone'}
        title="삭제할까요?"
        description={confirm && confirm !== 'zone' ? `수량이 0이 되었어요. "${confirm.material.name}" 기록을 삭제할까요?` : undefined}
        confirmText="삭제"
        danger
        loading={delMaterial.isPending}
        onConfirm={() => confirm && confirm !== 'zone' && delMaterial.mutate(confirm.material.id)}
        onClose={() => setConfirm(null)}
      />

      <Modal visible={!!preview} transparent animationType="fade" onRequestClose={() => setPreview(null)}>
        <Pressable style={styles.previewBackdrop} onPress={() => setPreview(null)}>
          {preview ? <Image source={{ uri: preview }} style={{ width: '100%', height: '80%' }} resizeMode="contain" /> : null}
        </Pressable>
      </Modal>

      <AppToast open={!!toast} text={toast} onClose={() => setToast('')} />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  filterRow: { paddingHorizontal: 20, paddingVertical: 12, gap: 8 },
  filterChip: { paddingHorizontal: 14, height: 38, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: 16, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  thumb: { width: 56, height: 56, borderRadius: 10 },
  thumbCount: { position: 'absolute', right: 3, bottom: 3, backgroundColor: 'rgba(25,31,40,0.75)', borderRadius: 6, paddingHorizontal: 4 },
  miniBtn: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  footer: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 },
  label: { fontSize: 12.5, fontWeight: '600', marginBottom: 8 },
  input: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 13, fontSize: 16 },
  previewBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.9)', alignItems: 'center', justifyContent: 'center' },
});
