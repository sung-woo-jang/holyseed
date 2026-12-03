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
  /** 기록이 저장된 뒤 호출 — 호출한 쪽에서 되돌리기 토스트를 띄운다 */
  onRecorded: (result: { material: Material; usage: Usage }, mode: Mode) => void;
  onEditInfo: (m: Material) => void;
  onShowHistory: (m: Material) => void;
}

const QUICK_USE = [1, 2, 3, 5];
const QUICK_RESTOCK = [1, 2, 5, 10];

export default function UsageSheet({ visible, onClose, material, onRecorded, onEditInfo, onShowHistory }: Props) {
  const theme = useTheme();
  const qc = useQueryClient();

  const [mode, setMode] = useState<Mode>('USE');
  const [amount, setAmount] = useState('1');
  const [memo, setMemo] = useState('');
  const [date, setDate] = useState(todayLocal());
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [error, setError] = useState('');

  // 열릴 때마다 초기화 (미사용이 0이면 입고 모드로 시작)
  useEffect(() => {
    if (!visible || !material) return;
    setMode(material.unused > 0 ? 'USE' : 'RESTOCK');
    setAmount('1');
    setMemo('');
    setDate(todayLocal());
    setDatePickerOpen(false);
    setConfirmAll(false);
    setError('');
  }, [visible, material?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const record = useMutation({
    mutationFn: ({ m, qty }: { m: Mode; qty: number }) => {
      const dto = { amount: qty, memo: memo.trim() || undefined, usedOn: date };
      return m === 'USE' ? siteMemoApi.useMaterial(material!.id, dto) : siteMemoApi.restockMaterial(material!.id, dto);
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
  const next = isUse ? material.unused - qty : material.unused + qty;
  const tooMuch = isUse && qty > material.unused;
  const canSubmit = qty > 0 && !tooMuch;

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
            description={`${material.name} 미사용 ${qtyText(material.unused)}${unit}를 모두 쓴 것으로 기록해요. 기록은 되돌릴 수 있어요.`}
            confirmText="다 썼어요"
            loading={record.isPending}
            onConfirm={() => record.mutate({ m: 'USE', qty: material.unused })}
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
        {cell('미사용', material.unused, true)}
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
        {(isUse ? QUICK_USE.filter((n) => n <= material.unused) : QUICK_RESTOCK).map((n) => {
          const on = qty === n;
          return (
            <Pressable key={n} onPress={() => setAmount(String(n))} style={[styles.chip, { backgroundColor: on ? theme.text : theme.bg }]}>
              <Text style={{ color: on ? theme.card : theme.text, fontSize: 14, fontWeight: '700' }}>{n}</Text>
            </Pressable>
          );
        })}
        {isUse && material.unused > 0 && (
          <Pressable onPress={() => setConfirmAll(true)} style={[styles.chip, { backgroundColor: theme.brandSoft }]}>
            <Text style={{ color: theme.brand, fontSize: 14, fontWeight: '800' }}>다 썼어요</Text>
          </Pressable>
        )}
      </View>

      <Text style={{ color: tooMuch ? theme.danger : theme.textMuted, fontSize: 13.5, fontWeight: '600', marginTop: 12 }}>
        {tooMuch
          ? `미사용 ${qtyText(material.unused)}${unit}보다 많이 쓸 수 없어요`
          : `미사용 ${qtyText(material.unused)} → ${qtyText(Math.max(0, next))}${unit}`}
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

      <View style={styles.links}>
        <TextButton color={theme.textMuted} onPress={() => onShowHistory(material)}>
          사용 기록 보기
        </TextButton>
        <TextButton color={theme.textMuted} onPress={() => onEditInfo(material)}>
          정보 수정
        </TextButton>
      </View>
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
  memoRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
  input: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15 },
  dateBtn: { borderRadius: 12, paddingHorizontal: 14, justifyContent: 'center' },
  links: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 12 },
});
