import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import * as Clipboard from 'expo-clipboard';
import Svg, { G, Line, Rect, Text as SvgText } from 'react-native-svg';
import Button from '../../../components/ui/Button';
import TextButton from '../../../components/ui/TextButton';
import Switch from '../../../components/ui/Switch';
import Segmented from '../../../components/common/Segmented';
import SheetModal from '../../../components/sheets/SheetModal';
import ConfirmDialog from '../../../components/common/ConfirmDialog';
import EmptyState from '../../../components/common/EmptyState';
import { useFilmCutStore, newId, type FilmProject } from '../../../lib/film-cut/store';
import { cutListText, packFilm, type FilmPiece, type PackResult, type PlacedRect } from '../../../lib/film-cut/packer';
import { parsePieces } from '../../../lib/film-cut/parse';
import { KeyboardScrollProvider, useKeyboardScroll, useKeyboardScrollRegistration } from '../../../lib/keyboard-scroll';
import { useTheme } from '../../../lib/theme';
import { TE } from '../../../lib/toss-emoji';
import type { ToolsStackParamList } from '../../../navigation/ToolsStack';

type Theme = ReturnType<typeof useTheme>;

const COLORS = ['#3182F6', '#00B386', '#F59E0B', '#F04452', '#8B5CF6', '#EC4899', '#06B6D4', '#84CC16', '#F97316', '#6366F1'];
const colorOf = (no: number) => COLORS[(no - 1) % COLORS.length]!;
const TABS = ['조각', '배치도'];

function int(s: string): number {
  const v = Math.round(Number(s.replace(/[^0-9.]/g, '')));
  return Number.isFinite(v) ? v : 0;
}
const meters = (mm: number) => `${(mm / 1000).toFixed(2)}m`;

/** 숫자 입력칸 — 평단표 NumField와 같은 생김새 (mm는 정수라 number-pad) */
function NumBox({
  label,
  value,
  onChangeText,
  suffix,
  theme,
  inputRef,
  onSubmit,
  flex = 1,
  keyboard = 'number-pad',
  placeholder,
}: {
  label: string;
  value: string;
  onChangeText: (t: string) => void;
  suffix?: string;
  theme: Theme;
  inputRef?: React.RefObject<TextInput | null>;
  onSubmit?: () => void;
  flex?: number;
  keyboard?: 'number-pad' | 'default';
  placeholder?: string;
}) {
  const own = useRef<TextInput>(null);
  const ref = inputRef ?? own;
  const scrollToInput = useKeyboardScroll();
  return (
    <View style={{ flex }}>
      <Text style={{ color: theme.textMuted, fontSize: 12, marginBottom: 6 }}>{label}</Text>
      <View style={[styles.field, { backgroundColor: theme.bg }]}>
        <TextInput
          ref={ref}
          style={[styles.input, { color: theme.text }]}
          value={value}
          onChangeText={onChangeText}
          keyboardType={keyboard}
          placeholder={placeholder}
          placeholderTextColor={theme.textMuted}
          returnKeyType={onSubmit ? 'next' : 'done'}
          blurOnSubmit={!onSubmit}
          onSubmitEditing={onSubmit}
          onFocus={() => scrollToInput?.(ref.current)}
          selectTextOnFocus
        />
        {suffix ? <Text style={{ color: theme.textMuted, fontSize: 13, marginLeft: 6 }}>{suffix}</Text> : null}
      </View>
    </View>
  );
}

function Stat({ label, value, theme, color }: { label: string; value: string; theme: Theme; color?: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={{ color: theme.textMuted, fontSize: 11.5 }}>{label}</Text>
      <Text style={{ color: color ?? theme.text, fontSize: 17, fontWeight: '800', marginTop: 3 }}>{value}</Text>
    </View>
  );
}

