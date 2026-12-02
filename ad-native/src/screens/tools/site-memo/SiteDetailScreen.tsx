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
import { siteMemoApi, type SiteWorkType } from '../../../api/site-memo';
import { STATUS_COLOR, STATUS_ORDER, STATUS_LABEL, WORK_TYPES, WORK_TYPE_LABEL } from '../../../lib/site-memo';
import { invalidateSiteMemo } from '../../../queries/site-memo-cache';
import { getErrorMessage } from '../../../lib/error';
import { useTheme } from '../../../lib/theme';
import { TE } from '../../../lib/toss-emoji';
import type { ToolsStackParamList } from '../../../navigation/ToolsStack';

export default function SiteDetailScreen() {
  const theme = useTheme();
  const nav = useNavigation<NativeStackNavigationProp<ToolsStackParamList>>();
  const { params } = useRoute<RouteProp<ToolsStackParamList, 'SiteDetail'>>();
  const qc = useQueryClient();
  const siteId = params.id;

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

  const { site, zones } = q.data;
  const isDone = site.status === 'DONE';

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
        <View style={{ paddingHorizontal: 20, paddingTop: 12, flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Badge type="blue" badgeStyle="weak" size="small">{WORK_TYPE_LABEL[site.workType]}</Badge>
          {isDone && <Badge type="elephant" badgeStyle="weak" size="small">완료</Badge>}
          {site.address ? <Text style={{ color: theme.textMuted, fontSize: 12.5 }}>{site.address}</Text> : null}
        </View>

        {zones.length === 0 ? (
          <EmptyState iconCode={TE.folder} title="구역이 없어요" desc={'아래에 구역 이름을 적어 추가하세요\n(예: 옥상 A, B1 주차장 1구역)'} />
        ) : (
          <View style={{ paddingHorizontal: 20, paddingTop: 14, gap: 10 }}>
            {zones.map((z) => (
              <Pressable
                key={z.id}
                onPress={() => nav.navigate('Zone', { id: z.id })}
                style={({ pressed }) => [styles.card, { backgroundColor: theme.card, opacity: pressed ? 0.7 : 1 }]}
              >
                <Text style={{ color: theme.text, fontSize: 16, fontWeight: '800' }}>{z.name} ›</Text>
                <Text style={{ color: theme.textMuted, fontSize: 12.5, marginTop: 6 }}>
                  {z.materialCount === 0 ? '아직 자재가 없어요' : `자재 ${z.materialCount}줄`}
                </Text>
                {z.materialCount > 0 && (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                    {STATUS_ORDER.filter((s) => z.counts[s] > 0).map((s) => (
                      <View key={s} style={{ backgroundColor: STATUS_COLOR[s].bg, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 }}>
                        <Text style={{ color: STATUS_COLOR[s].fg, fontSize: 12, fontWeight: '800' }}>
                          {s === 'DAMAGED' ? '▲ ' : ''}{STATUS_LABEL[s]} {z.counts[s]}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
              </Pressable>
            ))}
          </View>
        )}
        {error && !settingsOpen ? <Text style={{ color: theme.danger, fontSize: 12.5, textAlign: 'center', marginTop: 12 }}>{error}</Text> : null}
      </ScrollView>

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
        description="구역과 자재 기록이 모두 지워지고 되돌릴 수 없어요."
        confirmText="삭제"
        danger
        loading={del.isPending}
        onConfirm={() => del.mutate()}
        onClose={() => setConfirmDelete(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: 16, padding: 16 },
  footer: { flexDirection: 'row', gap: 8, alignItems: 'center', paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 },
  zoneInput: { flex: 1, height: 54, borderRadius: 14, paddingHorizontal: 14, fontSize: 15 },
  label: { fontSize: 12.5, fontWeight: '600', marginBottom: 8 },
  input: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 13, fontSize: 16 },
  chip: { paddingHorizontal: 16, paddingVertical: 12, borderRadius: 999, borderWidth: 1.5 },
});
