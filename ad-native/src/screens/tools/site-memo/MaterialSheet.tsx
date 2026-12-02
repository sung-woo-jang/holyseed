import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Button from '../../../components/ui/Button';
import SheetModal from '../../../components/sheets/SheetModal';
import { siteMemoApi, type Material, type MaterialStatus, type SitePhoto, type SiteWorkType } from '../../../api/site-memo';
import { STATUS_COLOR, STATUS_LABEL, STATUS_ORDER, UNITS, qtyText } from '../../../lib/site-memo';
import { invalidateSiteMemo } from '../../../queries/site-memo-cache';
import { getErrorMessage } from '../../../lib/error';
import { useTheme } from '../../../lib/theme';

interface Props {
  visible: boolean;
  onClose: () => void;
  zoneId: number;
  zoneName: string;
  workType: SiteWorkType;
  siblings: { id: number; name: string }[];
  /** 있으면 수정, 없으면 추가 */
  material?: Material | null;
  /** 추가 모드에서 처음 선택해 둘 이름 */
  initialName?: string;
  onToast: (text: string) => void;
}

const MAX_PHOTOS = 10;

export default function MaterialSheet({ visible, onClose, zoneId, zoneName, workType, siblings, material, initialName, onToast }: Props) {
  const theme = useTheme();
  const qc = useQueryClient();
  const editing = !!material;

  const [name, setName] = useState('');
  const [spec, setSpec] = useState('');
  const [qty, setQty] = useState('1');
  const [unit, setUnit] = useState('통');
  const [status, setStatus] = useState<MaterialStatus>('NEW');
  const [memo, setMemo] = useState('');
  const [photos, setPhotos] = useState<SitePhoto[]>([]);
  const [targetZone, setTargetZone] = useState(zoneId);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const presetsQ = useQuery({ queryKey: ['site-memo', 'presets'], queryFn: siteMemoApi.presets, enabled: visible });
  const presets = (presetsQ.data ?? []).filter((p) => p.workType === workType && !p.hidden);

  // 시트가 열릴 때마다 대상 자재 값으로 채운다
  useEffect(() => {
    if (!visible) return;
    setError('');
    setTargetZone(zoneId);
    if (material) {
      setName(material.name);
      setSpec(material.spec ?? '');
      setQty(qtyText(material.quantity));
      setUnit(material.unit);
      setStatus(material.status);
      setMemo(material.memo ?? '');
      setPhotos(material.photos ?? []);
    } else {
      setName(initialName ?? '');
      setSpec('');
      setQty('1');
      setUnit('통');
      setStatus('NEW');
      setMemo('');
      setPhotos([]);
    }
  }, [visible, material, zoneId, initialName]);

  function pickPreset(p: { name: string; defaultUnit: string }) {
    setName(p.name);
    setUnit(p.defaultUnit);
  }

  function step(delta: number) {
    const n = Number(qty.replace(/[^0-9.]/g, '')) || 0;
    setQty(qtyText(Math.max(0, n + delta)));
  }

  async function pickPhotos(fromCamera: boolean) {
    const remaining = MAX_PHOTOS - photos.length;
    if (remaining <= 0) return;
    try {
      const perm = fromCamera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setError(fromCamera ? '카메라 권한이 필요해요' : '사진 접근 권한이 필요해요');
        return;
      }
      const result = fromCamera
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.7 })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ImagePicker.MediaTypeOptions.Images,
            allowsMultipleSelection: true,
            selectionLimit: Math.min(remaining, 5),
            quality: 0.7,
          });
      if (result.canceled || result.assets.length === 0) return;
      setUploading(true);
      const files = result.assets.map((a, i) => {
        const ext = (a.mimeType?.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
        return { uri: a.uri, name: `site_${Date.now()}_${i}.${ext}`, type: a.mimeType || 'image/jpeg' };
      });
      const uploaded = await siteMemoApi.uploadPhotos(files);
      setPhotos((prev) => [...prev, ...uploaded].slice(0, MAX_PHOTOS));
    } catch (e) {
      setError(getErrorMessage(e, '사진 업로드에 실패했어요'));
    } finally {
      setUploading(false);
    }
  }

  const save = useMutation({
    mutationFn: async (keepOpen: boolean) => {
      const quantity = Number(qty.replace(/[^0-9.]/g, '')) || 0;
      const base = { name: name.trim(), spec: spec.trim(), quantity, unit: unit.trim() || '개', status, memo: memo.trim(), photos };
      if (material) {
        await siteMemoApi.updateMaterial(material.id, { ...base, spec: base.spec || null, memo: base.memo || null, zoneId: targetZone });
      } else {
        await siteMemoApi.createMaterial({ ...base, zoneId });
      }
      return keepOpen;
    },
    onSuccess: async (keepOpen) => {
      await invalidateSiteMemo(qc);
      if (keepOpen) {
        // 같은 자재를 상태만 바꿔 연달아 넣는 경우를 위해 자재·단위·상태는 남기고 수량·사진·메모만 비운다
        setQty('1');
        setPhotos([]);
        setMemo('');
        onToast('추가했어요. 이어서 입력하세요');
      } else {
        onClose();
      }
    },
    onError: (e) => setError(getErrorMessage(e, '저장에 실패했어요')),
  });

  function submit(keepOpen: boolean) {
    if (!name.trim()) {
      setError('자재 이름을 입력하거나 고르세요');
      return;
    }
    setError('');
    save.mutate(keepOpen);
  }

  const bigBtn = { backgroundColor: theme.bg, borderColor: theme.border };

  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      header={`${editing ? '자재 수정' : '자재 추가'} · ${zoneName}`}
      cta={
        <View style={{ gap: 8 }}>
          {error ? <Text style={{ color: theme.danger, fontSize: 12.5, textAlign: 'center' }}>{error}</Text> : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {!editing && (
              <View style={{ flex: 1 }}>
                <Button display="full" size="big" style="weak" disabled={save.isPending} onPress={() => submit(true)}>
                  저장하고 하나 더
                </Button>
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Button display="full" size="big" loading={save.isPending} onPress={() => submit(false)}>
                저장
              </Button>
            </View>
          </View>
        </View>
      }
    >
      <Text style={[styles.label, { color: theme.textMuted }]}>자재</Text>
      <View style={styles.chips}>
        {presets.map((p) => {
          const active = name === p.name;
          return (
            <Pressable
              key={p.id}
              onPress={() => pickPreset(p)}
              style={[styles.chip, { borderColor: active ? theme.brand : theme.border, backgroundColor: active ? theme.brandSoft : theme.card }]}
            >
              <Text style={{ color: active ? theme.brand : theme.text, fontSize: 14, fontWeight: active ? '800' : '500' }}>{active ? '✓ ' : ''}{p.name}</Text>
            </Pressable>
          );
        })}
      </View>
      <TextInput
        style={[styles.input, { backgroundColor: theme.bg, color: theme.text, marginTop: 10 }]}
        value={name}
        onChangeText={setName}
        placeholder="직접 입력"
        placeholderTextColor={theme.textMuted}
        maxLength={100}
      />
      <TextInput
        style={[styles.input, { backgroundColor: theme.bg, color: theme.text, marginTop: 8 }]}
        value={spec}
        onChangeText={setSpec}
        placeholder="규격 (예: 20kg 세트)"
        placeholderTextColor={theme.textMuted}
        maxLength={100}
      />

      <Text style={[styles.label, { color: theme.textMuted, marginTop: 18 }]}>수량 · 단위</Text>
      <View style={styles.qtyRow}>
        <Pressable onPress={() => step(-1)} style={[styles.stepBtn, bigBtn]}>
          <Text style={[styles.stepText, { color: theme.text }]}>−</Text>
        </Pressable>
        <TextInput
          style={[styles.qtyInput, { backgroundColor: theme.bg, color: theme.text }]}
          value={qty}
          onChangeText={setQty}
          keyboardType="decimal-pad"
          selectTextOnFocus
        />
        <Pressable onPress={() => step(1)} style={[styles.stepBtn, bigBtn]}>
          <Text style={[styles.stepText, { color: theme.text }]}>+</Text>
        </Pressable>
      </View>
      <View style={[styles.chips, { marginTop: 10 }]}>
        {UNITS.map((u) => {
          const active = unit === u;
          return (
            <Pressable
              key={u}
              onPress={() => setUnit(u)}
              style={[styles.unitChip, { backgroundColor: active ? theme.text : theme.bg }]}
            >
              <Text style={{ color: active ? theme.card : theme.text, fontSize: 14, fontWeight: '700' }}>{u}</Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={[styles.label, { color: theme.textMuted, marginTop: 18 }]}>상태</Text>
      <View style={styles.statusGrid}>
        {STATUS_ORDER.map((s) => {
          const active = status === s;
          const c = STATUS_COLOR[s];
          return (
            <Pressable
              key={s}
              onPress={() => setStatus(s)}
              style={[styles.statusBtn, { backgroundColor: active ? c.bg : theme.bg, borderColor: active ? c.fg : 'transparent' }]}
            >
              <Text style={{ color: active ? c.fg : theme.textMuted, fontSize: 15, fontWeight: '800' }}>{active ? '✓ ' : ''}{STATUS_LABEL[s]}</Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={[styles.label, { color: theme.textMuted, marginTop: 18 }]}>사진 ({photos.length}/{MAX_PHOTOS})</Text>
      <View style={styles.chips}>
        <Pressable onPress={() => pickPhotos(true)} disabled={uploading} style={[styles.photoBox, { borderColor: theme.border, backgroundColor: theme.bg }]}>
          {uploading ? <ActivityIndicator color={theme.brand} /> : <Text style={{ color: theme.text, fontSize: 13, fontWeight: '700' }}>촬영</Text>}
        </Pressable>
        <Pressable onPress={() => pickPhotos(false)} disabled={uploading} style={[styles.photoBox, { borderColor: theme.border, backgroundColor: theme.bg }]}>
          <Text style={{ color: theme.text, fontSize: 13, fontWeight: '700' }}>앨범</Text>
        </Pressable>
        {photos.map((p) => (
          <Pressable key={p.filename} onPress={() => setPhotos((prev) => prev.filter((x) => x.filename !== p.filename))}>
            <Image source={{ uri: p.url }} style={styles.photoBox} />
            <View style={styles.photoX}>
              <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>✕</Text>
            </View>
          </Pressable>
        ))}
      </View>

      <TextInput
        style={[styles.input, { backgroundColor: theme.bg, color: theme.text, marginTop: 14, minHeight: 64, textAlignVertical: 'top' }]}
        value={memo}
        onChangeText={setMemo}
        placeholder="메모 (예: 뚜껑 굳음, 비 맞음)"
        placeholderTextColor={theme.textMuted}
        multiline
        maxLength={2000}
      />

      {editing && siblings.length > 1 && (
        <>
          <Text style={[styles.label, { color: theme.textMuted, marginTop: 18 }]}>구역 옮기기</Text>
          <View style={styles.chips}>
            {siblings.map((z) => {
              const active = targetZone === z.id;
              return (
                <Pressable
                  key={z.id}
                  onPress={() => setTargetZone(z.id)}
                  style={[styles.chip, { borderColor: active ? theme.brand : theme.border, backgroundColor: active ? theme.brandSoft : theme.card }]}
                >
                  <Text style={{ color: active ? theme.brand : theme.text, fontSize: 14, fontWeight: active ? '800' : '500' }}>{z.name}</Text>
                </Pressable>
              );
            })}
          </View>
        </>
      )}
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 12.5, fontWeight: '600', marginBottom: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 11, borderRadius: 999, borderWidth: 1.5 },
  unitChip: { minWidth: 52, height: 44, paddingHorizontal: 14, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  input: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15 },
  qtyRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepBtn: { width: 64, height: 56, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 28, fontWeight: '700', lineHeight: 32 },
  qtyInput: { flex: 1, height: 56, borderRadius: 14, textAlign: 'center', fontSize: 24, fontWeight: '800' },
  statusGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statusBtn: { width: '48%', height: 56, borderRadius: 14, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  photoBox: { width: 64, height: 64, borderRadius: 12, borderWidth: 1, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  photoX: { position: 'absolute', top: -4, right: -4, width: 20, height: 20, borderRadius: 10, backgroundColor: 'rgba(25,31,40,0.85)', alignItems: 'center', justifyContent: 'center' },
});
