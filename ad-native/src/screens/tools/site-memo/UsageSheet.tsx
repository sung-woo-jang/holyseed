import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Button from '../../../components/ui/Button';
import TextButton from '../../../components/ui/TextButton';
import ConfirmDialog from '../../../components/common/ConfirmDialog';
import DatePicker from '../../../components/common/DatePicker';
import SheetModal from '../../../components/sheets/SheetModal';
import { siteMemoApi, type Material, type Usage } from '../../../api/site-memo';
import { dateLabel, parseQty, qtyText } from '../../../lib/site-memo';
import { todayLocal } from '../../../lib/date';
import { invalidateSiteMemo } from '../../../queries/site-memo-cache';
import { getErrorMessage } from '../../../lib/error';
import { useTheme } from '../../../lib/theme';

type Mode = 'USE' | 'RESTOCK';

interface Props {
  visible: boolean;
  onClose: () => void;
  material: Material | null;
  /** 처음 골라 둘 칸 — 구역 id, null이면 현장 보관, 없으면 남은 양이 있는 첫 칸 */
  initialZoneId?: number | null;
  /** 처음 모드 (기본: 남은 양이 있으면 사용) */
  initialMode?: Mode;
  /** 기록이 저장된 뒤 호출 — 호출한 쪽에서 되돌리기 토스트를 띄운다 */
  onRecorded: (result: { material: Material; usage: Usage }, mode: Mode) => void;
  onEditInfo?: (m: Material) => void;
  onShowHistory?: (m: Material) => void;
}

/** 사용할 칸 목록 — 현장 보관 + 구역들 (남은 양 있는 것만, 단 처음 골라 둔 칸은 0이어도 보여 준다) */
function slotOptions(m: Material, keep: number | null | undefined) {
  const all = [
    { zoneId: null as number | null, name: '현장 보관', quantity: m.storage },
    ...m.slots.map((s) => ({ zoneId: s.zoneId as number | null, name: s.zoneName, quantity: s.quantity })),
  ];
  return all.filter((o) => o.quantity > 0 || o.zoneId === keep);
}

const QUICK_USE = [1, 2, 3, 5];
const QUICK_RESTOCK = [1, 2, 5, 10];