/** 배치도 — 가로 = 필름 폭, 세로 = 롤을 풀어 나가는 방향(위가 시작점). 1m마다 눈금 */
function FilmDiagram({
  project,
  result,
  width,
  theme,
  onPick,
}: {
  project: FilmProject;
  result: PackResult;
  width: number;
  theme: Theme;
  onPick: (r: PlacedRect) => void;
}) {
  const RULER = 30;
  const W = Math.max(200, width - RULER);
  const s = W / project.filmWidth;
  const len = Math.max(result.usedLength, 300);
  const H = len * s;
  const marks: number[] = [];
  for (let m = 1000; m < len; m += 1000) marks.push(m);

  return (
    <Svg width={W + RULER} height={H + 2}>
      <Rect x={RULER} y={0} width={W} height={H} fill={theme.bg} stroke={theme.border} strokeWidth={1} />
      {marks.map((m) => (
        <G key={m}>
          <Line x1={RULER - 6} x2={RULER + W} y1={m * s} y2={m * s} stroke={theme.textMuted} strokeWidth={0.6} strokeDasharray="3 4" opacity={0.6} />
          <SvgText x={RULER - 8} y={m * s + 4} fontSize={10} fill={theme.textMuted} textAnchor="end">
            {m / 1000}m
          </SvgText>
        </G>
      ))}
      {result.rects.map((r) => {
        const done = !!project.done[r.key];
        const c = colorOf(r.no);
        const x = RULER + r.x * s;
        const y = r.y * s;
        const w = r.w * s;
        const h = r.h * s;
        const big = w > 46 && h > 30;
        const mid = w > 22 && h > 14;
        return (
          <G key={r.key} onPress={() => onPick(r)}>
            <Rect
              x={x + 0.5}
              y={y + 0.5}
              width={Math.max(1, w - 1)}
              height={Math.max(1, h - 1)}
              fill={done ? theme.border : c}
              fillOpacity={done ? 1 : 0.22}
              stroke={done ? theme.textMuted : c}
              strokeWidth={1.2}
              rx={2}
            />
            {mid && (
              <SvgText x={x + w / 2} y={y + h / 2 + (big ? -2 : 4)} fontSize={big ? 12 : 10} fontWeight="800" fill={done ? theme.textMuted : c} textAnchor="middle">
                {done ? `✓${r.no}` : `#${r.no}`}
              </SvgText>
            )}
            {big && (
              <SvgText x={x + w / 2} y={y + h / 2 + 12} fontSize={9.5} fill={theme.textMuted} textAnchor="middle">
                {r.w}×{r.h}
                {r.rotated ? ' ↻' : ''}
              </SvgText>
            )}
          </G>
        );
      })}
      {result.usedLength > 0 && (
        <>
          <Line x1={RULER} x2={RULER + W} y1={result.usedLength * s} y2={result.usedLength * s} stroke={theme.danger} strokeWidth={1.5} />
          <SvgText x={RULER + W - 4} y={result.usedLength * s - 4} fontSize={10.5} fontWeight="700" fill={theme.danger} textAnchor="end">
            끝 {meters(result.usedLength)}
          </SvgText>
        </>
      )}
    </Svg>
  );
}

