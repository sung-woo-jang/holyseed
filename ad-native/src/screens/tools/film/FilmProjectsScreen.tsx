import { useEffect, useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import Button from '../../../components/ui/Button';
import Section from '../../../components/common/Section';
import ListRow from '../../../components/ui/ListRow';
import Border from '../../../components/ui/Border';
import EmptyState from '../../../components/common/EmptyState';
import Loader from '../../../components/ui/Loader';
import { useFilmCutStore } from '../../../lib/film-cut/store';
import { packFilm } from '../../../lib/film-cut/packer';
import { useTheme } from '../../../lib/theme';
import { TE } from '../../../lib/toss-emoji';
import type { ToolsStackParamList } from '../../../navigation/ToolsStack';

function dateLabel(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export default function FilmProjectsScreen() {
  const theme = useTheme();
  const nav = useNavigation<NativeStackNavigationProp<ToolsStackParamList>>();
  const { ready, projects, load, create } = useFilmCutStore();

  useEffect(() => {
    void load();
  }, [load]);

  const summaries = useMemo(
    () =>
      projects.map((p) => {
        const r = packFilm(p.pieces, p, p.done);
        return { id: p.id, len: r.usedLength, count: r.totalCount, doneCount: Object.keys(p.done).length };
      }),
    [projects],
  );

  function onCreate() {
    const n = projects.length + 1;
    const id = create(`재단 ${n}`);
    nav.navigate('FilmProject', { id });
  }

  if (!ready) {
    return (
      <View style={[styles.center, { backgroundColor: theme.bg }]}>
        <Loader color={theme.brand} />
      </View>
    );
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ paddingBottom: 32 }}>
      <View style={{ paddingHorizontal: 20, paddingTop: 16 }}>
        <Button display="full" size="medium" onPress={onCreate}>
          새 재단 만들기
        </Button>
        <Text style={{ color: theme.textMuted, fontSize: 11.5, marginTop: 8, textAlign: 'center' }}>
          이 기기에만 저장돼요 · 바꾸면 바로 저장
        </Text>
      </View>

      {projects.length === 0 ? (
        <EmptyState iconCode={TE.art} title="아직 재단이 없어요" desc={'조각 치수만 넣으면 필름 배치도와\n필요한 길이를 바로 계산해 드려요'} />
      ) : (
        <Section label="재단 목록">
          {projects.map((p, idx) => {
            const s = summaries[idx]!;
            return (
              <View key={p.id}>
                <ListRow
                  contents={
                    <View>
                      <Text style={{ color: theme.text, fontSize: 14.5, fontWeight: '600' }}>{p.name}</Text>
                      <Text style={{ color: theme.textMuted, fontSize: 11.5, marginTop: 2 }}>
                        폭 {p.filmWidth}mm · 조각 {s.count}개{s.doneCount > 0 ? ` (완료 ${s.doneCount})` : ''} · {dateLabel(p.updatedAt)}
                      </Text>
                    </View>
                  }
                  right={
                    <Text style={{ color: theme.text, fontSize: 15, fontWeight: '800' }}>{s.len > 0 ? `${(s.len / 1000).toFixed(2)}m` : '—'}</Text>
                  }
                  withArrow
                  onPress={() => nav.navigate('FilmProject', { id: p.id })}
                  verticalPadding="small"
                />
                {idx < projects.length - 1 && <Border type="full" />}
              </View>
            );
          })}
        </Section>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