export default function UsageSheet({ visible, onClose, material, initialZoneId, initialMode, onRecorded, onEditInfo, onShowHistory }: Props) {
  const theme = useTheme();
  const qc = useQueryClient();

  const [mode, setMode] = useState<Mode>('USE');
  const [zoneId, setZoneId] = useState<number | null>(null);
  const [amount, setAmount] = useState('1');
  const [memo, setMemo] = useState('');
  const [date, setDate] = useState(todayLocal());
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [error, setError] = useState('');

  // 열릴 때마다 초기화 (남은 양이 없으면 입고 모드로 시작)
  useEffect(() => {
    if (!visible || !material) return;
    const opts = slotOptions(material, initialZoneId);
    const pick = initialZoneId !== undefined ? initialZoneId : (opts[0]?.zoneId ?? null);
    setZoneId(pick);
    setMode(initialMode ?? (material.remaining > 0 ? 'USE' : 'RESTOCK'));
    setAmount('1');
    setMemo('');
    setDate(todayLocal());
    setDatePickerOpen(false);
    setConfirmAll(false);
    setError('');
  }, [visible, material?.id, initialZoneId, initialMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const record = useMutation({
    mutationFn: ({ m, qty }: { m: Mode; qty: number }) => {
      const dto = { amount: qty, memo: memo.trim() || undefined, usedOn: date };
      return m === 'USE' ? siteMemoApi.useMaterial(material!.id, { ...dto, zoneId }) : siteMemoApi.restockMaterial(material!.id, dto);
    },
    onSuccess: async (res, vars) => {
      await invalidateSiteMemo(qc);
      setConfirmAll(false);
      onClose();
      onRecorded(res, vars.m);
    },
    onError: (e) => {
      setConfirmAll(false);
      setError(getErrorMessage(e, '기록하지 못했어요'));
    },
  });

  if (!material) return null;

  const unit = material.unit;
  const qty = parseQty(amount);
  const isUse = mode === 'USE';
  const options = slotOptions(material, zoneId);
  const slot = options.find((o) => o.zoneId === zoneId) ?? { zoneId: null, name: '현장 보관', quantity: material.storage };
  const have = isUse ? slot.quantity : material.storage;
  const next = isUse ? have - qty : have + qty;
  const tooMuch = isUse && qty > have;
  const canSubmit = qty > 0 && !tooMuch && (!isUse || options.length > 0);
  const slotName = isUse ? slot.name : '현장 보관';

  function step(delta: number) {
    setAmount(qtyText(Math.max(0, parseQty(amount) + delta)));
  }

  const cell = (label: string, value: number, emphasis = false) => (
    <View style={[styles.cell, { backgroundColor: theme.bg }]}>
      <Text style={{ color: theme.textMuted, fontSize: 12, fontWeight: '600' }}>{label}</Text>
      <Text style={{ color: emphasis ? theme.brand : theme.text, fontSize: 20, fontWeight: '800', marginTop: 4 }}>
        {qtyText(value)}
        <Text style={{ fontSize: 12, fontWeight: '600', color: theme.textMuted }}> {unit}</Text>
      </Text>
    </View>
  );

  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      header={material.name}
      overlay={
        <>
          <DatePicker visible={datePickerOpen} value={date} maxDate={todayLocal()} onSelect={setDate} onClose={() => setDatePickerOpen(false)} />
          <ConfirmDialog
            visible={confirmAll}
            title="다 썼어요?"
            description={`${slotName}에 남은 ${material.name} ${qtyText(have)}${unit}를 모두 쓴 것으로 기록해요. 기록은 되돌릴 수 있어요.`}
            confirmText="다 썼어요"
            loading={record.isPending}
            onConfirm={() => record.mutate({ m: 'USE', qty: have })}
            onClose={() => setConfirmAll(false)}
          />
        </>
      }
      cta={
        <View style={{ gap: 8 }}>
          {error ? <Text style={{ color: theme.danger, fontSize: 12.5, textAlign: 'center' }}>{error}</Text> : null}
          <Button
            display="full"
            size="big"
            loading={record.isPending}
            disabled={!canSubmit}
            onPress={() => {
              setError('');
              record.mutate({ m: mode, qty });
            }}
          >
            {isUse ? '사용 기록' : '입고 기록'}
          </Button>
        </View>
      }
    >
      {material.spec ? <Text style={{ color: theme.textMuted, fontSize: 12.5, marginBottom: 10 }}>{material.spec}</Text> : null}

      <View style={styles.cells}>
        {cell('현장 남음', material.remaining, true)}
        {cell('사용', material.used)}
        {cell('총', material.total)}
      </View>

      <View style={[styles.segment, { backgroundColor: theme.bg }]}>
        {(['USE', 'RESTOCK'] as const).map((m) => {
          const on = mode === m;
          return (
            <Pressable
              key={m}
              onPress={() => {
                setMode(m);
                setAmount('1');
                setError('');
              }}
              style={[styles.segBtn, on && { backgroundColor: theme.card }]}
            >
              <Text style={{ color: on ? theme.text : theme.textMuted, fontSize: 14, fontWeight: '800' }}>{m === 'USE' ? '사용' : '입고'}</Text>
            </Pressable>
          );
        })}
      </View>

      {isUse ? (
        <>
          <Text style={[styles.label, { color: theme.textMuted }]}>어느 칸에서 썼나요</Text>
          {options.length === 0 ? (
            <Text style={{ color: theme.textMuted, fontSize: 13 }}>남은 양이 없어요. 입고를 먼저 기록하세요.</Text>
          ) : (
            <View style={styles.chips}>
              {options.map((o) => {
                const on = o.zoneId === zoneId;
                return (
                  <Pressable
                    key={o.zoneId ?? 'storage'}
                    onPress={() => {
                      setZoneId(o.zoneId);
                      setError('');
                    }}
                    style={[styles.slotChip, { borderColor: on ? theme.brand : theme.border, backgroundColor: on ? theme.brandSoft : theme.card }]}
                  >
                    <Text style={{ color: on ? theme.brand : theme.text, fontSize: 13.5, fontWeight: '800' }} numberOfLines={1}>
                      {o.name}
                    </Text>
                    <Text style={{ color: on ? theme.brand : theme.textMuted, fontSize: 11.5, marginTop: 2 }}>남음 {qtyText(o.quantity)}</Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </>
      ) : (
        <Text style={{ color: theme.textMuted, fontSize: 12.5, marginTop: 14 }}>들어온 양은 현장 보관으로 들어가요. 구역에는 나누기로 보내세요.</Text>
      )}

      <Text style={[styles.label, { color: theme.textMuted }]}>{isUse ? '이번에 쓴 양' : '새로 들어온 양'}</Text>
      <View style={styles.qtyRow}>
        <Pressable onPress={() => step(-1)} style={[styles.stepBtn, { backgroundColor: theme.bg, borderColor: theme.border }]}>
          <Text style={[styles.stepText, { color: theme.text }]}>−</Text>
        </Pressable>
        <TextInput
          style={[styles.qtyInput, { backgroundColor: theme.bg, color: theme.text }]}
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
          selectTextOnFocus
        />
        <Pressable onPress={() => step(1)} style={[styles.stepBtn, { backgroundColor: theme.bg, borderColor: theme.border }]}>
          <Text style={[styles.stepText, { color: theme.text }]}>+</Text>
        </Pressable>
      </View>

      <View style={[styles.chips, { marginTop: 10 }]}>
        {(isUse ? QUICK_USE.filter((n) => n <= have) : QUICK_RESTOCK).map((n) => {
          const on = qty === n;
          return (
            <Pressable key={n} onPress={() => setAmount(String(n))} style={[styles.chip, { backgroundColor: on ? theme.text : theme.bg }]}>
              <Text style={{ color: on ? theme.card : theme.text, fontSize: 14, fontWeight: '700' }}>{n}</Text>
            </Pressable>
          );
        })}
        {isUse && have > 0 && (
          <Pressable onPress={() => setConfirmAll(true)} style={[styles.chip, { backgroundColor: theme.brandSoft }]}>
            <Text style={{ color: theme.brand, fontSize: 14, fontWeight: '800' }}>다 썼어요</Text>
          </Pressable>
        )}
      </View>

      <Text style={{ color: tooMuch ? theme.danger : theme.textMuted, fontSize: 13.5, fontWeight: '600', marginTop: 12 }}>
        {tooMuch
          ? `${slotName} 남은 ${qtyText(have)}${unit}보다 많이 쓸 수 없어요`
          : `${slotName} 남음 ${qtyText(have)} → ${qtyText(Math.max(0, next))}${unit}  ·  현장 남음 ${qtyText(material.remaining)} → ${qtyText(
              Math.max(0, isUse ? material.remaining - qty : material.remaining + qty),
            )}${unit}`}
      </Text>

      <View style={styles.memoRow}>
        <TextInput
          style={[styles.input, { flex: 1, backgroundColor: theme.bg, color: theme.text }]}
          value={memo}
          onChangeText={setMemo}
          placeholder="메모 (선택)"
          placeholderTextColor={theme.textMuted}
          maxLength={500}
        />
        <Pressable onPress={() => setDatePickerOpen(true)} style={[styles.dateBtn, { backgroundColor: theme.bg }]}>
          <Text style={{ color: theme.text, fontSize: 14, fontWeight: '700' }}>{date === todayLocal() ? '오늘' : dateLabel(date)} ▾</Text>
        </Pressable>
      </View>

      {(onShowHistory || onEditInfo) && (
        <View style={styles.links}>
          {onShowHistory ? (
            <TextButton color={theme.textMuted} onPress={() => onShowHistory(material)}>
              기록 보기
            </TextButton>
          ) : (
            <View />
          )}
          {onEditInfo && (
            <TextButton color={theme.textMuted} onPress={() => onEditInfo(material)}>
              정보 수정
            </TextButton>
          )}
        </View>
      )}
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  cells: { flexDirection: 'row', gap: 8 },
  cell: { flex: 1, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 12 },
  segment: { flexDirection: 'row', borderRadius: 12, padding: 4, marginTop: 16 },
  segBtn: { flex: 1, height: 40, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 12.5, fontWeight: '600', marginTop: 16, marginBottom: 8 },
  qtyRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepBtn: { width: 64, height: 56, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 28, fontWeight: '700', lineHeight: 32 },
  qtyInput: { flex: 1, height: 56, borderRadius: 14, textAlign: 'center', fontSize: 24, fontWeight: '800' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minWidth: 52, height: 44, paddingHorizontal: 14, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  slotChip: { minWidth: 96, maxWidth: 160, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12, borderWidth: 1.5, alignItems: 'center' },
  memoRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
  input: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15 },
  dateBtn: { borderRadius: 12, paddingHorizontal: 14, justifyContent: 'center' },
  links: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 12 },
});