export default function FilmProjectScreen() {
  const theme = useTheme();
  const nav = useNavigation<NativeStackNavigationProp<ToolsStackParamList>>();
  const { id } = useRoute<RouteProp<ToolsStackParamList, 'FilmProject'>>().params;
  const project = useFilmCutStore((s) => s.projects.find((p) => p.id === id));
  const update = useFilmCutStore((s) => s.update);
  const remove = useFilmCutStore((s) => s.remove);
  const duplicate = useFilmCutStore((s) => s.duplicate);
  const { scrollRef, scrollToInput, onScroll, keyboardHeight } = useKeyboardScrollRegistration();

  const [tab, setTab] = useState(TABS[0]!);
  const [diagramWidth, setDiagramWidth] = useState(320);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [editing, setEditing] = useState<FilmPiece | null>(null);
  const [picked, setPicked] = useState<PlacedRect | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [copied, setCopied] = useState(false);

  // 빠른 추가
  const [qw, setQw] = useState('');
  const [qh, setQh] = useState('');
  const [qq, setQq] = useState('1');
  const [ql, setQl] = useState('');
  const wRef = useRef<TextInput>(null);
  const hRef = useRef<TextInput>(null);
  const qRef = useRef<TextInput>(null);
  const lRef = useRef<TextInput>(null);

  const result = useMemo(() => (project ? packFilm(project.pieces, project, project.done) : null), [project]);

  useLayoutEffect(() => {
    nav.setOptions({
      title: project?.name ?? '',
      headerRight: () => <TextButton onPress={() => setSettingsOpen(true)}>설정</TextButton>,
    });
  }, [nav, project?.name]);

  useEffect(() => {
    if (!project) nav.goBack();
  }, [project, nav]);

  if (!project || !result) return null;
  const p = project;
  const doneCount = Object.keys(p.done).length;

  function patch(fn: (x: FilmProject) => FilmProject) {
    update(id, fn);
  }

  /** 같은 치수·라벨·회전 설정이면 수량만 합친다 */
  function addPieces(list: Omit<FilmPiece, 'id'>[]) {
    patch((x) => {
      const pieces = [...x.pieces];
      for (const n of list) {
        const same = pieces.findIndex((o) => o.w === n.w && o.h === n.h && (o.label ?? '') === (n.label ?? '') && !!o.noRotate === !!n.noRotate);
        if (same >= 0) pieces[same] = { ...pieces[same]!, qty: pieces[same]!.qty + n.qty };
        else pieces.push({ ...n, id: newId() });
      }
      return { ...x, pieces };
    });
  }

  function quickAdd() {
    const w = int(qw);
    const h = int(qh);
    const q = Math.max(1, int(qq));
    if (w <= 0) return wRef.current?.focus();
    if (h <= 0) return hRef.current?.focus();
    addPieces([{ w, h, qty: q, label: ql.trim() || undefined }]);
    setQw('');
    setQh('');
    setQq('1');
    setQl('');
    wRef.current?.focus();
  }

  /** 조각 치수/회전이 바뀌면 그 조각의 완료 자리는 더 이상 맞지 않아 지운다 */
  function savePiece(next: FilmPiece) {
    patch((x) => {
      const prev = x.pieces.find((o) => o.id === next.id);
      const shapeChanged = !prev || prev.w !== next.w || prev.h !== next.h || !!prev.noRotate !== !!next.noRotate;
      const done = Object.fromEntries(
        Object.entries(x.done).filter(([k]) => {
          const [pid, i] = k.split(':');
          if (pid !== next.id) return true;
          return !shapeChanged && Number(i) < next.qty;
        }),
      );
      return { ...x, pieces: x.pieces.map((o) => (o.id === next.id ? next : o)), done };
    });
  }

  function deletePiece(pid: string) {
    patch((x) => ({
      ...x,
      pieces: x.pieces.filter((o) => o.id !== pid),
      done: Object.fromEntries(Object.entries(x.done).filter(([k]) => !k.startsWith(`${pid}:`))),
    }));
  }

  function stepQty(piece: FilmPiece, d: number) {
    const qty = piece.qty + d;
    if (qty <= 0) return deletePiece(piece.id);
    savePiece({ ...piece, qty });
  }

  function toggleDone(r: PlacedRect) {
    patch((x) => {
      const done = { ...x.done };
      if (done[r.key]) delete done[r.key];
      else done[r.key] = r;
      return { ...x, done };
    });
  }

  async function copyList() {
    await Clipboard.setStringAsync(cutListText(p.name, p.pieces, result!, p));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  const overRoll = result.usedLength > p.rollLength;
  const pickedPiece = picked ? p.pieces.find((o) => o.id === picked.pieceId) : undefined;

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView
        ref={scrollRef}
        style={[styles.root, { backgroundColor: theme.bg }]}
        contentContainerStyle={{ padding: 16, paddingBottom: 40 + keyboardHeight }}
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
      >
        <KeyboardScrollProvider value={scrollToInput}>
          {/* 요약 */}
          <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <View style={styles.statRow}>
              <Stat label="필요 길이" value={result.usedLength > 0 ? meters(result.usedLength) : '—'} theme={theme} color={overRoll ? theme.danger : theme.brand} />
              <Stat label="손실율" value={result.usedLength > 0 ? `${result.wastePct.toFixed(1)}%` : '—'} theme={theme} />
              <Stat label="조각" value={`${result.totalCount}개`} theme={theme} />
            </View>
            <Pressable onPress={() => setSettingsOpen(true)}>
              <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 10 }}>
                필름 폭 {p.filmWidth}mm · 롤 {meters(p.rollLength)} · 간격 {p.gap}mm · 회전 {p.allowRotation ? '허용' : '금지'}
                {doneCount > 0 ? ` · 재단 완료 ${doneCount}/${result.totalCount}` : ''}
              </Text>
            </Pressable>
            {overRoll && (
              <Text style={{ color: theme.danger, fontSize: 12.5, fontWeight: '700', marginTop: 8 }}>
                롤 길이({meters(p.rollLength)})보다 {meters(result.usedLength - p.rollLength)} 더 필요해요
              </Text>
            )}
            {result.oversized.length > 0 && (
              <Text style={{ color: theme.danger, fontSize: 12.5, fontWeight: '700', marginTop: 8 }}>
                필름 폭보다 커서 못 넣은 조각: {result.oversized.map((o) => `#${o.no}`).join(', ')}
              </Text>
            )}
          </View>

          <View style={{ marginBottom: 12 }}>
            <Segmented options={TABS} value={tab} onChange={setTab} />
          </View>

          {tab === '조각' ? (
            <>
              {/* 빠른 추가 */}
              <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <View style={styles.cardHead}>
                  <Text style={[styles.cardTitle, { color: theme.text }]}>조각 추가</Text>
                  <TextButton typography="t6" onPress={() => setBulkOpen(true)}>
                    여러 개 붙여넣기
                  </TextButton>
                </View>
                <View style={styles.inputRow}>
                  <NumBox label="가로" value={qw} onChangeText={setQw} suffix="mm" theme={theme} inputRef={wRef} onSubmit={() => hRef.current?.focus()} />
                  <NumBox label="세로" value={qh} onChangeText={setQh} suffix="mm" theme={theme} inputRef={hRef} onSubmit={() => qRef.current?.focus()} />
                  <NumBox label="수량" value={qq} onChangeText={setQq} suffix="개" theme={theme} inputRef={qRef} onSubmit={() => lRef.current?.focus()} flex={0.7} />
                </View>
                <View style={[styles.inputRow, { marginTop: 10, alignItems: 'flex-end' }]}>
                  <NumBox label="메모 (선택)" value={ql} onChangeText={setQl} theme={theme} inputRef={lRef} onSubmit={quickAdd} keyboard="default" placeholder="예: 거실 창" />
                  <View style={{ width: 88 }}>
                    <Button display="full" size="medium" onPress={quickAdd} disabled={int(qw) <= 0 || int(qh) <= 0}>
                      추가
                    </Button>
                  </View>
                </View>
              </View>

              {/* 조각 목록 */}
              <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, paddingVertical: 6 }]}>
                {p.pieces.length === 0 ? (
                  <EmptyState compact iconCode={TE.pencil} title="조각을 추가해 주세요" desc="가로·세로를 넣고 추가를 누르면 바로 배치를 계산해요" />
                ) : (
                  p.pieces.map((pc, idx) => {
                    const over = result.oversized.some((o) => o.pieceId === pc.id);
                    const pcDone = Object.keys(p.done).filter((k) => k.startsWith(`${pc.id}:`)).length;
                    return (
                      <Pressable
                        key={pc.id}
                        onPress={() => setEditing(pc)}
                        style={[styles.pieceRow, idx > 0 && { borderTopWidth: 1, borderColor: theme.border }]}
                      >
                        <View style={[styles.noBox, { backgroundColor: colorOf(idx + 1) }]}>
                          <Text style={styles.noText}>{idx + 1}</Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={{ color: over ? theme.danger : theme.text, fontSize: 15, fontWeight: '700' }}>
                            {pc.w} × {pc.h}
                          </Text>
                          <Text style={{ color: theme.textMuted, fontSize: 11.5, marginTop: 2 }} numberOfLines={1}>
                            {[pc.label, pc.noRotate ? '회전 금지' : null, pcDone > 0 ? `완료 ${pcDone}/${pc.qty}` : null, over ? '필름 폭 초과' : null]
                              .filter(Boolean)
                              .join(' · ') || '탭해서 수정'}
                          </Text>
                        </View>
                        <View style={styles.stepper}>
                          <Pressable hitSlop={6} onPress={() => stepQty(pc, -1)} style={[styles.stepBtn, { backgroundColor: theme.bg }]}>
                            <Text style={{ color: theme.text, fontSize: 17, fontWeight: '700' }}>−</Text>
                          </Pressable>
                          <Text style={{ color: theme.text, fontSize: 14.5, fontWeight: '800', minWidth: 30, textAlign: 'center' }}>{pc.qty}</Text>
                          <Pressable hitSlop={6} onPress={() => stepQty(pc, 1)} style={[styles.stepBtn, { backgroundColor: theme.bg }]}>
                            <Text style={{ color: theme.text, fontSize: 17, fontWeight: '700' }}>+</Text>
                          </Pressable>
                        </View>
                      </Pressable>
                    );
                  })
                )}
              </View>
            </>
          ) : (
            <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]} onLayout={(e) => setDiagramWidth(e.nativeEvent.layout.width - 28)}>
              <View style={styles.cardHead}>
                <Text style={[styles.cardTitle, { color: theme.text }]}>배치도</Text>
                <View style={{ flexDirection: 'row', gap: 14 }}>
                  {doneCount > 0 && (
                    <TextButton typography="t6" color={theme.textMuted} onPress={() => patch((x) => ({ ...x, done: {} }))}>
                      완료 초기화
                    </TextButton>
                  )}
                  {result.rects.length > 0 && (
                    <TextButton typography="t6" onPress={copyList}>
                      {copied ? '복사했어요' : '재단표 복사'}
                    </TextButton>
                  )}
                </View>
              </View>
              {result.rects.length === 0 ? (
                <EmptyState compact iconCode={TE.art} title="배치할 조각이 없어요" desc="조각 탭에서 치수를 추가해 주세요" />
              ) : (
                <>
                  <Text style={{ color: theme.textMuted, fontSize: 11.5, marginBottom: 10 }}>
                    위쪽이 롤 시작점이에요. 조각을 누르면 재단 완료로 표시할 수 있고, 완료한 조각은 그 자리에 고정한 채 나머지만 다시 배치해요.
                  </Text>
                  <FilmDiagram project={p} result={result} width={diagramWidth} theme={theme} onPick={setPicked} />
                </>
              )}
            </View>
          )}
        </KeyboardScrollProvider>
      </ScrollView>

      <BulkSheet visible={bulkOpen} onClose={() => setBulkOpen(false)} theme={theme} onAdd={(list) => { addPieces(list); setBulkOpen(false); }} />

      <PieceSheet
        piece={editing}
        no={editing ? p.pieces.findIndex((o) => o.id === editing.id) + 1 : 0}
        filmWidth={p.filmWidth}
        theme={theme}
        onClose={() => setEditing(null)}
        onSave={(pc) => {
          savePiece(pc);
          setEditing(null);
        }}
        onDelete={(pid) => {
          deletePiece(pid);
          setEditing(null);
        }}
      />

      <SheetModal
        visible={!!picked}
        onClose={() => setPicked(null)}
        header={picked ? `#${picked.no} 조각` : ''}
        cta={
          picked && (
            <Button
              display="full"
              size="big"
              style={p.done[picked.key] ? 'weak' : 'fill'}
              onPress={() => {
                toggleDone(picked);
                setPicked(null);
              }}
            >
              {p.done[picked.key] ? '완료 취소' : '재단 완료로 표시'}
            </Button>
          )
        }
      >
        {picked && (
          <View>
            <InfoRow label="치수" value={`${picked.w} × ${picked.h}mm${picked.rotated ? ' (90° 회전)' : ''}`} theme={theme} />
            <InfoRow label="위치" value={`시작에서 ${picked.y}mm · 왼쪽에서 ${picked.x}mm`} theme={theme} />
            {pickedPiece?.label ? <InfoRow label="메모" value={pickedPiece.label} theme={theme} /> : null}
          </View>
        )}
      </SheetModal>

      <SettingsSheet
        visible={settingsOpen}
        project={p}
        theme={theme}
        onClose={() => setSettingsOpen(false)}
        onSave={(next) => {
          patch((x) => {
            const layoutChanged = x.filmWidth !== next.filmWidth || x.gap !== next.gap || x.allowRotation !== next.allowRotation;
            return { ...x, ...next, done: layoutChanged ? {} : x.done };
          });
          setSettingsOpen(false);
        }}
        onDuplicate={() => {
          const nid = duplicate(id);
          setSettingsOpen(false);
          if (nid) nav.replace('FilmProject', { id: nid });
        }}
        onDelete={() => {
          setSettingsOpen(false);
          setDeleteConfirm(true);
        }}
      />

      <ConfirmDialog
        visible={deleteConfirm}
        title="이 재단을 삭제할까요?"
        description={`"${p.name}"과 조각 ${result.totalCount}개가 지워지고 되돌릴 수 없어요.`}
        confirmText="삭제"
        danger
        onConfirm={() => {
          setDeleteConfirm(false);
          remove(id);
        }}
        onClose={() => setDeleteConfirm(false)}
      />
    </KeyboardAvoidingView>
  );
}

