import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Button from '../../components/ui/Button';
import SheetModal from '../../components/sheets/SheetModal';
import { investDiaryApi, type InvestEntryDto } from '../../api/invest-diary';
import { addKeyword, dayLabel, KEYWORD_MAX_LEN, KEYWORDS_MAX } from '../../lib/invest-diary';
import { KeywordChip } from './DayCard';
import { getErrorMessage } from '../../lib/error';
import { useTheme } from '../../lib/theme';

const MAX_PHOTOS = 5;
const MAX_CHARS = 2000;

interface Props {
  visible: boolean;
  onClose: () => void;
  date: string;
  entry: InvestEntryDto | null;
}

/** 일기 작성·수정 시트 — 글·키워드·사진 모두 선택. 하루 한 편이라 같은 날 다시 저장하면 수정이 된다 */
export default function EntrySheet({ visible, onClose, date, entry }: Props) {
  const theme = useTheme();
  const qc = useQueryClient();
  const [content, setContent] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [keywords, setKeywords] = useState<string[]>([]);
  const [kwInput, setKwInput] = useState('');
  // 자주 쓴 키워드 — 표기를 맞추도록 추천 칩으로 보여 준다
  const known = useQuery({ queryKey: ['invest-diary', 'keywords'], queryFn: investDiaryApi.keywords, enabled: visible });
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setContent(entry?.content ?? '');
    setPhotos(entry?.photos ?? []);
    setKeywords(entry?.keywords ?? []);
    setKwInput('');
    setError(null);
  }, [visible, entry]);

  const save = useMutation({
    // 입력칸에 치다 만 키워드도 함께 저장
    mutationFn: () => investDiaryApi.saveEntry({ date, content, photos, keywords: addKeyword(keywords, kwInput) }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['invest-diary'] });
      onClose();
    },
    onError: (e) => setError(getErrorMessage(e, '저장하지 못했어요')),
  });

  const pick = async (fromCamera: boolean) => {
    setError(null);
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
            selectionLimit: remaining,
            quality: 0.7,
          });
      if (result.canceled || result.assets.length === 0) return;
      setUploading(true);
      const files = result.assets.map((a, i) => {
        const ext = (a.mimeType?.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
        return { uri: a.uri, name: `invest_${Date.now()}_${i}.${ext}`, type: a.mimeType || 'image/jpeg' };
      });
      const urls = await investDiaryApi.uploadPhotos(files);
      setPhotos((prev) => [...prev, ...urls].slice(0, MAX_PHOTOS));
    } catch (e) {
      setError(getErrorMessage(e, '사진 업로드에 실패했어요'));
    } finally {
      setUploading(false);
    }
  };

  const empty = content.trim() === '' && photos.length === 0 && keywords.length === 0 && kwInput.trim() === '';
  const commitKw = (raw: string) => {
    setKeywords((prev) => addKeyword(prev, raw));
    setKwInput('');
  };
  // 쉼표를 치면 그 앞까지를 키워드로 넣는다
  const onKwChange = (t: string) => {
    if (!t.includes(',')) return setKwInput(t);
    const parts = t.split(',');
    const rest = parts.pop() ?? '';
    setKeywords((prev) => parts.reduce(addKeyword, prev));
    setKwInput(rest);
  };
  const suggestions = (known.data ?? [])
    .filter((k) => !keywords.some((x) => x.toLowerCase() === k.keyword.toLowerCase()))
    .filter((k) => !kwInput.trim() || k.keyword.toLowerCase().includes(kwInput.trim().replace(/^#/, '').toLowerCase()))
    .slice(0, 12);

  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      header={`${dayLabel(date)} 일기`}
      cta={
        <Button display="full" size="big" loading={save.isPending} disabled={uploading || (empty && !entry)} onPress={() => save.mutate()}>
          저장
        </Button>
      }
    >
      <TextInput
        value={content}
        onChangeText={(t) => setContent(t.slice(0, MAX_CHARS))}
        multiline
        placeholder={'오늘 시장과 내 판단을 적어 보세요 (선택)\n예) 왜 사고 파는지, 지켜본 이유, 느낀 점'}
        placeholderTextColor={theme.textMuted}
        style={[styles.input, { color: theme.text, borderColor: theme.brand, backgroundColor: theme.card }]}
        textAlignVertical="top"
      />
      <Text style={{ color: theme.textMuted, fontSize: 11, textAlign: 'right', marginTop: 4 }}>
        {content.length} / {MAX_CHARS}
      </Text>

      <View style={styles.photoHead}>
        <Text style={{ color: theme.text, fontSize: 14, fontWeight: '800' }}>키워드 (선택)</Text>
        <Text style={{ color: theme.textMuted, fontSize: 12 }}>
          {keywords.length} / {KEYWORDS_MAX}
        </Text>
      </View>
      {keywords.length > 0 && (
        <View style={styles.kwRow}>
          {keywords.map((k) => (
            <KeywordChip key={k} label={k} onRemove={() => setKeywords((prev) => prev.filter((x) => x !== k))} />
          ))}
        </View>
      )}
      {keywords.length < KEYWORDS_MAX && (
        <TextInput
          value={kwInput}
          onChangeText={onKwChange}
          onSubmitEditing={() => commitKw(kwInput)}
          submitBehavior="submit"
          returnKeyType="done"
          maxLength={KEYWORD_MAX_LEN + 1}
          placeholder="키워드 입력 후 완료 또는 쉼표 (예: 반도체, FOMC)"
          placeholderTextColor={theme.textMuted}
          style={[styles.kwInput, { color: theme.text, borderColor: theme.border, backgroundColor: theme.card }]}
        />
      )}
      {suggestions.length > 0 && (
        <>
          <Text style={{ color: theme.textMuted, fontSize: 11.5, marginTop: 8, marginBottom: 6 }}>자주 쓴 키워드</Text>
          <View style={styles.kwRow}>
            {suggestions.map((k) => (
              <KeywordChip key={k.keyword} label={`${k.keyword} ${k.count}`} small onPress={() => commitKw(k.keyword)} />
            ))}
          </View>
        </>
      )}

      <View style={styles.photoHead}>
        <Text style={{ color: theme.text, fontSize: 14, fontWeight: '800' }}>사진 (선택)</Text>
        <Text style={{ color: theme.textMuted, fontSize: 12 }}>
          {photos.length} / {MAX_PHOTOS}
        </Text>
      </View>
      <View style={styles.photoRow}>
        {photos.length < MAX_PHOTOS && (
          <View style={styles.addCol}>
            <Pressable onPress={() => void pick(false)} style={[styles.addBox, { borderColor: theme.border }]}>
              {uploading ? <ActivityIndicator /> : <Text style={{ color: theme.textMuted, fontSize: 12 }}>앨범</Text>}
            </Pressable>
            <Pressable onPress={() => void pick(true)} style={[styles.addBox, { borderColor: theme.border, marginTop: 6 }]}>
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>촬영</Text>
            </Pressable>
          </View>
        )}
        {photos.map((url) => (
          <View key={url}>
            <Image source={{ uri: url }} style={styles.photo} />
            <Pressable onPress={() => setPhotos((prev) => prev.filter((u) => u !== url))} style={styles.removeBtn} hitSlop={6}>
              <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>×</Text>
            </Pressable>
          </View>
        ))}
      </View>
      <Text style={{ color: theme.textMuted, fontSize: 11, marginTop: 8 }}>
        앨범에서 고르거나 바로 촬영할 수 있어요. 전송 중에도 저장할 수 있어요.
      </Text>
      {error && <Text style={{ color: theme.danger, fontSize: 12.5, marginTop: 8 }}>{error}</Text>}
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  input: { minHeight: 150, borderWidth: 1.5, borderRadius: 14, padding: 14, fontSize: 14.5, lineHeight: 21 },
  kwRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 },
  kwInput: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  photoHead: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 18, marginBottom: 8 },
  photoRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  addCol: { width: 64 },
  addBox: { width: 64, height: 29, borderRadius: 10, borderWidth: 1, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  photo: { width: 64, height: 64, borderRadius: 10 },
  removeBtn: { position: 'absolute', top: -6, right: -6, width: 20, height: 20, borderRadius: 10, backgroundColor: '#333D4B', alignItems: 'center', justifyContent: 'center' },
});
