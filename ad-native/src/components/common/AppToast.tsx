import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

interface AppToastProps {
  open: boolean;
  text: string;
  onClose: () => void;
  /** 오른쪽 액션 버튼 (예: 되돌리기) — 있으면 터치를 받는다 */
  actionText?: string;
  onAction?: () => void;
  /** 자동으로 닫히기까지 ms (기본 2500, 액션이 있으면 5000) */
  duration?: number;
}

export default function AppToast({ open, text, onClose, actionText, onAction, duration }: AppToastProps) {
  const ms = duration ?? (actionText ? 5000 : 2500);
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(onClose, ms);
    return () => clearTimeout(timer);
  }, [open, onClose, ms, text]);

  if (!open) return null;

  return (
    <View style={styles.wrap} pointerEvents="box-none">
      <View style={styles.toast}>
        <Text style={styles.text}>{text}</Text>
        {actionText && onAction ? (
          <Pressable onPress={onAction} hitSlop={10}>
            <Text style={styles.action}>{actionText}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, bottom: 24, alignItems: 'center', zIndex: 50 },
  toast: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: 'rgba(25,31,40,0.92)', paddingHorizontal: 16, paddingVertical: 12, borderRadius: 10 },
  text: { color: '#fff', fontSize: 13, fontWeight: '600' },
  action: { color: '#7DB2FF', fontSize: 13, fontWeight: '800' },
});