function InfoRow({ label, value, theme }: { label: string; value: string; theme: Theme }) {
  return (
    <View style={[styles.infoRow, { borderColor: theme.border }]}>
      <Text style={{ color: theme.textMuted, fontSize: 13.5 }}>{label}</Text>
      <Text style={{ color: theme.text, fontSize: 14, fontWeight: '700', flexShrink: 1, textAlign: 'right', marginLeft: 12 }}>{value}</Text>
    </View>
  );
}

function BulkSheet({ visible, onClose, onAdd, theme }: { visible: boolean; onClose: () => void; onAdd: (l: Omit<FilmPiece, 'id'>[]) => void; theme: Theme }) {
  const [text, setText] = useState('');
  const lines = useMemo(() => parsePieces(text), [text]);
  const ok = lines.filter((l) => l.piece);
  const bad = lines.filter((l) => l.error);
  const count = ok.reduce((s, l) => s + l.piece!.qty, 0);
  useEffect(() => {
    if (!visible) setText('');
  }, [visible]);

  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      header="여러 개 붙여넣기"
      cta={
        <Button display="full" size="big" disabled={ok.length === 0} onPress={() => onAdd(ok.map((l) => l.piece!))}>
          {ok.length === 0 ? '조각을 입력해 주세요' : `${count}개 추가`}
        </Button>
      }
    >
      <Text style={{ color: theme.textMuted, fontSize: 12, lineHeight: 18, marginBottom: 10 }}>
        한 줄에 하나씩 · 예) 500x400 · 500x400x3 · 600 300 2 거실창 · 끝에 nr 쓰면 회전 금지
      </Text>
      <TextInput
        style={[styles.bulkInput, { backgroundColor: theme.bg, color: theme.text }]}
        value={text}
        onChangeText={setText}
        multiline
        autoFocus
        placeholder={'900x1200 x2 안방창\n600x450 욕실\n1100 2100 현관 nr'}
        placeholderTextColor={theme.textMuted}
        textAlignVertical="top"
      />
      {lines.length > 0 && (
        <View style={{ marginTop: 12 }}>
          {lines.map((l, i) => (
            <Text key={i} style={{ fontSize: 12.5, paddingVertical: 2, color: l.error ? theme.danger : theme.text }} numberOfLines={1}>
              {l.piece
                ? `✓ ${l.piece.w}×${l.piece.h} ${l.piece.qty}개${l.piece.label ? ` · ${l.piece.label}` : ''}${l.piece.noRotate ? ' · 회전 금지' : ''}`
                : `✕ "${l.text}" — ${l.error}`}
            </Text>
          ))}
          {bad.length > 0 && <Text style={{ color: theme.textMuted, fontSize: 11.5, marginTop: 6 }}>✕ 표시 줄은 빼고 추가돼요</Text>}
        </View>
      )}
    </SheetModal>
  );
}

