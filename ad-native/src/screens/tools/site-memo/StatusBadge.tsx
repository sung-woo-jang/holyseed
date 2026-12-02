import { Text, View } from 'react-native';
import type { MaterialStatus } from '../../../api/site-memo';
import { STATUS_COLOR, STATUS_LABEL } from '../../../lib/site-memo';

export default function StatusBadge({ status, large = false }: { status: MaterialStatus; large?: boolean }) {
  const c = STATUS_COLOR[status];
  return (
    <View style={{ alignSelf: 'flex-start', backgroundColor: c.bg, borderRadius: 8, paddingHorizontal: large ? 12 : 8, paddingVertical: large ? 8 : 3 }}>
      <Text style={{ color: c.fg, fontSize: large ? 14 : 12, fontWeight: '800' }}>{STATUS_LABEL[status]}</Text>
    </View>
  );
}
