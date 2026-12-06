import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Button from '../../../components/ui/Button';
import SheetModal from '../../../components/sheets/SheetModal';
import { siteMemoApi, type Material, type MoveInput, type Usage } from '../../../api/site-memo';
import { parseQty, qtyText } from '../../../lib/site-memo';
import { invalidateSiteMemo } from '../../../queries/site-memo-cache';
import { getErrorMessage } from '../../../lib/error';
import { useTheme } from '../../../lib/theme';

interface Props {
  visible: boolean;
  onClose: () => void;
  material: Material | null;
  /** 있으면 그 구역 한 줄만 보여 준다 (구역 화면의 '현장 보관에서 가져오기') */
  onlyZoneId?: number;
  onDone: (result: { material: Material; usages: Usage[] }) => void;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * 구역에 나누기 — 구역마다 +/− 증감을 정한다.
 * +는 현장 보관 → 구역, −는 구역 → 현장 보관. 빼고 더하면 구역끼리 옮겨진다(보관을 거쳐 기록 2줄).
 */
export default function DistributeSheet({ visible, onClose, material, onlyZoneId, onDone }: Props) {
  const theme = useTheme();
  const qc = useQueryClient();
  const [deltas, setDeltas] = useState<Record<number, string>>({});
  const [error, setError] = useState('');

  useEffect(() => {
    if (!visible) return;
    setDeltas({});
    setError('');
  }, [visible, material?.id]);

  const save = useMutation({
    mutationFn: (moves: MoveInput[]) => siteMemoApi.distribute(material!.id, { moves }),
    onSuccess: async (res) => {
      await invalidateSiteMemo(qc);
      onClose();
      onDone(res);
    },
    onError: (e) => setError(getErrorMessage(e, '나누지 못했어요')),
  });

  if (!material) return null;

  const slots = material.slots.filter((s) => onlyZoneId === undefined || s.zoneId === onlyZoneId);
  // 입력칸은 부호 있는 문자열("-3"도 허용)
  const deltaOf = (zoneId: number) => {
    const raw = deltas[zoneId] ?? '';
    const n = parseQty(raw);
    return raw.trim().startsWith('-') ? -n : n;
  };
  const sum = round2(slots.reduce((s, z) => s + deltaOf(z.zoneId), 0));
  const storageAfter = round2(material.storage - sum);
  const belowZero = slots.find((z) => z.quantity + deltaOf(z.zoneId) < 0);
  const changed = slots.some((z) => deltaOf(z.zoneId) !== 0);
  const invalid = storageAfter < 0 || !!belowZero;

  function setDelta(zoneId: number, n: number) {
    setDeltas((prev) => ({ ...prev, [zoneId]: n === 0 ? '' : n > 0 ? `+${qtyText(n)}` : `-${qtyText(-n)}` }));
  }

  function submit() {
    // 구역 → 보관(−)을 먼저 적용해야 그만큼을 다른 구역에 더할 수 있다
    const back: MoveInput[] = [];
    const out: MoveInput[] = [];
    for (const z of slots) {
      const d = deltaOf(z.zoneId);
      if (d < 0) back.push({ fromZoneId: z.zoneId, toZoneId: null, amount: -d });
      if (d > 0) out.push({ fromZoneId: null, toZoneId: z.zoneId, amount: d });
    }
    setError('');
    save.mutate([...back, ...out]);
  }

  const unit = material.unit;
  const movedOut = round2(slots.reduce((s, z) => s + Math.max(0, deltaOf(z.zoneId)), 0));

  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      header={`${onlyZoneId !== undefined ? '현장 보관에서 가져오기' : '구역에 나누기'} · ${material.name}`}
      cta={
        <View style={{ gap: 8 }}>
          {error ? <Text style={{ color: theme.danger, fontSize: 12.5, textAlign: 'center' }}>{error}</Text> : null}
          <Button display="full" size="big" loading={save.isPending} disabled={!changed || invalid} onPress={submit}>
            {movedOut > 0 ? `${qtyText(movedOut)}${unit} 나누기` : '저장'}
          </Button>
        </View>
      }
    >
      <View style={[styles.storageBox, { backgroundColor: theme.brandSoft }]}>
        <View>
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>지금 현장 보관</Text>
          <Text style={{ color: theme.text, fontSize: 22, fontWeight: '800', marginTop: 2 }}>
            {qtyText(material.storage)}
            <Text style={{ fontSize: 13, fontWeight: '600' }}> {unit}</Text>
          </Text>
        </View>
        <Text style={{ color: theme.textMuted, fontSize: 20 }}>→</Text>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>나눈 뒤 보관</Text>
          <Text style={{ color: storageAfter < 0 ? theme.danger : theme.brand, fontSize: 22, fontWeight: '800', marginTop: 2 }}>
            {qtyText(storageAfter)}
            <Text style={{ fontSize: 13, fontWeight: '600' }}> {unit}</Text>
          </Text>
        </View>
      </View>

      {slots.length === 0 ? (
        <Text style={{ color: theme.textMuted, fontSize: 13.5, marginTop: 18, textAlign: 'center' }}>
          구역이 없어요. 현장 화면의 구역 탭에서 먼저 구역을 추가하세요.
        </Text>
      ) : (
        <>
          <Text style={[styles.label, { color: theme.textMuted }]}>구역별로 더하거나 빼기</Text>
          {slots.map((z, i) => {
            const d = deltaOf(z.zoneId);
            const after = round2(z.quantity + d);
            return (
              <View key={z.zoneId} style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}>
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={{ color: theme.text, fontSize: 15, fontWeight: '800' }} numberOfLines={1}>
                    {z.zoneName}
                  </Text>
                  <Text style={{ color: d !== 0 ? (after < 0 ? theme.danger : theme.brand) : theme.textMuted, fontSize: 12 }}>
                    {d !== 0 ? `지금 ${qtyText(z.quantity)} → ${qtyText(after)}${unit}` : `지금 ${qtyText(z.quantity)}${unit}`}
                  </Text>
                </View>
                <View style={[styles.stepper, { backgroundColor: theme.bg }]}>
                  <Pressable onPress={() => setDelta(z.zoneId, round2(d - 1))} style={styles.stepBtn} hitSlop={6}>
                    <Text style={[styles.stepText, { color: theme.text }]}>−</Text>
                  </Pressable>
                  <TextInput
                    style={[styles.deltaInput, { color: d === 0 ? theme.text : theme.brand }]}
                    value={deltas[z.zoneId] ?? ''}
                    onChangeText={(t) => setDeltas((prev) => ({ ...prev, [z.zoneId]: t }))}
                    placeholder="0"
                    placeholderTextColor={theme.textMuted}
                    keyboardType="numbers-and-punctuation"
                    selectTextOnFocus
                  />
                  <Pressable onPress={() => setDelta(z.zoneId, round2(d + 1))} style={styles.stepBtn} hitSlop={6}>
                    <Text style={[styles.stepText, { color: theme.text }]}>+</Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
          {material.storage > 0 && onlyZoneId !== undefined && (
            <Pressable onPress={() => setDelta(onlyZoneId, material.storage)} style={[styles.allBtn, { backgroundColor: theme.bg }]}>
              <Text style={{ color: theme.brand, fontSize: 13.5, fontWeight: '800' }}>보관 {qtyText(material.storage)}{unit} 전부 가져오기</Text>
            </Pressable>
          )}
          <Text style={{ color: invalid ? theme.danger : theme.textMuted, fontSize: 12, marginTop: 12, lineHeight: 18 }}>
            {storageAfter < 0
              ? `현장 보관(${qtyText(material.storage)}${unit})보다 많이 나눌 수 없어요`
              : belowZero
                ? `${belowZero.zoneName}에 남은 ${qtyText(belowZero.quantity)}${unit}보다 많이 뺄 수 없어요`
                : '빼면(−) 그 구역 남은 양이 현장 보관으로 돌아가요. 한 구역에서 빼고 다른 구역에 더하면 옮겨져요.'}
          </Text>
        </>
      )}
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  storageBox: { borderRadius: 14, padding: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { fontSize: 12.5, fontWeight: '600', marginTop: 18, marginBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  stepper: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, height: 44 },
  stepBtn: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 22, fontWeight: '700' },
  deltaInput: { width: 56, height: 44, textAlign: 'center', fontSize: 16, fontWeight: '800' },
  allBtn: { marginTop: 10, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
});