function PieceSheet({
  piece,
  no,
  filmWidth,
  theme,
  onClose,
  onSave,
  onDelete,
}: {
  piece: FilmPiece | null;
  no: number;
  filmWidth: number;
  theme: Theme;
  onClose: () => void;
  onSave: (p: FilmPiece) => void;
  onDelete: (id: string) => void;
}) {
  const [w, setW] = useState('');
  const [h, setH] = useState('');
  const [q, setQ] = useState('');
  const [label, setLabel] = useState('');
  const [noRotate, setNoRotate] = useState(false);
  useEffect(() => {
    if (!piece) return;
    setW(String(piece.w));
    setH(String(piece.h));
    setQ(String(piece.qty));
    setLabel(piece.label ?? '');
    setNoRotate(!!piece.noRotate);
  }, [piece]);
  const valid = int(w) > 0 && int(h) > 0 && int(q) > 0;
  const tooWide = valid && int(w) > filmWidth && (noRotate || int(h) > filmWidth);

  return (
    <SheetModal
      visible={!!piece}
      onClose={onClose}
      header={`#${no} 조각 수정`}
      cta={
        <>
          <Button
            display="full"
            size="big"
            disabled={!valid}
            onPress={() => piece && onSave({ ...piece, w: int(w), h: int(h), qty: int(q), label: label.trim() || undefined, noRotate: noRotate || undefined })}
          >
            저장
          </Button>
          <Button display="full" size="medium" type="danger" style="weak" onPress={() => piece && onDelete(piece.id)}>
            삭제
          </Button>
        </>
      }
    >
      <View style={styles.inputRow}>
        <NumBox label="가로" value={w} onChangeText={setW} suffix="mm" theme={theme} />
        <NumBox label="세로" value={h} onChangeText={setH} suffix="mm" theme={theme} />
        <NumBox label="수량" value={q} onChangeText={setQ} suffix="개" theme={theme} flex={0.7} />
      </View>
      <View style={{ marginTop: 10 }}>
        <NumBox label="메모" value={label} onChangeText={setLabel} theme={theme} keyboard="default" placeholder="예: 거실 창" />
      </View>
      <View style={styles.switchRow}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: theme.text, fontSize: 14.5, fontWeight: '600' }}>회전 금지</Text>
          <Text style={{ color: theme.textMuted, fontSize: 11.5, marginTop: 2 }}>무늬·결 방향이 있어서 이 방향 그대로 잘라야 할 때</Text>
        </View>
        <Switch checked={noRotate} onCheckedChange={setNoRotate} />
      </View>
      {tooWide && <Text style={{ color: theme.danger, fontSize: 12.5, fontWeight: '700', marginTop: 10 }}>필름 폭({filmWidth}mm)보다 커서 배치할 수 없어요</Text>}
    </SheetModal>
  );
}

