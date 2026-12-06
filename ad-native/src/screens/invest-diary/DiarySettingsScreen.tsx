import { useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import QueryError from '../../components/common/QueryError';
import Loader from '../../components/ui/Loader';
import Button from '../../components/ui/Button';
import { investDiaryApi, type HistoryReportDto } from '../../api/invest-diary';
import { getErrorMessage } from '../../lib/error';
import { useTheme } from '../../lib/theme';

const BACKFILL_DAYS = 60;

function fmtTime(iso: string | null): string {
  if (!iso) return '아직 없음';
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 크론 표현식 '0 7 * * *' → '매일 07:00 (KST)' — 그 형태가 아니면 표현식 그대로 */
function cronLabel(cron: string): string {
  const m = /^(\d+) (\d+) \* \* \*$/.exec(cron.trim());
  return m ? `매일 ${m[2]!.padStart(2, '0')}:${m[1]!.padStart(2, '0')} (KST)` : cron;
}

export default function DiarySettingsScreen() {
  const theme = useTheme();
  const qc = useQueryClient();
  const [message, setMessage] = useState<string | null>(null);
  const [report, setReport] = useState<HistoryReportDto | null>(null);
  const q = useQuery({ queryKey: ['invest-diary', 'settings'], queryFn: investDiaryApi.settings });

  const refresh = () => qc.invalidateQueries({ queryKey: ['invest-diary'] });
  const toggle = useMutation({
    mutationFn: (excluded: string[]) => investDiaryApi.updateSettings(excluded),
    onSuccess: () => void refresh(),
    onError: (e) => setMessage(getErrorMessage(e, '저장하지 못했어요')),
  });
  const collect = useMutation({
    mutationFn: (backfill?: number) => investDiaryApi.collect(backfill),
    onSuccess: (r) => {
      setMessage(r.errors.length ? `일부 실패: ${r.errors[0]}` : `${r.symbols.length}종목 · ${r.saved}건 저장했어요`);
      void refresh();
    },
    onError: (e) => setMessage(getErrorMessage(e, '수집하지 못했어요')),
  });

  const history = useMutation({
    mutationFn: (apply: boolean) => investDiaryApi.history(apply),
    onSuccess: (r) => {
      setReport(r);
      if (r.applied) void refresh();
    },
    onError: (e) => setMessage(getErrorMessage(e, '소급하지 못했어요')),
  });

  if (q.isLoading) return <Loader size="large" />;
  if (q.isError || !q.data) return <QueryError onRetry={() => void q.refetch()} />;
  const s = q.data;

  const flip = (symbol: string, on: boolean) => {
    const next = on ? s.excludedSymbols.filter((x) => x !== symbol) : [...s.excludedSymbols, symbol];
    toggle.mutate(next);
  };

  return (
    <ScrollView style={{ backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 12 }}>
      <Text style={[styles.section, { color: theme.textMuted }]}>자동 수집</Text>
      <View style={[styles.card, { backgroundColor: theme.card }]}>
        <Row label="수집 시각" value={cronLabel(s.collectCron)} />
        <Row label="마지막 수집" value={`${fmtTime(s.lastCollectedAt)}${s.lastCollectResult ? ` · ${s.lastCollectResult}` : ''}`} />
        <Row label="저장된 시세" value={`${s.quoteCount}건`} />
      </View>

      <Text style={[styles.section, { color: theme.textMuted }]}>수집 종목 (토스 보유)</Text>
      <View style={[styles.card, { backgroundColor: theme.card }]}>
        {s.symbols.length === 0 && <Text style={{ color: theme.textMuted, fontSize: 13 }}>보유 종목이 없어요.</Text>}
        {s.symbols.map((x) => (
          <View key={x.symbol} style={styles.toggleRow}>
            <Text style={{ color: x.excluded ? theme.textMuted : theme.text, fontSize: 14.5, fontWeight: '700' }}>
              {x.symbol}
              {x.excluded ? '  (제외)' : ''}
            </Text>
            <Switch value={!x.excluded} onValueChange={(on) => flip(x.symbol, on)} disabled={toggle.isPending} />
          </View>
        ))}
        <Text style={{ color: theme.textMuted, fontSize: 11, marginTop: 6 }}>새로 산 종목은 자동으로 포함돼요. 끄면 그 종목은 앞으로 수집하지 않아요.</Text>
      </View>

      <Button display="full" size="medium" style="weak" loading={collect.isPending} onPress={() => collect.mutate(undefined)}>
        지금 수집
      </Button>
      <Button display="full" size="medium" style="weak" loading={collect.isPending} onPress={() => collect.mutate(BACKFILL_DAYS)}>
        과거 시세 채우기 (최근 {BACKFILL_DAYS}일)
      </Button>
      <Text style={{ color: theme.textMuted, fontSize: 11.5, lineHeight: 17 }}>
        과거 시세만 채워요. 그때의 보유 수량·평단은 알 수 없어 비워 둡니다.
      </Text>
      <Text style={[styles.section, { color: theme.textMuted }]}>과거 소급 (2026-07-01부터)</Text>
      <View style={[styles.card, { backgroundColor: theme.card }]}>
        <Text style={{ color: theme.textMuted, fontSize: 12, lineHeight: 18 }}>
          원장과 라오어·VR·모으기 거래로 과거 보유 수량·평단을 복원하고, 현재 토스 보유·계좌 스냅샷과 맞는 구간만 저장해요. 미리보기는 저장하지 않아요.
        </Text>
        <Button display="full" size="medium" style="weak" loading={history.isPending} onPress={() => history.mutate(false)}>
          미리보기
        </Button>
        <Button display="full" size="medium" loading={history.isPending} onPress={() => history.mutate(true)}>
          확인된 구간 저장
        </Button>
        {report && (
          <View style={{ gap: 8 }}>
            <Text style={{ color: theme.text, fontSize: 13, fontWeight: '800' }}>
              {report.applied ? '저장 결과' : '미리보기 결과'} · 원장 {report.ledgerThrough ?? '없음'}까지
            </Text>
            <Text style={{ color: theme.textMuted, fontSize: 11.5 }}>
              거래 원천 — 원장 {report.sources.ledger} · 라오어 {report.sources.laofusTrades} · VR {report.sources.vrFills} · 모으기 {report.sources.spacexEntries}
            </Text>
            {report.symbols.map((s) => (
              <View key={s.symbol} style={[styles.reportRow, { backgroundColor: theme.bg }]}>
                <Text style={{ color: theme.text, fontSize: 13.5, fontWeight: '800' }}>
                  {s.symbol} · {s.verifiedFrom ? `${s.verifiedFrom}부터 확인됨` : '확인 못 함 (시세만)'}
                </Text>
                <Text style={{ color: theme.textMuted, fontSize: 11.5 }}>
                  복원 {s.finalQuantity ?? '—'}주 / 토스 {s.currentQuantity}주 · 평단 {s.finalAvgPrice ?? '—'} / {s.tossAvgPrice}
                  {s.avgTrusted ? '' : ' (평단 불일치 → 평단·손익 저장 안 함)'}
                </Text>
                {s.mismatches.map((m) => (
                  <Text key={m} style={{ color: theme.danger, fontSize: 11 }}>
                    {m}
                  </Text>
                ))}
                {report.applied && <Text style={{ color: theme.textMuted, fontSize: 11 }}>{s.saved}일 저장</Text>}
              </View>
            ))}
            {report.unmatchedLedgerNames.length > 0 && (
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>제외된 원장 종목: {report.unmatchedLedgerNames.join(', ')}</Text>
            )}
            {report.skippedEntries.map((m) => (
              <Text key={m} style={{ color: theme.danger, fontSize: 11 }}>
                {m}
              </Text>
            ))}
          </View>
        )}
      </View>
      {message && <Text style={{ color: theme.brand, fontSize: 13, fontWeight: '700' }}>{message}</Text>}
    </ScrollView>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return (
    <View style={styles.row}>
      <Text style={{ color: theme.textMuted, fontSize: 13 }}>{label}</Text>
      <Text style={{ color: theme.text, fontSize: 13, fontWeight: '700', flexShrink: 1, textAlign: 'right' }}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { fontSize: 12, fontWeight: '700', marginTop: 4, marginLeft: 4 },
  card: { borderRadius: 18, padding: 16, gap: 12 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 16 },
  reportRow: { borderRadius: 12, padding: 12, gap: 3 },
  toggleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
