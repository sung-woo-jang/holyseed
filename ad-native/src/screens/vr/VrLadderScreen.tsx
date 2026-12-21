import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import SheetModal from '../../components/sheets/SheetModal';
import Button from '../../components/ui/Button';
import Loader from '../../components/ui/Loader';
import EmptyState from '../../components/common/EmptyState';
import { vrApi } from '../../api/vr';
import { buildBuyLadder, buildSellLadder, lotSizeFor, type LadderRow } from '../../lib/vr-ladder';
import { useTheme } from '../../lib/theme';
import { TE } from '../../lib/toss-emoji';
import QueryError from '../../components/common/QueryError';

function usd(v: number): string {
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function LadderTable({
  title,
  formula,
  rows,
  kind,
  cycleStartPool,
  reserved,
  theme,
}: {
  /** 엔진이 예약 주문으로 걸어 두는 앞쪽 칸 수 */
  reserved: number;
  title: string;
  formula: string;
  rows: LadderRow[];
  kind: 'buy' | 'sell';
  cycleStartPool: number | null;
  theme: ReturnType<typeof useTheme>;
}) {
  return (
    <View style={[styles.tableCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <Text style={[styles.tableTitle, { color: theme.text }]}>
        {title} <Text style={{ fontWeight: '400', color: theme.textMuted, fontSize: 11 }}>{formula}</Text>
      </Text>

      {rows.length === 0 ? (
        <Text style={{ color: theme.textMuted, fontSize: 12.5, padding: 12, paddingTop: 0 }}>보유수량이 없습니다.</Text>
      ) : (
        <>
          <View style={[styles.tableHeaderRow, { borderColor: theme.border }]}>
            <Text style={[styles.cell, styles.cellHeader, { color: theme.textMuted }]}>수량</Text>
            <Text style={[styles.cell, styles.cellHeader, { color: theme.textMuted }]}>체결 후 보유</Text>
            <Text style={[styles.cell, styles.cellHeader, { color: theme.textMuted }]}>트리거가</Text>
            <Text style={[styles.cell, styles.cellHeader, { color: theme.textMuted }]}>{kind === 'buy' ? 'Pool 잔액 (차감)' : 'Pool 잔액 (가산)'}</Text>
            <Text style={[styles.cell, styles.cellHeader, { color: theme.textMuted }]}>Pool 소진율</Text>
          </View>
          {rows.map((r, i) => {
            const usageRate = cycleStartPool && cycleStartPool > 0 ? ((cycleStartPool - r.poolAfter) / cycleStartPool) * 100 : null;
            const warn = r.exceedsLimit;
            const rowColor = warn ? theme.danger : theme.text;
            const isReserved = i < reserved && !warn;
            return (
              <View
                key={i}
                style={[
                  styles.tableRow,
                  { borderColor: theme.border },
                  isReserved && { backgroundColor: theme.brandSoft },
                  warn && { backgroundColor: theme.danger + '14' },
                ]}
              >
                <Text style={[styles.cell, { color: isReserved ? theme.brand : rowColor, fontWeight: isReserved ? '700' : '400' }]}>
                  {r.quantity}주{isReserved ? ' · 예약' : ''}
                </Text>
                <Text style={[styles.cell, { color: rowColor }]}>
                  {r.qtyAfter}주{warn ? ' ⚠ 한도 초과' : ''}
                </Text>
                <Text style={[styles.cell, { color: rowColor, fontWeight: '700' }]}>{usd(r.triggerPrice)}</Text>
                <Text style={[styles.cell, { color: rowColor }]}>{usd(r.poolAfter)}</Text>
                <Text style={[styles.cell, { color: rowColor }]}>{usageRate !== null ? `${usageRate.toFixed(1)}%` : '—'}</Text>
              </View>
            );
          })}
        </>
      )}

      {kind === 'buy' && rows.some((r) => r.exceedsLimit) && (
        <Text style={{ color: theme.danger, fontSize: 11, padding: 10, paddingTop: 4 }}>
          ⚠ 표시는 누적 매수액이 사용가능 Pool을 초과하는 구간
        </Text>
      )}
    </View>
  );
}

export default function VrLadderScreen() {
  const theme = useTheme();
  const stateQ = useQuery({ queryKey: ['vr-state'], queryFn: vrApi.state, refetchInterval: 30_000 });
  const state = stateQ.data;
  const [settingsOpen, setSettingsOpen] = useState(false);

  const steps = state?.ladderSteps ?? state?.settings.ladderSteps ?? 3;
  const lot = state ? state.ladderLot ?? lotSizeFor(state.quantity, state.settings.ladderStepPct ?? 1) : 1;

  const buyRows = useMemo(
    () => (state ? buildBuyLadder({ quantity: state.quantity, minBand: state.minBand, pool: state.pool, usablePool: state.usablePool, lot }) : []),
    [state, lot],
  );
  const sellRows = useMemo(
    () => (state ? buildSellLadder({ quantity: state.quantity, maxBand: state.maxBand, pool: state.pool, lot }) : []),
    [state, lot],
  );

  if (stateQ.isLoading) {
    return (
      <View style={[styles.center, { backgroundColor: theme.bg }]}>
        <Loader size="large" />
      </View>
    );
  }
  if ((stateQ.isError && !stateQ.data)) return <QueryError onRetry={() => { void stateQ.refetch(); }} />;

  if (!state) {
    return (
      <View style={[styles.center, { backgroundColor: theme.bg }]}>
        <EmptyState iconCode={TE.chartBar} title="상태를 불러오지 못했어요" />
      </View>
    );
  }

  const cycleStartPool = state.cycle?.poolStart ?? null;

  return (
    <ScrollView style={[styles.root, { backgroundColor: theme.bg }]} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      <Pressable
        onPress={() => setSettingsOpen(true)}
        style={[styles.tableCard, { backgroundColor: theme.card, borderColor: theme.border, padding: 14, marginBottom: 12 }]}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ color: theme.text, fontSize: 14, fontWeight: '800' }}>예약 계단</Text>
          <Text style={{ color: theme.brand, fontSize: 13, fontWeight: '700' }}>설정 ›</Text>
        </View>
        <Text style={{ color: theme.textMuted, fontSize: 12.5, marginTop: 6 }}>
          칸당 {lot}주 · 매수·매도 각 {steps}칸 · 칸 사이 약 {gapPct(state.quantity, lot).toFixed(1)}%
        </Text>
      </Pressable>

      <Text style={{ color: theme.textMuted, fontSize: 12, marginBottom: 12 }}>
        보유 {state.quantity}주 · 최소밴드 {usd(state.minBand)} · 최대밴드 {usd(state.maxBand)} · Pool {usd(state.pool)} — {lot}주씩 순차 체결 가정, 매
        단계 트리거가 재계산
      </Text>

      <LadderTable
        title="매수표"
        formula="— 트리거가 = 최소밴드 ÷ 직전 보유수량"
        rows={buyRows}
        reserved={steps}
        kind="buy"
        cycleStartPool={cycleStartPool}
        theme={theme}
      />
      <LadderTable
        title="매도표"
        formula="— 트리거가 = 최대밴드 ÷ 직전 보유수량"
        rows={sellRows}
        reserved={steps}
        kind="sell"
        cycleStartPool={cycleStartPool}
        theme={theme}
      />

      <Text style={{ color: theme.textMuted, fontSize: 11, marginTop: 4 }}>
        ※ 파란 줄(예약)은 엔진이 장중에 지정가로 걸어 두는 칸입니다. 체결되면 5분마다 다음 칸을 채웁니다. 매수 칸은 사용가능 Pool 안에서만 겁니다.
      </Text>

      <LadderSettingsSheet visible={settingsOpen} onClose={() => setSettingsOpen(false)} state={state} />
    </ScrollView>
  );
}

/** 이웃 칸 가격 차이(%) ≈ lot ÷ 보유 */
function gapPct(quantity: number, lot: number): number {
  return quantity > 0 ? (lot / quantity) * 100 : 0;
}

type VrStateT = NonNullable<Awaited<ReturnType<typeof vrApi.state>>>;

function Stepper({
  label,
  value,
  onMinus,
  onPlus,
  theme,
}: {
  label: string;
  value: string;
  onMinus: () => void;
  onPlus: () => void;
  theme: ReturnType<typeof useTheme>;
}) {
  return (
    <View style={[styles.stepRow, { borderColor: theme.border }]}>
      <Text style={{ color: theme.text, fontSize: 15, fontWeight: '600', flex: 1 }}>{label}</Text>
      <Pressable onPress={onMinus} hitSlop={8} style={[styles.stepBtn, { backgroundColor: theme.bg }]}>
        <Text style={{ color: theme.text, fontSize: 18, fontWeight: '700' }}>−</Text>
      </Pressable>
      <Text style={{ color: theme.text, fontSize: 15, fontWeight: '800', minWidth: 56, textAlign: 'center' }}>{value}</Text>
      <Pressable onPress={onPlus} hitSlop={8} style={[styles.stepBtn, { backgroundColor: theme.bg }]}>
        <Text style={{ color: theme.text, fontSize: 18, fontWeight: '700' }}>+</Text>
      </Pressable>
    </View>
  );
}

function LadderSettingsSheet({ visible, onClose, state }: { visible: boolean; onClose: () => void; state: VrStateT }) {
  const theme = useTheme();
  const qc = useQueryClient();
  const [pct, setPct] = useState(Number(state.settings.ladderStepPct ?? 1));
  const [steps, setSteps] = useState(state.ladderSteps ?? state.settings.ladderSteps ?? 3);

  useEffect(() => {
    if (visible) {
      setPct(Number(state.settings.ladderStepPct ?? 1));
      setSteps(state.ladderSteps ?? state.settings.ladderSteps ?? 3);
    }
  }, [visible, state.settings.ladderStepPct, state.settings.ladderSteps, state.ladderSteps]);

  const save = useMutation({
    mutationFn: () => vrApi.updateSettings({ ladderStepPct: pct, ladderSteps: steps }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['vr-state'] });
      onClose();
    },
  });

  const lot = lotSizeFor(state.quantity, pct);
  const buys = buildBuyLadder({ quantity: state.quantity, minBand: state.minBand, pool: state.pool, usablePool: state.usablePool, steps, lot }).filter(
    (r) => !r.exceedsLimit,
  );
  const sells = buildSellLadder({ quantity: state.quantity, maxBand: state.maxBand, pool: state.pool, steps, lot });
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const examples = [state.quantity, 300, 1000].filter((q, i, a) => q > 0 && a.indexOf(q) === i);

  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      header="계단 설정"
      cta={
        <>
          {save.isError ? <Text style={{ color: theme.danger, fontSize: 12 }}>저장하지 못했어요. 다시 시도해 주세요.</Text> : null}
          <Button display="full" size="big" type="primary" loading={save.isPending} onPress={() => save.mutate()}>
            저장
          </Button>
        </>
      }
    >
      <Stepper
        label="목표 칸 간격"
        value={`${pct.toFixed(1)}%`}
        onMinus={() => setPct((v) => Math.max(0.5, round1(v - 0.1)))}
        onPlus={() => setPct((v) => Math.min(3, round1(v + 0.1)))}
        theme={theme}
      />
      <Stepper
        label="칸 수 (매수·매도 각각)"
        value={`${steps}칸`}
        onMinus={() => setSteps((v) => Math.max(1, v - 1))}
        onPlus={() => setSteps((v) => Math.min(10, v + 1))}
        theme={theme}
      />

      <View style={[styles.previewBox, { backgroundColor: theme.bg }]}>
        <Text style={{ color: theme.text, fontSize: 13, fontWeight: '800', marginBottom: 6 }}>지금 적용하면</Text>
        <Text style={{ color: theme.textMuted, fontSize: 12.5, lineHeight: 19 }}>
          보유 {state.quantity}주 → 칸당 {lot}주 · 칸 사이 약 {gapPct(state.quantity, lot).toFixed(1)}%
        </Text>
        <Text style={{ color: theme.textMuted, fontSize: 12.5, lineHeight: 19 }}>
          매수 {buys.length ? buys.map((r) => usd(r.triggerPrice)).join(' · ') : '없음(Pool 한도)'}
        </Text>
        <Text style={{ color: theme.textMuted, fontSize: 12.5, lineHeight: 19 }}>매도 {sells.length ? sells.map((r) => usd(r.triggerPrice)).join(' · ') : '없음'}</Text>
      </View>

      <Text style={{ color: theme.text, fontSize: 13, fontWeight: '800', marginTop: 16, marginBottom: 6 }}>규모가 커지면</Text>
      <View style={[styles.tableCard, { borderColor: theme.border, marginBottom: 8 }]}>
        <View style={[styles.tableHeaderRow, { borderColor: theme.border, borderTopWidth: 0 }]}>
          <Text style={[styles.cell, styles.cellHeader, { color: theme.textMuted }]}>보유</Text>
          <Text style={[styles.cell, styles.cellHeader, { color: theme.textMuted }]}>칸당</Text>
          <Text style={[styles.cell, styles.cellHeader, { color: theme.textMuted }]}>칸 사이</Text>
          <Text style={[styles.cell, styles.cellHeader, { color: theme.textMuted }]}>{steps}칸 덮는 폭</Text>
        </View>
        {examples.map((q) => {
          const l = lotSizeFor(q, pct);
          const g = gapPct(q, l);
          return (
            <View key={q} style={[styles.tableRow, { borderColor: theme.border }]}>
              <Text style={[styles.cell, { color: theme.text }]}>{q.toLocaleString()}주</Text>
              <Text style={[styles.cell, { color: theme.text, fontWeight: '700' }]}>{l}주</Text>
              <Text style={[styles.cell, { color: theme.text }]}>{g.toFixed(1)}%</Text>
              <Text style={[styles.cell, { color: theme.text }]}>{(g * steps).toFixed(1)}%</Text>
            </View>
          );
        })}
      </View>
      <Text style={{ color: theme.textMuted, fontSize: 11.5, lineHeight: 17 }}>
        1주로 고정하면 1,000주일 때 칸 사이가 0.1%라 {steps}칸이 {(0.1 * steps).toFixed(1)}%만 덮습니다. 저장하면 다음 5분 틱부터 새 칸을 겁니다(이미 걸린 칸은
        그날 만료).
      </Text>
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  tableCard: { borderWidth: 1, borderRadius: 14, overflow: 'hidden', marginBottom: 16 },
  tableTitle: { fontSize: 13.5, fontWeight: '800', padding: 12, paddingBottom: 8 },
  tableHeaderRow: { flexDirection: 'row', borderTopWidth: 1, borderBottomWidth: 1, paddingVertical: 6 },
  tableRow: { flexDirection: 'row', borderTopWidth: 1, paddingVertical: 8 },
  cell: { flex: 1, textAlign: 'center', fontSize: 11 },
  cellHeader: { fontSize: 9.5, fontWeight: '700' },
  stepRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, gap: 10 },
  stepBtn: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  previewBox: { borderRadius: 12, padding: 12, marginTop: 14 },
});
