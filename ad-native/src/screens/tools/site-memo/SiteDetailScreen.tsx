import { useLayoutEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Button from '../../../components/ui/Button';
import TextButton from '../../../components/ui/TextButton';
import Badge from '../../../components/ui/Badge';
import Loader from '../../../components/ui/Loader';
import EmptyState from '../../../components/common/EmptyState';
import QueryError from '../../../components/common/QueryError';
import ConfirmDialog from '../../../components/common/ConfirmDialog';
import SheetModal from '../../../components/sheets/SheetModal';
import Segmented from '../../../components/common/Segmented';
import { siteMemoApi, type Material, type SiteWorkType } from '../../../api/site-memo';
import { WORK_TYPES, WORK_TYPE_LABEL, qtyText } from '../../../lib/site-memo';
import { invalidateSiteMemo } from '../../../queries/site-memo-cache';
import { getErrorMessage } from '../../../lib/error';
import { useTheme } from '../../../lib/theme';
import { TE } from '../../../lib/toss-emoji';
import type { ToolsStackParamList } from '../../../navigation/ToolsStack';
import MaterialSheet from './MaterialSheet';

type Tab = 'material' | 'zone';

export default function SiteDetailScreen() {
  const theme = useTheme();
  const nav = useNavigation<NativeStackNavigationProp<ToolsStackParamList>>();
  const { params } = useRoute<RouteProp<ToolsStackParamList, 'SiteDetail'>>();
  const qc = useQueryClient();
  const siteId = params.id;

  const [tab, setTab] = useState<Tab>('material');
  const [addOpen, setAddOpen] = useState(false);
  const [zoneName, setZoneName] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editName, setEditName] = useState('');
  const [editType, setEditType] = useState<SiteWorkType>('ROOF');
  const [editAddr, setEditAddr] = useState('');
  const [error, setError] = useState('');

  const q = useQuery({ queryKey: ['site-memo', 'site', siteId], queryFn: () => siteMemoApi.site(siteId) });

  useLayoutEffect(() => {
    nav.setOptions({
      title: q.data?.site.name ?? '',
      headerRight: () => (
        <View style={{ flexDirection: 'row', gap: 16 }}>
          <TextButton onPress={() => nav.navigate('SiteSummary', { id: siteId })}>요약</TextButton>
          <TextButton color={theme.textMuted} onPress={openSettings}>설정</TextButton>
        </View>
      ),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav, q.data, siteId, theme.textMuted]);

  function openSettings() {
    if (!q.data) return;
    setEditName(q.data.site.name);
    setEditType(q.data.site.workType);
    setEditAddr(q.data.site.address ?? '');
    setError('');
    setSettingsOpen(true);
  }

  const addZone = useMutation({
    mutationFn: (name: string) => siteMemoApi.createZone(siteId, name),
    onSuccess: async () => {
      setZoneName('');
      await invalidateSiteMemo(qc);
    },
    onError: (e) => setError(getErrorMessage(e, '구역을 추가하지 못했어요')),
  });

  const saveSite = useMutation({
    mutationFn: () => siteMemoApi.updateSite(siteId, { name: editName.trim(), workType: editType, address: editAddr.trim() || null }),
    onSuccess: async () => {
      await invalidateSiteMemo(qc);
      setSettingsOpen(false);
    },
    onError: (e) => setError(getErrorMessage(e, '저장하지 못했어요')),
  });

  const toggleDone = useMutation({
    mutationFn: (done: boolean) => siteMemoApi.updateSite(siteId, { status: done ? 'DONE' : 'ACTIVE' }),
    onSuccess: async () => {
      await invalidateSiteMemo(qc);
      setSettingsOpen(false);
    },
  });

  const del = useMutation({
    mutationFn: () => siteMemoApi.deleteSite(siteId),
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

  function submitZone() {
    const n = zoneName.trim();
    if (!n || addZone.isPending) return;
    setError('');
    addZone.mutate(n);
  }

  if (q.isLoading) return <View style={[styles.center, { backgroundColor: theme.bg }]}><Loader color={theme.brand} /></View>;
  if (q.isError || !q.data) return <QueryError onRetry={() => q.refetch()} />;

  const { site, zones, materials, storageItems } = q.data;
  const isDone = site.status === 'DONE';
  const tabLabels = [`자재 ${materials.length}`, `구역 ${zones.length}`];

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
        <View style={{ paddingHorizontal: 20, paddingTop: 12, flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Badge type="blue" badgeStyle="weak" size="small">{WORK_TYPE_LABEL[site.workType]}</Badge>
          {isDone && <Badge type="elephant" badgeStyle="weak" size="small">완료</Badge>}
          {site.address ? <Text style={{ color: theme.textMuted, fontSize: 12.5 }}>{site.address}</Text> : null}
        </View>

        <View style={{ paddingHorizontal: 20, paddingTop: 14 }}>
          <Segmented
            options={tabLabels}
            value={tab === 'material' ? tabLabels[0]! : tabLabels[1]!}
            onChange={(v) => setTab(v === tabLabels[0] ? 'material' : 'zone')}
          />
        </View>

        {tab === 'material' ? (
          materials.length === 0 ? (
            <EmptyState
              iconCode={TE.folder}
              title="현장 자재를 등록해 보세요"
              desc={'들어온 자재를 현장에 한 번 등록하고\n구역에 나눠 쓰면 남은 양을 알 수 있어요'}
            />
          ) : (
            <View style={{ paddingHorizontal: 20, paddingTop: 14, gap: 10 }}>
              {materials.map((m) => (
                <MaterialCard key={m.id} m={m} onPress={() => nav.navigate('SiteMaterial', { id: m.id })} />
              ))}
              <View style={{ flexDirection: 'row', gap: 14, paddingHorizontal: 4, marginTop: 2 }}>
                <Legend color={theme.brand} label="구역 배정" />
                <Legend color={BAR_STORAGE} label="현장 보관" />
                <Legend color={BAR_USED} label="사용" />
              </View>
            </View>
          )
        ) : (
          <View style={{ paddingHorizontal: 20, paddingTop: 14, gap: 10 }}>
            <View style={[styles.card, { backgroundColor: theme.brandSoft }]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ color: theme.brand, fontSize: 16, fontWeight: '800' }}>현장 보관</Text>
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>구역 미배정</Text>
              </View>
              <Text style={{ color: theme.text, fontSize: 13, marginTop: 6, lineHeight: 19 }}>
                {storageItems.length === 0 ? '보관 중인 자재가 없어요' : storageItems.map((i) => `${i.name} ${qtyText(i.quantity)}${i.unit}`).join(' · ')}
              </Text>
              <Text style={{ color: theme.textMuted, fontSize: 11.5, marginTop: 4 }}>여기서도 바로 사용 기록할 수 있어요 (자재 화면 → 사용)</Text>
            </View>
            {zones.length === 0 ? (
              <EmptyState iconCode={TE.folder} title="구역이 없어요" desc={'아래에 구역 이름을 적어 추가하세요\n(예: 옥상 A, B1 주차장 1구역)'} />
            ) : (
              zones.map((z) => {
                const left = z.items.filter((i) => i.quantity > 0);
                return (
                  <Pressable
                    key={z.id}
                    onPress={() => nav.navigate('Zone', { id: z.id })}
                    style={({ pressed }) => [styles.card, { backgroundColor: theme.card, opacity: pressed ? 0.7 : 1 }]}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={{ color: theme.text, fontSize: 16, fontWeight: '800', flex: 1 }} numberOfLines={1}>
                        {z.name}
                      </Text>
                      <Text style={{ color: theme.textMuted, fontSize: 12 }}>{z.items.length > 0 ? `자재 ${z.items.length}종  ›` : '›'}</Text>
                    </View>
                    <Text style={{ color: left.length ? theme.text : theme.textMuted, fontSize: 13, marginTop: 6, lineHeight: 19 }}>
                      {z.items.length === 0
                        ? '아직 나눈 자재가 없어요'
                        : left.length === 0
                          ? '나눈 자재를 다 썼어요'
                          : left.map((i) => `${i.name} ${qtyText(i.quantity)}${i.unit}`).join(' · ')}
                    </Text>
                  </Pressable>
                );
              })
            )}
          </View>
        )}
        {error && !settingsOpen ? <Text style={{ color: theme.danger, fontSize: 12.5, textAlign: 'center', marginTop: 12 }}>{error}</Text> : null}
      </ScrollView>

      {tab === 'material' ? (
        <View style={[styles.footer, { backgroundColor: theme.bg }]}>
          <View style={{ flex: 1 }}>
            <Button display="full" size="big" onPress={() => setAddOpen(true)}>
              + 자재 등록
            </Button>
          </View>
        </View>
      ) : (
      <View style={[styles.footer, { backgroundColor: theme.bg }]}>
        <TextInput
          style={[styles.zoneInput, { backgroundColor: theme.card, color: theme.text }]}
          value={zoneName}
          onChangeText={setZoneName}
          placeholder="구역 이름 (예: 옥상 C)"
          placeholderTextColor={theme.textMuted}
          returnKeyType="done"
          onSubmitEditing={submitZone}
          blurOnSubmit={false}
          maxLength={100}
        />
        <View style={{ width: 84 }}>
          <Button display="full" size="big" loading={addZone.isPending} disabled={!zoneName.trim()} onPress={submitZone}>
            추가
          </Button>
        </View>
      </View>
      )}

      <MaterialSheet
        visible={addOpen}
        onClose={() => setAddOpen(false)}
        siteId={siteId}
        siteName={site.name}
        workType={site.workType}
        onToast={() => undefined}
      />

      <SheetModal
        visible={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        header="현장 설정"
        cta={
          <View style={{ gap: 8 }}>
            {error ? <Text style={{ color: theme.danger, fontSize: 12.5, textAlign: 'center' }}>{error}</Text> : null}
            <Button
              display="full"
              size="big"
              loading={saveSite.isPending}
              disabled={!editName.trim()}
              onPress={() => {
                setError('');
                saveSite.mutate();
              }}
            >
              저장
            </Button>
          </View>
        }
      >
        <Text style={[styles.label, { color: theme.textMuted }]}>현장 이름</Text>
        <TextInput style={[styles.input, { backgroundColor: theme.bg, color: theme.text }]} value={editName} onChangeText={setEditName} maxLength={200} />
        <Text style={[styles.label, { color: theme.textMuted, marginTop: 16 }]}>공종</Text>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {WORK_TYPES.map((w) => {
            const on = editType === w;
            return (
              <Pressable
                key={w}
                onPress={() => setEditType(w)}
                style={[styles.chip, { borderColor: on ? theme.brand : theme.border, backgroundColor: on ? theme.brandSoft : theme.card }]}
              >
                <Text style={{ color: on ? theme.brand : theme.text, fontSize: 14.5, fontWeight: on ? '800' : '500' }}>{on ? '✓ ' : ''}{WORK_TYPE_LABEL[w]}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={[styles.label, { color: theme.textMuted, marginTop: 16 }]}>주소</Text>
        <TextInput style={[styles.input, { backgroundColor: theme.bg, color: theme.text }]} value={editAddr} onChangeText={setEditAddr} placeholder="선택" placeholderTextColor={theme.textMuted} maxLength={300} />
        <View style={{ marginTop: 20, gap: 8 }}>
          <Button display="full" size="medium" style="weak" loading={toggleDone.isPending} onPress={() => toggleDone.mutate(!isDone)}>
            {isDone ? '진행 중으로 되돌리기' : '완료 처리'}
          </Button>
          <Button display="full" size="medium" type="danger" style="weak" onPress={() => setConfirmDelete(true)}>
            현장 삭제
          </Button>
        </View>
      </SheetModal>

      <ConfirmDialog
        visible={confirmDelete}
        title="현장을 삭제할까요?"
        description="현장 자재·구역·기록이 모두 지워지고 되돌릴 수 없어요."
        confirmText="삭제"
        danger
        loading={del.isPending}
        onConfirm={() => del.mutate()}
        onClose={() => setConfirmDelete(false)}
      />
    </View>
  );
}

const BAR_STORAGE = '#9CC3FA';
const BAR_USED = '#C5CBD3';

/** 현장 자재 카드 — 총과 구역 배정·현장 보관·사용 숫자, 비율 막대 */
function MaterialCard({ m, onPress }: { m: Material; onPress: () => void }) {
  const theme = useTheme();
  const notSplit = m.assigned === 0 && m.storage > 0 && m.slots.every((s) => s.used === 0);
  const parts = [
    { key: 'a', value: m.assigned, color: theme.brand },
    { key: 's', value: m.storage, color: BAR_STORAGE },
    { key: 'u', value: m.used, color: BAR_USED },
  ].filter((p) => p.value > 0);
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.card, { backgroundColor: theme.card, opacity: pressed ? 0.75 : 1 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <View style={{ flex: 1, gap: 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ color: theme.text, fontSize: 15.5, fontWeight: '800', flexShrink: 1 }} numberOfLines={1}>
              {m.name}
            </Text>
            {notSplit && (
              <Badge type="elephant" badgeStyle="weak" size="small">
                아직 안 나눔
              </Badge>
            )}
          </View>
          {m.spec ? <Text style={{ color: theme.textMuted, fontSize: 12 }}>{m.spec}</Text> : null}
        </View>
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: '800' }}>
          총 {qtyText(m.total)}
          {m.unit}
        </Text>
      </View>
      <Text style={{ color: theme.textMuted, fontSize: 12.5, marginTop: 10 }}>
        구역 배정 {qtyText(m.assigned)} · 현장 보관 {qtyText(m.storage)} · 사용 {qtyText(m.used)}
      </Text>
      <View style={[styles.bar, { backgroundColor: theme.bg }]}>
        {parts.map((p) => (
          <View key={p.key} style={{ flex: p.value, backgroundColor: p.color }} />
        ))}
      </View>
    </Pressable>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <View style={{ width: 9, height: 9, borderRadius: 3, backgroundColor: color }} />
      <Text style={{ color: theme.textMuted, fontSize: 11.5 }}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', marginTop: 10 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: 16, padding: 16 },
  footer: { flexDirection: 'row', gap: 8, alignItems: 'center', paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 },
  zoneInput: { flex: 1, height: 54, borderRadius: 14, paddingHorizontal: 14, fontSize: 15 },
  label: { fontSize: 12.5, fontWeight: '600', marginBottom: 8 },
  input: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 13, fontSize: 16 },
  chip: { paddingHorizontal: 16, paddingVertical: 12, borderRadius: 999, borderWidth: 1.5 },
});
