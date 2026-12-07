import { useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Loader from '../../components/ui/Loader';
import Button from '../../components/ui/Button';
import TextField from '../../components/ui/TextField';
import SheetModal from '../../components/sheets/SheetModal';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import AppToast from '../../components/common/AppToast';
import QueryError from '../../components/common/QueryError';
import { laofusOpsApi, type OpsAction, type OpsOverviewDto, type OpsPhase, type OpsPreviewDto } from '../../api/laofus';
import { getErrorMessage } from '../../lib/error';
import { useTheme } from '../../lib/theme';

const usd = (v: number | null | undefined, digits = 2) =>
  v === null || v === undefined || !Number.isFinite(v)
    ? '—'
    : `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

const kst = (iso: string) =>
  new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

const PHASE_LABEL: Record<OpsPhase, string> = {
  running: '진행 중',
  paused: '일시정지',
  waiting: '일시정지 · 재개 대기',
};

interface ActionDef {
  action: OpsAction;
  title: string;
  desc: string;
  allowed: OpsPhase[];
  danger?: boolean;
}

const ACTIONS: ActionDef[] = [
  { action: 'start-cycle', title: '새 사이클 시작', desc: '원금 입력 → 계좌 점검 → 시작', allowed: ['waiting'] },
  { action: 'pause', title: '일시정지', desc: '체결 회수만 하고 새 주문은 내지 않아요', allowed: ['running'] },
  { action: 'resume', title: '재개', desc: '점검 후 다음 실행부터 다시 주문해요', allowed: ['paused'] },
  { action: 'end-cycle', title: '사이클 종료', desc: '잔금을 VR 몫으로 넘기고 기록을 마감해요', allowed: ['running', 'paused'] },
  { action: 'run', title: '지금 실행 (실주문)', desc: '미리보기 주문을 확인하고 바로 접수해요', allowed: ['running'], danger: true },
];

const BLOCKED_REASON: Record<OpsPhase, string> = {
  running: '진행 중일 때는 안 돼요',
  paused: '일시정지 중에는 안 돼요',
  waiting: '사이클이 끝나 있어서 안 돼요',
};

/** 무한매수 운영 — 일시정지/재개·사이클 종료·새 사이클 시작·지금 실행. 모든 작업은 미리보기(계좌 점검) → 확인 창 → 실행 */
export default function LaofusOpsScreen() {
  const theme = useTheme();
  const qc = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const [open, setOpen] = useState<ActionDef | null>(null);
  const [toast, setToast] = useState('');

  const q = useQuery({ queryKey: ['laofus-ops'], queryFn: laofusOpsApi.overview, refetchInterval: 30_000 });

  async function onRefresh() {
    setRefreshing(true);
    try {
      await q.refetch();
    } finally {
      setRefreshing(false);
    }
  }

  if (q.isLoading) {
    return (
      <View style={[styles.center, { backgroundColor: theme.bg }]}>
        <Loader size="large" />
      </View>
    );
  }
  if (q.isError || !q.data) return <QueryError onRetry={() => void q.refetch()} />;

  const o = q.data;
  const st = o.state;
  // 지금 상태에서 가장 먼저 할 작업 하나만 파란 버튼으로 강조
  const primaryAction = ACTIONS.find((x) => x.allowed.includes(o.phase))?.action;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.brand} colors={[theme.brand]} />}
      >
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>현재 상태</Text>
          <View style={[styles.row, { marginTop: 4 }]}>
            <Text style={{ color: theme.text, fontSize: 18, fontWeight: '800', flex: 1 }}>{PHASE_LABEL[o.phase]}</Text>
            {o.phase === 'waiting' && o.lastCycle?.endDate ? (
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                {o.lastCycle.cycleNo}차 종료 {o.lastCycle.endDate.slice(5).replace('-', '/')}
              </Text>
            ) : null}
          </View>
          <View style={[styles.statRow, { backgroundColor: theme.bg }]}>
            <Stat label="사이클" value={o.phase === 'waiting' ? `${st.cycleNo}차 종료` : `${st.cycleNo}차`} />
            <Stat label="T" value={String(st.t)} />
            <Stat label="잔금" value={usd(st.cash, 0)} />
            <Stat label="보유" value={`${Number(st.quantity.toFixed(6))}주`} />
          </View>
          {o.pendingCount > 0 && (
            <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 8 }}>체결 대기 주문 {o.pendingCount}건</Text>
          )}
          {o.nextRunAt && o.phase === 'running' && (
            <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 4 }}>다음 실행 {kst(o.nextRunAt)}</Text>
          )}
        </View>

        <Text style={[styles.section, { color: theme.text }]}>할 수 있는 작업</Text>
        <View style={{ gap: 8 }}>
          {ACTIONS.map((a) => {
            const enabled = a.allowed.includes(o.phase);
            const primary = enabled && a.action === primaryAction;
            return (
              <Pressable
                key={a.action}
                disabled={!enabled}
                onPress={() => setOpen(a)}
                style={({ pressed }) => [
                  styles.actionRow,
                  {
                    backgroundColor: primary ? theme.brand : theme.card,
                    borderColor: theme.border,
                    opacity: !enabled ? 0.45 : pressed ? 0.7 : 1,
                  },
                ]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ color: primary ? '#fff' : a.danger && enabled ? theme.danger : theme.text, fontSize: 15, fontWeight: '700' }}>
                    {a.title}
                  </Text>
                  <Text style={{ color: primary ? '#ffffffcc' : theme.textMuted, fontSize: 12, marginTop: 2 }}>
                    {enabled ? a.desc : BLOCKED_REASON[o.phase]}
                  </Text>
                </View>
                {enabled && <Text style={{ color: primary ? '#fff' : theme.textMuted, fontSize: 16 }}>›</Text>}
              </Pressable>
            );
          })}
        </View>

        <Text style={[styles.section, { color: theme.text }]}>최근 운영 기록</Text>
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, gap: 8 }]}>
          {o.events.length === 0 ? (
            <Text style={{ color: theme.textMuted, fontSize: 12.5 }}>아직 기록이 없어요</Text>
          ) : (
            o.events.map((e) => (
              <Text key={e.id} style={{ color: e.level === 'error' ? theme.danger : theme.text, fontSize: 12.5, lineHeight: 18 }}>
                <Text style={{ color: theme.textMuted }}>{kst(e.ts)}  </Text>
                {e.message}
              </Text>
            ))
          )}
        </View>
      </ScrollView>

      {open && (
        <OpsSheet
          def={open}
          overview={o}
          onClose={() => setOpen(null)}
          onDone={async (msg) => {
            setToast(msg);
            await Promise.all([
              qc.invalidateQueries({ queryKey: ['laofus-ops'] }),
              qc.invalidateQueries({ queryKey: ['laofus-status'] }),
              qc.invalidateQueries({ queryKey: ['laofus-live'] }),
            ]);
          }}
        />
      )}
      <AppToast open={!!toast} text={toast} onClose={() => setToast('')} />
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 2 }}>
      <Text style={{ color: theme.textMuted, fontSize: 11 }}>{label}</Text>
      <Text style={{ color: theme.text, fontSize: 13.5, fontWeight: '700' }} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

/** 작업 시트 — 서버 미리보기(점검 ✓/✗ + 바뀔 값) → [실행] → 확인 창 → 실행 결과 */
function OpsSheet({
  def,
  overview,
  onClose,
  onDone,
}: {
  def: ActionDef;
  overview: OpsOverviewDto;
  onClose: () => void;
  onDone: (message: string) => Promise<void>;
}) {
  const theme = useTheme();
  const isStart = def.action === 'start-cycle';
  const [principalText, setPrincipalText] = useState(
    isStart ? String(overview.lastCycle?.principal ?? overview.state.principal ?? '') : '',
  );
  const [principal, setPrincipal] = useState<number | undefined>(isStart ? Number(principalText) || undefined : undefined);
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<{ message: string; lines?: string[] } | null>(null);
  const [error, setError] = useState('');

  // 원금 입력은 잠깐 멈추면 다시 점검
  useEffect(() => {
    if (!isStart) return;
    const t = setTimeout(() => setPrincipal(Number(principalText.replace(/,/g, '')) || undefined), 600);
    return () => clearTimeout(t);
  }, [principalText, isStart]);

  const pq = useQuery({
    queryKey: ['laofus-ops-preview', def.action, principal],
    queryFn: () => laofusOpsApi.preview(def.action, principal),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    enabled: !result,
  });

  const exec = useMutation({
    mutationFn: () => laofusOpsApi.execute(def.action, principal),
    onSuccess: async (r) => {
      setConfirm(false);
      setResult(r);
      await onDone(r.message);
    },
    onError: (e) => {
      setConfirm(false);
      setError(getErrorMessage(e, '실행하지 못했어요'));
      void pq.refetch();
    },
  });

  const p = pq.data;
  const canRun = !!p?.canRun && !pq.isFetching;

  const cta = result ? (
    <Button display="full" size="big" onPress={onClose}>
      닫기
    </Button>
  ) : (
    <Button display="full" size="big" type={def.danger ? 'danger' : 'primary'} disabled={!canRun} onPress={() => setConfirm(true)}>
      {canRun ? ctaLabel(def.action, p) : pq.isFetching ? '점검하는 중…' : '점검을 통과해야 실행할 수 있어요'}
    </Button>
  );

  return (
    <>
    <SheetModal visible onClose={onClose} header={sheetTitle(def, overview)} cta={cta}>
      {result ? (
        <View style={{ gap: 10 }}>
          <Text style={{ color: theme.brand, fontSize: 16, fontWeight: '800' }}>{result.message}</Text>
          {result.lines && result.lines.length > 0 && <LinesBox lines={result.lines} />}
        </View>
      ) : (
        <View style={{ gap: 14 }}>
          {isStart && (
            <View style={{ gap: 6 }}>
              <TextField
                label="원금 (USD)"
                variant="box"
                keyboardType="numeric"
                value={principalText}
                onChangeText={setPrincipalText}
              />
              {p && (
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                  최소 {usd(num(p.preview.minPrincipal), 0)} (현재가 {usd(num(p.preview.price))}×48) · 예수금 한도 {usd(num(p.preview.maxPrincipal), 0)}
                </Text>
              )}
            </View>
          )}

          {pq.isLoading ? (
            <View style={{ paddingVertical: 24, alignItems: 'center' }}>
              <Loader />
              <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 8 }}>계좌를 직접 조회해 점검하고 있어요</Text>
            </View>
          ) : pq.isError ? (
            <Text style={{ color: theme.danger, fontSize: 13 }}>{getErrorMessage(pq.error, '점검하지 못했어요')}</Text>
          ) : p ? (
            <>
              <View style={{ gap: 2 }}>
                <View style={styles.row}>
                  <Text style={{ color: theme.text, fontSize: 14, fontWeight: '800', flex: 1 }}>안전 점검</Text>
                  <Text style={{ color: theme.textMuted, fontSize: 11 }}>방금 계좌 조회 · {kst(p.checkedAt)}</Text>
                </View>
                {p.checks.map((c) => (
                  <View key={c.key} style={[styles.row, { paddingVertical: 5, gap: 8 }]}>
                    <Text style={{ color: c.ok ? theme.brand : theme.danger, fontSize: 14, fontWeight: '800', width: 16 }}>{c.ok ? '✓' : '✗'}</Text>
                    <Text style={{ color: c.ok ? theme.text : theme.danger, fontSize: 13, fontWeight: '600' }}>{c.label}</Text>
                    <Text style={{ color: c.ok ? theme.textMuted : theme.danger, fontSize: 12, flex: 1, textAlign: 'right' }}>{c.detail}</Text>
                  </View>
                ))}
              </View>
              <PreviewBody def={def} p={p} />
            </>
          ) : null}

          {error ? <Text style={{ color: theme.danger, fontSize: 13 }}>{error}</Text> : null}
        </View>
      )}

    </SheetModal>
    <ConfirmDialog
      visible={confirm}
      title={confirmTitle(def.action)}
      description={confirmDesc(def.action, p)}
      confirmText={def.action === 'run' ? '주문 내기' : ctaLabel(def.action, p)}
      danger={def.action === 'run' || def.action === 'end-cycle'}
      loading={exec.isPending}
      onConfirm={() => {
        setError('');
        exec.mutate();
      }}
      onClose={() => setConfirm(false)}
    />
    </>
  );
}

function PreviewBody({ def, p }: { def: ActionDef; p: OpsPreviewDto }) {
  const theme = useTheme();
  const v = p.preview;
  const box = [styles.box, { backgroundColor: theme.bg }];
  const line = (label: string, value: string, color?: string) => (
    <View key={label} style={[styles.row, { paddingVertical: 3 }]}>
      <Text style={{ color: theme.textMuted, fontSize: 12.5, flex: 1 }}>{label}</Text>
      <Text style={{ color: color ?? theme.text, fontSize: 12.5, fontWeight: '700' }}>{value}</Text>
    </View>
  );

  if (def.action === 'start-cycle') {
    const margin = num(v.margin);
    const bad = margin !== null && margin < 0;
    return (
      <>
        <View style={box}>
          <Text style={[styles.boxTitle, { color: theme.text }]}>예수금 나눠 보기</Text>
          {line('총 USD 예수금', usd(num(v.totalCash)))}
          {line('라오어 잔금', `${usd(num(v.laofusCashBefore))} → ${usd(num(v.laofusCashAfter))}`)}
          {line('VR 몫 (예수금 − 라오어)', `${usd(num(v.vrCashBefore))} → ${usd(num(v.vrCashAfter))}`, bad ? theme.danger : undefined)}
          {num(v.dcaSpent) ? line('모으기 지출 (Pool 밖)', usd(num(v.dcaSpent))) : null}
          {line('VR 장부 Pool', `${usd(num(v.pool))} (${bad ? `${usd(-(margin ?? 0))} 부족` : `여유 ${usd(margin)}`})`, bad ? theme.danger : undefined)}
        </View>
        <View style={[styles.box, { backgroundColor: p.canRun ? theme.brandSoft : theme.danger + '15' }]}>
          {p.canRun ? (
            <>
              <Text style={[styles.boxTitle, { color: theme.brand }]}>시작하면</Text>
              <Text style={[styles.boxText, { color: theme.text }]}>
                {`${v.cycleNo}차 · T 0 · 잔금 ${usd(num(v.principal))} · 원금 ${usd(num(v.principal))}\n이월 ${num(v.carryQty)}주 @ ${usd(num(v.carryAvg))} 그대로\n${v.nextRunAt ? `다음 실행 ${kst(String(v.nextRunAt))}부터 첫 매수 주문` : '다음 예약 실행부터 첫 매수 주문'}`}
              </Text>
            </>
          ) : (
            <>
              <Text style={[styles.boxTitle, { color: theme.danger }]}>시작할 수 없어요</Text>
              <Text style={[styles.boxText, { color: theme.text }]}>
                {`원금을 ${usd(num(v.minPrincipal), 0)} ~ ${usd(num(v.maxPrincipal), 0)} 사이로 하면 예수금 점검을 통과해요.\n서버도 실행 직전에 다시 점검해서 거부해요.`}
              </Text>
            </>
          )}
        </View>
      </>
    );
  }

  if (def.action === 'end-cycle') {
    const profit = num(v.profit);
    if (profit === null) return null;
    const pct = num(v.profitPct) ?? 0;
    return (
      <>
        <View style={box}>
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>예상 순이익</Text>
          <Text style={{ color: profit >= 0 ? theme.brand : theme.danger, fontSize: 22, fontWeight: '800', marginTop: 2 }}>
            {profit >= 0 ? '+' : ''}
            {usd(profit)} ({profit >= 0 ? '+' : ''}
            {(pct * 100).toFixed(2)}%)
          </Text>
          <Text style={{ color: theme.textMuted, fontSize: 11.5, marginTop: 4 }}>
            = 잔금 {usd(num(v.cash))} − 원금 {usd(num(v.principal))} + 남은 보유 매입원가 {usd(num(v.costBasis))}
          </Text>
        </View>
        <View style={box}>
          <Text style={[styles.boxTitle, { color: theme.text }]}>종료하면</Text>
          <Text style={[styles.boxText, { color: theme.text }]}>
            {`· ${v.cycleNo}차 기록 종료 (종료일 ${v.endDate})\n· 라오어 잔금 ${usd(num(v.cash))} → $0 (VR 몫으로 넘어감)\n· 남은 ${num(v.quantity)}주 @ ${usd(num(v.avgPrice))}는 팔지 않고 기록으로 남김\n· 이후 주문 없음 → '재개 대기' 상태`}
          </Text>
        </View>
      </>
    );
  }

  if (def.action === 'pause') {
    return (
      <View style={box}>
        <Text style={[styles.boxText, { color: theme.text }]}>{String(v.note ?? '')}</Text>
      </View>
    );
  }

  if (def.action === 'resume') {
    return (
      <View style={[styles.box, { backgroundColor: theme.brandSoft }]}>
        <Text style={[styles.boxText, { color: theme.brand }]}>
          {v.nextRunAt ? `다음 실행 ${kst(String(v.nextRunAt))}부터 주문해요` : '다음 예약 실행부터 주문해요'}
        </Text>
      </View>
    );
  }

  // run
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: theme.text, fontSize: 14, fontWeight: '800' }}>낼 주문 (dry-run · 아직 주문 없음)</Text>
      {p.lines ? <LinesBox lines={p.lines} /> : <Text style={{ color: theme.textMuted, fontSize: 12.5 }}>점검을 통과하면 낼 주문을 보여 줘요</Text>}
    </View>
  );
}

function LinesBox({ lines }: { lines: string[] }) {
  return (
    <View style={[styles.box, { backgroundColor: '#191F28' }]}>
      {lines.map((l, i) => (
        <Text key={i} style={{ color: '#E5E8EB', fontSize: 11.5, lineHeight: 17 }}>
          {l}
        </Text>
      ))}
    </View>
  );
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function sheetTitle(def: ActionDef, o: OpsOverviewDto): string {
  if (def.action === 'start-cycle') return `새 사이클 시작 · ${Math.max(o.state.cycleNo, o.lastCycle?.cycleNo ?? 0) + 1}차`;
  if (def.action === 'end-cycle') return `사이클 종료 · ${o.state.cycleNo}차`;
  if (def.action === 'run') return '지금 실행 · 무한매수 (SOXL)';
  return `${def.title}`;
}

function ctaLabel(action: OpsAction, p: OpsPreviewDto | undefined): string {
  switch (action) {
    case 'start-cycle':
      return `${p?.preview.cycleNo ?? ''}차 시작`;
    case 'end-cycle':
      return `${p?.preview.cycleNo ?? ''}차 종료`;
    case 'pause':
      return '일시정지';
    case 'resume':
      return '재개';
    case 'run':
      return '실주문 내기';
  }
}

function confirmTitle(action: OpsAction): string {
  switch (action) {
    case 'start-cycle':
      return '새 사이클을 시작할까요?';
    case 'end-cycle':
      return '사이클을 종료할까요?';
    case 'pause':
      return '일시정지할까요?';
    case 'resume':
      return '재개할까요?';
    case 'run':
      return '실제 주문이 나갑니다';
  }
}

function confirmDesc(action: OpsAction, p: OpsPreviewDto | undefined): string | undefined {
  const v = p?.preview ?? {};
  switch (action) {
    case 'start-cycle':
      return `원금 ${usd(num(v.principal))}으로 ${v.cycleNo}차를 시작해요. 다음 예약 실행부터 실제 매수 주문이 나가요.`;
    case 'end-cycle':
      return `${v.cycleNo}차를 마감하고 라오어 잔금 ${usd(num(v.cash))}을 VR 몫으로 넘겨요. 되돌릴 수 없어요.`;
    case 'pause':
      return '체결 회수만 하고 새 주문은 내지 않아요. 이미 낸 대기 주문은 그대로예요.';
    case 'resume':
      return '다음 예약 실행부터 다시 주문해요.';
    case 'run': {
      const orders = (p?.lines ?? []).filter((l) => l.startsWith('[dry]')).length;
      return `미리보기 주문 ${orders}건을 지금 토스에 접수해요. 시간창을 건너뛰고 바로 내는 주문이에요.`;
    }
  }
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: { borderWidth: 1, borderRadius: 12, padding: 14 },
  row: { flexDirection: 'row', alignItems: 'center' },
  statRow: { flexDirection: 'row', borderRadius: 10, paddingVertical: 10, marginTop: 12 },
  section: { fontSize: 14, fontWeight: '800', marginTop: 20, marginBottom: 8 },
  actionRow: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  box: { borderRadius: 12, padding: 12 },
  boxTitle: { fontSize: 13, fontWeight: '800', marginBottom: 4 },
  boxText: { fontSize: 12.5, lineHeight: 19 },
});
