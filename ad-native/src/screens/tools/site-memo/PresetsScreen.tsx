import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Button from '../../../components/ui/Button';
import TextButton from '../../../components/ui/TextButton';
import Loader from '../../../components/ui/Loader';
import Segmented from '../../../components/common/Segmented';
import QueryError from '../../../components/common/QueryError';
import ConfirmDialog from '../../../components/common/ConfirmDialog';
import AppToast from '../../../components/common/AppToast';
import { siteMemoApi, type Preset, type SiteWorkType } from '../../../api/site-memo';
import { UNITS, WORK_TYPE_LABEL } from '../../../lib/site-memo';
import { getErrorMessage } from '../../../lib/error';
import { useTheme } from '../../../lib/theme';

const TABS: { type: SiteWorkType; label: string }[] = [
  { type: 'ROOF', label: WORK_TYPE_LABEL.ROOF },
  { type: 'PARKING', label: WORK_TYPE_LABEL.PARKING },
  { type: 'ETC', label: WORK_TYPE_LABEL.ETC },
];

export default function PresetsScreen() {
  const theme = useTheme();
  const qc = useQueryClient();
  const [tab, setTab] = useState<SiteWorkType>('ROOF');
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('통');
  const [confirmReset, setConfirmReset] = useState(false);
  const [toast, setToast] = useState('');

  const q = useQuery({ queryKey: ['site-memo', 'presets'], queryFn: siteMemoApi.presets });
  const refresh = () => qc.invalidateQueries({ queryKey: ['site-memo', 'presets'] });
  const onError = (e: unknown) => setToast(getErrorMessage(e, '저장하지 못했어요'));

  const add = useMutation({
    mutationFn: () => siteMemoApi.createPreset({ workType: tab, name: name.trim(), defaultUnit: unit }),
    onSuccess: async () => {
      setName('');
      await refresh();
    },
    onError,
  });
  const hide = useMutation({
    mutationFn: (p: Preset) => siteMemoApi.updatePreset(p.id, { hidden: !p.hidden }),
    onSuccess: refresh,
    onError,
  });
  const remove = useMutation({
    mutationFn: (p: Preset) => siteMemoApi.deletePreset(p.id),
    onSuccess: refresh,
    onError,
  });
  const reset = useMutation({
    mutationFn: () => siteMemoApi.resetPresets(),
    onSuccess: async () => {
      setConfirmReset(false);
      await refresh();
      setToast('기본 목록으로 되돌렸어요');
    },
    onError: (e) => {
      setConfirmReset(false);
      onError(e);
    },
  });

  if (q.isLoading) return <View style={[styles.center, { backgroundColor: theme.bg }]}><Loader color={theme.brand} /></View>;
  if (q.isError) return <QueryError onRetry={() => q.refetch()} />;

  const list = (q.data ?? []).filter((p) => p.workType === tab);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
        <View style={{ paddingHorizontal: 20, paddingTop: 14 }}>
          <Segmented
            options={TABS.map((t) => t.label)}
            value={WORK_TYPE_LABEL[tab]}
            onChange={(v) => setTab(TABS.find((t) => t.label === v)!.type)}
          />
          <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 10, lineHeight: 17 }}>
            자재 추가 화면에 칩으로 나오는 목록이에요. 숨기거나 지워도 이미 적어 둔 자재 기록은 그대로예요.
          </Text>
        </View>

        <View style={{ paddingHorizontal: 20, paddingTop: 12, gap: 8 }}>
          {list.map((p) => (
            <View key={p.id} style={[styles.row, { backgroundColor: theme.card, opacity: p.hidden ? 0.5 : 1 }]}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontSize: 15, fontWeight: '700' }}>{p.name}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 2 }}>기본 단위 {p.defaultUnit}{p.hidden ? ' · 숨김' : ''}</Text>
              </View>
              <View style={{ flexDirection: 'row', gap: 14 }}>
                <TextButton color={theme.textMuted} onPress={() => hide.mutate(p)}>{p.hidden ? '보이기' : '숨기기'}</TextButton>
                <TextButton color={theme.danger} onPress={() => remove.mutate(p)}>삭제</TextButton>
              </View>
            </View>
          ))}
          {list.length === 0 && <Text style={{ color: theme.textMuted, fontSize: 13, textAlign: 'center', paddingVertical: 24 }}>목록이 비어 있어요</Text>}
        </View>

        <View style={{ paddingHorizontal: 20, paddingTop: 20 }}>
          <Text style={[styles.label, { color: theme.textMuted }]}>자재 추가</Text>
          <TextInput
            style={[styles.input, { backgroundColor: theme.card, color: theme.text }]}
            value={name}
            onChangeText={setName}
            placeholder="자재 이름"
            placeholderTextColor={theme.textMuted}
            maxLength={100}
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
            {UNITS.map((u) => (
              <Pressable key={u} onPress={() => setUnit(u)} style={[styles.unit, { backgroundColor: unit === u ? theme.text : theme.card }]}>
                <Text style={{ color: unit === u ? theme.card : theme.text, fontSize: 14, fontWeight: '700' }}>{u}</Text>
              </Pressable>
            ))}
          </View>
          <View style={{ marginTop: 12 }}>
            <Button display="full" size="medium" loading={add.isPending} disabled={!name.trim()} onPress={() => add.mutate()}>
              추가
            </Button>
          </View>
          <View style={{ marginTop: 28, alignItems: 'center' }}>
            <TextButton color={theme.textMuted} onPress={() => setConfirmReset(true)}>기본 목록으로 되돌리기</TextButton>
          </View>
        </View>
      </ScrollView>

      <ConfirmDialog
        visible={confirmReset}
        title="기본 목록으로 되돌릴까요?"
        description="직접 추가·수정한 자재 칩이 모두 사라지고 처음 목록으로 돌아가요. 이미 적어 둔 자재 기록은 그대로예요."
        confirmText="되돌리기"
        danger
        loading={reset.isPending}
        onConfirm={() => reset.mutate()}
        onClose={() => setConfirmReset(false)}
      />
      <AppToast open={!!toast} text={toast} onClose={() => setToast('')} />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  row: { borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  label: { fontSize: 12.5, fontWeight: '600', marginBottom: 8 },
  input: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 13, fontSize: 15 },
  unit: { minWidth: 52, height: 44, paddingHorizontal: 14, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
