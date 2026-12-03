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
import { siteMemoApi, type Material, type Usage } from '../../../api/site-memo';
import { qtyText } from '../../../lib/site-memo';
import { invalidateSiteMemo } from '../../../queries/site-memo-cache';
import { getErrorMessage } from '../../../lib/error';
import { useTheme } from '../../../lib/theme';
import { TE } from '../../../lib/toss-emoji';
import type { ToolsStackParamList } from '../../../navigation/ToolsStack';
import MaterialSheet from './MaterialSheet';
import UsageSheet from './UsageSheet';

export default function ZoneScreen() {
  const theme = useTheme();
  const nav = useNavigation<NativeStackNavigationProp<ToolsStackParamList>>();
  const { params } = useRoute<RouteProp<ToolsStackParamList, 'Zone'>>();
  const qc = useQueryClient();
  const zoneId = params.id;

  const [sheet, setSheet] = useState<{ open: boolean; material: Material | null }>({ open: false, material: null });
  const [usageTarget, setUsageTarget] = useState<Material | null>(null);
  const [usageOpen, setUsageOpen] = useState(false);
  const [undoId, setUndoId] = useState<number | null>(null);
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

  const undo = useMutation({
    mutationFn: (usageId: number) => siteMemoApi.undoUsage(usageId),
    onSuccess: async () => {
      setUndoId(null);
      await invalidateSiteMemo(qc);
      setToast('되돌렸어요');
    },
    onError: (e) => {
      setUndoId(null);
      setToast(getErrorMessage(e, '되돌리지 못했어요'));
    },
  });

  function onRecorded({ material, usage }: { material: Material; usage: Usage }, mode: 'USE' | 'RESTOCK') {
    const verb = mode === 'USE' ? '사용' : '입고';
    const done = mode === 'USE' && material.unused <= 0 ? ' · 다 썼어요' : '';
    setUndoId(usage.id);
    setToast(`${material.name} ${qtyText(usage.amount)}${material.unit} ${verb} 기록${done}`);
  }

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

  if (q.isLoading) return <View style={[styles.center, { backgroundColor: theme.bg }]}><Loader color={theme.brand} /></View>;
  if (q.isError || !q.data) return <QueryError onRetry={() => q.refetch()} />;

  const { zone, site, materials, siblings } = q.data;
  // 미사용이 남은 자재가 먼저, 다 쓴 것(미사용 0)은 맨 뒤로
  const shown = [...materials.filter((m) => m.unused > 0), ...materials.filter((m) => m.unused <= 0)];

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        {zone.memo ? <Text style={{ color: theme.textMuted, fontSize: 12.5, paddingHorizontal: 20, paddingTop: 12 }}>{zone.memo}</Text> : null}
        {materials.length > 0 && (
          <Pressable onPress={() => nav.navigate('SiteUsages', { zoneId, title: zone.name })} style={styles.historyLink}>
            <Text style={{ color: theme.brand, fontSize: 13.5, fontWeight: '700' }}>이 구역 사용 기록 보기 ›</Text>
          </Pressable>
        )}
        {shown.length === 0 ? (
          <EmptyState
            iconCode={TE.folder}
            title="자재를 등록해 보세요"
            desc={'들어온 자재를 처음 수량으로 등록해 두면\n쓸 때마다 차감해 남은 양을 알 수 있어요'}
          />
        ) : (
          <View style={{ paddingHorizontal: 20, paddingTop: 10, gap: 10 }}>
            {shown.map((m) => {
              const empty = m.unused <= 0;
              return (
                <Pressable
                  key={m.id}
                  onPress={() => {
                    setUsageTarget(m);
                    setUsageOpen(true);
                  }}
                  style={({ pressed }) => [styles.card, { backgroundColor: theme.card, opacity: pressed ? 0.75 : empty ? 0.55 : 1 }]}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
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
                      {[m.spec, m.memo].filter(Boolean).length > 0 && (
                        <Text style={{ color: theme.textMuted, fontSize: 12 }} numberOfLines={1}>
                          {[m.spec, m.memo].filter(Boolean).join(' · ')}
                        </Text>
                      )}
                    </View>
                  </View>
                  <View style={styles.cells}>
                    <View style={[styles.cell, { backgroundColor: theme.bg }]}>
                      <Text style={[styles.cellLabel, { color: theme.textMuted }]}>미사용</Text>
                      <Text style={[styles.cellValue, { color: empty ? theme.textMuted : theme.brand }]}>
                        {qtyText(m.unused)}
                        <Text style={styles.cellUnit}> {m.unit}</Text>
                      </Text>
                    </View>
                    <View style={[styles.cell, { backgroundColor: theme.bg }]}>
                      <Text style={[styles.cellLabel, { color: theme.textMuted }]}>사용</Text>
                      <Text style={[styles.cellValue, { color: theme.text }]}>
                        {qtyText(m.used)}
                        <Text style={styles.cellUnit}> {m.unit}</Text>
                      </Text>
                    </View>
                    <View style={[styles.cell, { backgroundColor: theme.bg }]}>
                      <Text style={[styles.cellLabel, { color: theme.textMuted }]}>총</Text>
                      <Text style={[styles.cellValue, { color: theme.text }]}>
                        {qtyText(m.total)}
                        <Text style={styles.cellUnit}> {m.unit}</Text>
                      </Text>
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>

      <View style={[styles.footer, { backgroundColor: theme.bg }]}>
        <Button display="full" size="big" onPress={() => setSheet({ open: true, material: null })}>
          + 자재 등록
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
        onRequestDelete={(m) => {
          setSheet({ open: false, material: null });
          setConfirm({ material: m });
        }}
      />

      <UsageSheet
        visible={usageOpen}
        onClose={() => setUsageOpen(false)}
        material={usageTarget}
        onRecorded={onRecorded}
        onEditInfo={(m) => {
          setUsageOpen(false);
          setSheet({ open: true, material: m });
        }}
        onShowHistory={(m) => {
          setUsageOpen(false);
          nav.navigate('SiteUsages', { materialId: m.id, title: m.name });
        }}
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
        description={confirm && confirm !== 'zone' ? `"${confirm.material.name}"와 사용 기록이 모두 지워지고 되돌릴 수 없어요.` : undefined}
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

      <AppToast
        open={!!toast}
        text={toast}
        onClose={() => {
          setToast('');
          setUndoId(null);
        }}
        actionText={undoId !== null ? '되돌리기' : undefined}
        onAction={undoId !== null ? () => undo.mutate(undoId) : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  historyLink: { paddingHorizontal: 20, paddingTop: 12 },
  card: { borderRadius: 16, padding: 12, gap: 10 },
  cells: { flexDirection: 'row', gap: 6 },
  cell: { flex: 1, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10 },
  cellLabel: { fontSize: 11.5, fontWeight: '600' },
  cellValue: { fontSize: 17, fontWeight: '800', marginTop: 2 },
  cellUnit: { fontSize: 11.5, fontWeight: '600' },
  thumb: { width: 56, height: 56, borderRadius: 10 },
  thumbCount: { position: 'absolute', right: 3, bottom: 3, backgroundColor: 'rgba(25,31,40,0.75)', borderRadius: 6, paddingHorizontal: 4 },
  footer: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 },
  label: { fontSize: 12.5, fontWeight: '600', marginBottom: 8 },
  input: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 13, fontSize: 16 },
  previewBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.9)', alignItems: 'center', justifyContent: 'center' },
});
