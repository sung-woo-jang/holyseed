import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Button from '../../../components/ui/Button';
import Badge from '../../../components/ui/Badge';
import Loader from '../../../components/ui/Loader';
import Segmented from '../../../components/common/Segmented';
import EmptyState from '../../../components/common/EmptyState';
import QueryError from '../../../components/common/QueryError';
import SheetModal from '../../../components/sheets/SheetModal';
import { siteMemoApi, type SiteWorkType } from '../../../api/site-memo';
import { WORK_TYPES, WORK_TYPE_LABEL, timeLabel } from '../../../lib/site-memo';
import { invalidateSiteMemo } from '../../../queries/site-memo-cache';
import { getErrorMessage } from '../../../lib/error';
import { useTheme } from '../../../lib/theme';
import { TE } from '../../../lib/toss-emoji';
import type { ToolsStackParamList } from '../../../navigation/ToolsStack';

const TABS = ['진행 중', '완료'];

export default function SiteListScreen() {
  const theme = useTheme();
  const nav = useNavigation<NativeStackNavigationProp<ToolsStackParamList>>();
  const qc = useQueryClient();
  const [tab, setTab] = useState(TABS[0]!);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [workType, setWorkType] = useState<SiteWorkType>('ROOF');
  const [error, setError] = useState('');

  const q = useQuery({ queryKey: ['site-memo', 'sites'], queryFn: siteMemoApi.sites });

  const create = useMutation({
    mutationFn: () => siteMemoApi.createSite({ name: name.trim(), workType }),
    onSuccess: async (site) => {
      await invalidateSiteMemo(qc);
      setOpen(false);
      setName('');
      nav.navigate('SiteDetail', { id: site.id });
    },
    onError: (e) => setError(getErrorMessage(e, '현장을 만들지 못했어요')),
  });

  function submit() {
    if (!name.trim()) {
      setError('현장 이름을 입력하세요');
      return;
    }
    setError('');
    create.mutate();
  }

  if (q.isLoading) return <View style={[styles.center, { backgroundColor: theme.bg }]}><Loader color={theme.brand} /></View>;
  if (q.isError) return <QueryError onRetry={() => q.refetch()} />;

  const all = q.data ?? [];
  const active = all.filter((s) => s.status === 'ACTIVE');
  const done = all.filter((s) => s.status === 'DONE');
  const list = tab === '완료' ? done : active;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        <View style={{ paddingHorizontal: 20, paddingTop: 14, gap: 12 }}>
          <Segmented options={TABS} value={tab} onChange={setTab} />
        </View>

        {list.length === 0 ? (
          <EmptyState
            iconCode={TE.folder}
            title={tab === '완료' ? '완료한 현장이 없어요' : '아직 현장이 없어요'}
            desc={tab === '완료' ? undefined : '현장을 만들고 구역별로 자재를 적어 두세요'}
          />
        ) : (
          <View style={{ paddingHorizontal: 20, paddingTop: 14, gap: 10 }}>
            {list.map((s) => (
              <Pressable
                key={s.id}
                onPress={() => nav.navigate('SiteDetail', { id: s.id })}
                style={({ pressed }) => [styles.card, { backgroundColor: theme.card, opacity: pressed ? 0.7 : 1 }]}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={{ color: theme.text, fontSize: 16, fontWeight: '800', flexShrink: 1 }}>{s.name}</Text>
                  <Badge type="blue" badgeStyle="weak" size="small">{WORK_TYPE_LABEL[s.workType]}</Badge>
                </View>
                <Text style={{ color: theme.textMuted, fontSize: 12.5, marginTop: 6 }}>
                  구역 {s.zoneCount} · 자재 {s.materialCount}줄
                </Text>
                {s.damagedCount > 0 && (
                  <Text style={{ color: theme.danger, fontSize: 12.5, fontWeight: '700', marginTop: 4 }}>▲ 불량·파손 {s.damagedCount}</Text>
                )}
                <Text style={{ color: theme.textMuted, fontSize: 11.5, marginTop: 4 }}>{timeLabel(s.lastActivityAt)} 수정</Text>
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>

      <View style={[styles.footer, { backgroundColor: theme.bg }]}>
        <Button display="full" size="big" onPress={() => { setError(''); setOpen(true); }}>
          + 새 현장
        </Button>
      </View>

      <SheetModal
        visible={open}
        onClose={() => setOpen(false)}
        header="새 현장"
        cta={
          <View style={{ gap: 8 }}>
            {error ? <Text style={{ color: theme.danger, fontSize: 12.5, textAlign: 'center' }}>{error}</Text> : null}
            <Button display="full" size="big" loading={create.isPending} onPress={submit}>
              만들기
            </Button>
          </View>
        }
      >
        <Text style={[styles.label, { color: theme.textMuted }]}>현장 이름</Text>
        <TextInput
          style={[styles.input, { backgroundColor: theme.bg, color: theme.text }]}
          value={name}
          onChangeText={setName}
          placeholder="예: 계산동 ○○아파트"
          placeholderTextColor={theme.textMuted}
          maxLength={200}
          autoFocus
        />
        <Text style={[styles.label, { color: theme.textMuted, marginTop: 18 }]}>공종</Text>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {WORK_TYPES.map((w) => {
            const on = workType === w;
            return (
              <Pressable
                key={w}
                onPress={() => setWorkType(w)}
                style={[styles.chip, { borderColor: on ? theme.brand : theme.border, backgroundColor: on ? theme.brandSoft : theme.card }]}
              >
                <Text style={{ color: on ? theme.brand : theme.text, fontSize: 14.5, fontWeight: on ? '800' : '500' }}>{on ? '✓ ' : ''}{WORK_TYPE_LABEL[w]}</Text>
              </Pressable>
            );
          })}
        </View>
      </SheetModal>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: 16, padding: 16 },
  footer: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 },
  label: { fontSize: 12.5, fontWeight: '600', marginBottom: 8 },
  input: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 13, fontSize: 16 },
  chip: { paddingHorizontal: 16, paddingVertical: 12, borderRadius: 999, borderWidth: 1.5 },
});