function SettingsSheet({
  visible,
  project,
  theme,
  onClose,
  onSave,
  onDuplicate,
  onDelete,
}: {
  visible: boolean;
  project: FilmProject;
  theme: Theme;
  onClose: () => void;
  onSave: (n: Pick<FilmProject, 'name' | 'filmWidth' | 'rollLength' | 'gap' | 'allowRotation'>) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState('');
  const [fw, setFw] = useState('');
  const [rl, setRl] = useState('');
  const [gap, setGap] = useState('');
  const [rot, setRot] = useState(true);
  useEffect(() => {
    if (!visible) return;
    setName(project.name);
    setFw(String(project.filmWidth));
    setRl(String(project.rollLength / 1000));
    setGap(String(project.gap));
    setRot(project.allowRotation);
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  const rollMm = Math.round(Number(rl.replace(/[^0-9.]/g, '')) * 1000) || 0;
  const valid = name.trim().length > 0 && int(fw) > 0 && rollMm > 0;
  const layoutChanged = int(fw) !== project.filmWidth || int(gap) !== project.gap || rot !== project.allowRotation;
  const hasDone = Object.keys(project.done).length > 0;

  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      header="재단 설정"
      cta={
        <Button
          display="full"
          size="big"
          disabled={!valid}
          onPress={() => onSave({ name: name.trim(), filmWidth: int(fw), rollLength: rollMm, gap: int(gap), allowRotation: rot })}
        >
          저장
        </Button>
      }
    >
      <NumBox label="이름" value={name} onChangeText={setName} theme={theme} keyboard="default" />
      <View style={[styles.inputRow, { marginTop: 10 }]}>
        <NumBox label="필름 폭" value={fw} onChangeText={setFw} suffix="mm" theme={theme} />
        <NumBox label="롤 길이" value={rl} onChangeText={setRl} suffix="m" theme={theme} />
        <NumBox label="조각 간격" value={gap} onChangeText={setGap} suffix="mm" theme={theme} />
      </View>
      <View style={styles.presetRow}>
        {[1220, 1000, 1520].map((v) => (
          <Pressable key={v} onPress={() => setFw(String(v))} style={[styles.preset, { backgroundColor: int(fw) === v ? theme.brandSoft : theme.bg }]}>
            <Text style={{ color: int(fw) === v ? theme.brand : theme.textMuted, fontSize: 12, fontWeight: '700' }}>{v}mm</Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.switchRow}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: theme.text, fontSize: 14.5, fontWeight: '600' }}>회전 허용</Text>
          <Text style={{ color: theme.textMuted, fontSize: 11.5, marginTop: 2 }}>조각을 90° 돌려서 더 짧게 배치할 수 있으면 돌려요</Text>
        </View>
        <Switch checked={rot} onCheckedChange={setRot} />
      </View>
      {layoutChanged && hasDone && (
        <Text style={{ color: theme.danger, fontSize: 12, marginTop: 10 }}>폭·간격·회전을 바꾸면 재단 완료 표시가 초기화돼요</Text>
      )}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 22 }}>
        <TextButton typography="t6" color={theme.textMuted} onPress={onDuplicate}>
          복사해서 새로 만들기
        </TextButton>
        <TextButton typography="t6" color={theme.danger} onPress={onDelete}>
          재단 삭제
        </TextButton>
      </View>
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 12 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  cardTitle: { fontSize: 14, fontWeight: '700' },
  statRow: { flexDirection: 'row', gap: 10 },
  inputRow: { flexDirection: 'row', gap: 8 },
  field: { flexDirection: 'row', alignItems: 'center', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  input: { flex: 1, fontSize: 15, paddingVertical: 4, minWidth: 0 },
  pieceRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, gap: 12 },
  noBox: { width: 26, height: 26, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  noText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  stepBtn: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  infoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 11, borderTopWidth: 1 },
  bulkInput: { minHeight: 140, borderRadius: 10, padding: 12, fontSize: 15, lineHeight: 22 },
  switchRow: { flexDirection: 'row', alignItems: 'center', marginTop: 18, gap: 12 },
  presetRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  preset: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
});
