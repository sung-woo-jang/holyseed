import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import type { DaySummaryDto } from '../../api/invest-diary';
import { changeColor, dayLabel, firstLine, signedUsd } from '../../lib/invest-diary';
import { signedPct } from '../../lib/live-format';
import { useTheme } from '../../lib/theme';

function SymbolChip({ symbol, rate }: { symbol: string; rate: number | null }) {
  const theme = useTheme();
  const color = changeColor(rate, theme.textMuted);
  return (
    <View style={[styles.chip, { backgroundColor: color + '1A' }]}>
      <Text style={{ color, fontSize: 11.5, fontWeight: '700' }}>
        {symbol} {signedPct(rate)}
      </Text>
    </View>
  );
}

/** #키워드 칩 — 누르면 그 키워드 일기 모아 보기, onRemove가 있으면 × 삭제(편집용) */
export function KeywordChip({ label, onPress, onRemove, small }: { label: string; onPress?: () => void; onRemove?: () => void; small?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      hitSlop={4}
      style={[styles.kwChip, small && styles.kwChipSmall, { backgroundColor: theme.brand + '1A' }]}
    >
      <Text style={{ color: theme.brand, fontSize: small ? 11.5 : 13, fontWeight: '700' }}>#{label}</Text>
      {onRemove && (
        <Pressable onPress={onRemove} hitSlop={8}>
          <Text style={{ color: theme.brand, fontSize: 13, fontWeight: '800', marginLeft: 4 }}>×</Text>
        </Pressable>
      )}
    </Pressable>
  );
}

const KW_SHOWN = 3;

/** 타임라인·키워드 목록의 하루 카드 — 일기 첫 줄·사진·키워드(최대 3개 + N)·종목 등락 */
export default function DayCard({
  day,
  onPress,
  onWrite,
  onKeyword,
}: {
  day: DaySummaryDto;
  onPress: () => void;
  onWrite?: () => void;
  onKeyword?: (keyword: string) => void;
}) {
  const theme = useTheme();
  const line = firstLine(day.content);
  const kws = day.keywords ?? [];
  return (
    <Pressable onPress={onPress} style={[styles.card, { backgroundColor: theme.card, opacity: day.hasEntry ? 1 : 0.8 }]}>
      <View style={styles.cardTop}>
        <Text style={{ color: theme.text, fontSize: 15, fontWeight: '800' }}>{dayLabel(day.date)}</Text>
        {day.dailyPnl !== null && (
          <Text style={{ color: changeColor(day.dailyPnl, theme.textMuted), fontSize: 12.5, fontWeight: '700' }}>
            {signedUsd(day.dailyPnl)} ({signedPct(day.dailyPnlRate)})
          </Text>
        )}
      </View>
      {day.hasEntry ? (
        (line || day.photos[0]) && (
          <View style={styles.entryRow}>
            <Text style={[styles.entryText, { color: theme.text }]} numberOfLines={3}>
              {line ?? '(사진만 있는 일기)'}
            </Text>
            {day.photos[0] && <Image source={{ uri: day.photos[0] }} style={styles.thumb} />}
          </View>
        )
      ) : (
        <View style={styles.entryRow}>
          <Text style={{ color: theme.textMuted, fontSize: 12.5, flex: 1 }}>일기 없음 · 시세만 기록됨</Text>
          {onWrite && (
            <Pressable onPress={onWrite} hitSlop={6} style={[styles.writeBtn, { backgroundColor: theme.brand }]}>
              <Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>일기 쓰기</Text>
            </Pressable>
          )}
        </View>
      )}
      {kws.length > 0 && (
        <View style={styles.chips}>
          {kws.slice(0, KW_SHOWN).map((k) => (
            <KeywordChip key={k} label={k} small onPress={onKeyword ? () => onKeyword(k) : undefined} />
          ))}
          {kws.length > KW_SHOWN && <Text style={{ color: theme.textMuted, fontSize: 11.5, alignSelf: 'center' }}>+{kws.length - KW_SHOWN}</Text>}
        </View>
      )}
      <View style={styles.chips}>
        {day.quotes.map((q) => (
          <SymbolChip key={q.symbol} symbol={q.symbol} rate={q.changeRate} />
        ))}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 18, padding: 16, gap: 8 },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  entryRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  entryText: { flex: 1, fontSize: 13.5, lineHeight: 19 },
  thumb: { width: 56, height: 56, borderRadius: 10 },
  writeBtn: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingVertical: 4, paddingHorizontal: 9, borderRadius: 12 },
  kwChip: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, paddingHorizontal: 11, borderRadius: 14 },
  kwChipSmall: { paddingVertical: 3, paddingHorizontal: 8, borderRadius: 11 },
});
