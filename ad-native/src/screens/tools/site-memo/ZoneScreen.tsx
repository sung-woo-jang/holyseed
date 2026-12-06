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
import UsageSheet from './UsageSheet';
import DistributeSheet from './DistributeSheet';

/** 구역 화면 — 이 구역에 나눈 자재(배정·사용·남음), 행마다 사용, 현장 보관에서 가져오기 */
export default function ZoneScreen() {
  const theme = useTheme();
  const nav = useNavigation<NativeStackNavigationProp<ToolsStackParamList>>();
  const { params } = useRoute<RouteProp<ToolsStackParamList, 'Zone'>>();
  const qc = useQueryClient();
  const zoneId = params.id;

  const [usageTarget, setUsageTarget] = useState<Material | null>(null);
  const [usageOpen, setUsageOpen] = useState(false);
  const [pickOpen, setPickOpen] = useState(false);
  const [pullTarget, setPullTarget] = useState<Material | null>(null);
  const [pullOpen, setPullOpen] = useState(false);
  const [undoIds, setUndoIds] = useState<number[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editMemo, setEditMemo] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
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
    mutationFn: async (ids: number[]) => {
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

  function onRecorded({ material, usage }: { material: Material; usage: Usage }, mode: 'USE' | 'RESTOCK') {
    setUndoIds([usage.id]);
    setToast(`${material.name} ${qtyText(usage.amount)}${material.unit} ${mode === 'USE' ? '사용' : '입고'} 기록`);
  }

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
      setConfirmDelete(false);
      setSettingsOpen(false);
      await invalidateSiteMemo(qc);
      nav.goBack();
    },
    onError: (e) => {
      setConfirmDelete(false);
      setError(getErrorMessage(e, '삭제하지 못했어요'));
    },
  });

  if (q.isLoading) return <View style={[styles.center, { backgroundColor: theme.bg }]}><Loader color={theme.brand} /></View>;
  if (q.isError || !q.data) return <QueryError onRetry={() => q.refetch()} />;

  const { zone, items, available } = q.data;
  // 남은 자재가 먼저, 다 쓴 것은 맨 뒤로
  const shown = [...items.filter((m) => m.quantity > 0), ...items.filter((m) => m.quantity <= 0)];
  const notHere = available.filter((a) => !items.some((i) => i.id === a.id));

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        {zone.memo ? <Text style={{ color: theme.textMuted, fontSize: 12.5, paddingHorizontal: 20, paddingTop: 12 }}>{zone.memo}</Text> : null}

        <View style={{ paddingHorizontal: 20, paddingTop: 12 }}>
          <Pressable
            disabled={available.length === 0}
            onPress={() => setPickOpen(true)}
            style={({ pressed }) => [styles.pullBtn, { backgroundColor: theme.brandSoft, opacity: available.length === 0 ? 0.5 : pressed ? 0.7 : 1 }]}
          >
            <Text style={{ color: theme.brand, fontSize: 14.5, fontWeight: '800' }}>↓  현장 보관에서 가져오기</Text>
            <Text style={{ color: theme.textMuted, fontSize: 11.5, marginTop: 2 }}>
              {available.length === 0 ? '현장 보관에 남은 자재가 없어요' : `보관 중 ${available.length}종`}
            </Text>
          </Pressable>
        </View>

        {items.length > 0 && (
          <Pressable onPress={() => nav.navigate('SiteUsages', { zoneId, title: zone.name })} style={styles.historyLink}>
            <Text style={{ color: theme.brand, fontSize: 13.5, fontWeight: '700' }}>이 구역 기록 보기 ›</Text>
          </Pressable>
        )}

        {shown.length === 0 ? (
          <EmptyState
            iconCode={TE.folder}
            title="아직 나눈 자재가 없어요"
            desc={'자재는 현장에 등록하고\n현장 보관에서 이 구역으로 가져와요'}
          />
        ) : (
          <View style={{ paddingHorizontal: 20, paddingTop: 10, gap: 10 }}>
            {shown.map((m) => {
              const empty = m.quantity <= 0;
              const ratio = m.allotted > 0 ? m.quantity / m.allotted : 0;
              return (
                <Pressable
                  key={m.id}
                  onPress={() => nav.navigate('SiteMaterial', { id: m.id })}
                  style={({ pressed }) => [styles.card, { backgroundColor: theme.card, opacity: pressed ? 0.75 : empty ? 0.55 : 1 }]}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    {m.photos[0] ? (
                      <Pressable onPress={() => setPreview(m.photos[0]!.url)}>
                        <Image source={{ uri: m.photos[0].url }} style={styles.thumb} />
                      </Pressable>
                    ) : null}
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text style={{ color: theme.text, fontSize: 15.5, fontWeight: '800' }} numberOfLines={1}>
                        {m.name}
                      </Text>
                      {m.spec ? <Text style={{ color: theme.textMuted, fontSize: 12 }}>{m.spec}</Text> : null}
                    </View>
                    <Text style={{ color: empty ? theme.textMuted : theme.text, fontSize: 16, fontWeight: '800' }}>
                      남음 {qtyText(m.quantity)}
                      {m.unit}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 10 }}>
                    <Text style={{ color: theme.textMuted, fontSize: 12.5, flex: 1 }}>
                      배정 {qtyText(m.allotted)} · 사용 {qtyText(m.zoneUsed)}
                    </Text>
                    <View style={{ width: 72 }}>
                      <Button
                        display="full"
                        size="small"
                        disabled={empty}
                        onPress={() => {
                          setUsageTarget(m);
                          setUsageOpen(true);
                        }}
                      >
                        사용
                      </Button>
                    </View>
                  </View>
                  <View style={[styles.bar, { backgroundColor: theme.bg }]}>
                    <View style={{ width: `${Math.round(ratio * 100)}%`, backgroundColor: theme.brand }} />
                  </View>
                </Pressable>
              );
            })}
            {notHere.length > 0 && (
              <View style={[styles.hint, { borderColor: theme.border }]}>
                <Text style={{ color: theme.textMuted, fontSize: 12.5, textAlign: 'center', lineHeight: 18 }}>
                  {notHere.map((a) => a.name).join(', ')}은(는) 아직 현장 보관에만 있어요{'\n'}가져오기로 나눌 수 있어요
                </Text>
              </View>
            )}
          </View>
        )}
      </ScrollView>

      <UsageSheet
        visible={usageOpen}
        onClose={() => setUsageOpen(false)}
        material={usageTarget}
        initialZoneId={zoneId}
        initialMode="USE"
        onRecorded={onRecorded}
        onShowHistory={(m) => {
          setUsageOpen(false);
          nav.navigate('SiteUsages', { materialId: m.id, title: m.name });
        }}
      />

      <SheetModal visible={pickOpen} onClose={() => setPickOpen(false)} header={`${zone.name}으로 가져올 자재`}>
        <View style={{ gap: 8 }}>
          {available.map((a) => (
            <Pressable
              key={a.id}
              onPress={() => {
                setPickOpen(false);
                setPullTarget(a);
                setPullOpen(true);
              }}
              style={({ pressed }) => [styles.pickRow, { backgroundColor: theme.bg, opacity: pressed ? 0.7 : 1 }]}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontSize: 15, fontWeight: '800' }} numberOfLines={1}>
                  {a.name}
                </Text>
                {a.spec ? <Text style={{ color: theme.textMuted, fontSize: 12 }}>{a.spec}</Text> : null}
              </View>
              <Text style={{ color: theme.brand, fontSize: 14.5, fontWeight: '800' }}>
                보관 {qtyText(a.storage)}
                {a.unit} ›
              </Text>
            </Pressable>
          ))}
        </View>
      </SheetModal>

      <DistributeSheet
        visible={pullOpen}
        onClose={() => setPullOpen(false)}
        material={pullTarget}
        onlyZoneId={zoneId}
        onDone={({ material, usages }) => {
          setUndoIds(usages.map((u) => u.id));
          setToast(`${material.name} 가져왔어요`);
        }}
      />

      <SheetModal
        visible={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        header="구역 설정"
        cta={
          <View style={{ gap: 8 }}>
            {error ? <Text style={{ color: theme.danger, fontSize: 12.5, textAlign: 'center' }}>{error}</Text> : null}
            <Button
              display="full"
              size="big"
              loading={saveZone.isPending}
              disabled={!editName.trim()}
              onPress={() => {
                setError('');
                saveZone.mutate();
              }}
            >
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
          <Button display="full" size="medium" type="danger" style="weak" onPress={() => setConfirmDelete(true)}>
            구역 삭제
          </Button>
        </View>
      </SheetModal>

      <ConfirmDialog
        visible={confirmDelete}
        title="구역을 삭제할까요?"
        description="이 구역에 남은 자재는 현장 보관으로 돌아가요. 이 구역에서 쓴 양은 사용량으로 그대로 남아요."
        confirmText="삭제"
        danger
        loading={delZone.isPending}
        onConfirm={() => delZone.mutate()}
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
  pullBtn: { borderRadius: 14, paddingVertical: 12, alignItems: 'center' },
  historyLink: { paddingHorizontal: 20, paddingTop: 12 },
  card: { borderRadius: 16, padding: 14 },
  bar: { height: 6, borderRadius: 3, overflow: 'hidden', marginTop: 10 },
  thumb: { width: 48, height: 48, borderRadius: 10 },
  hint: { borderRadius: 16, borderWidth: 1, borderStyle: 'dashed', padding: 14 },
  pickRow: { borderRadius: 12, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
  label: { fontSize: 12.5, fontWeight: '600', marginBottom: 8 },
  input: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 13, fontSize: 16 },
  previewBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.9)', alignItems: 'center', justifyContent: 'center' },
});
