import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import Section from '../../components/common/Section';
import ListRow from '../../components/ui/ListRow';
import Border from '../../components/ui/Border';
import TossEmoji from '../../components/common/TossEmoji';
import { TOOLS } from '../../lib/tools-catalog';
import { useTheme } from '../../lib/theme';
import type { ToolsStackParamList } from '../../navigation/ToolsStack';

export default function ToolsHomeScreen() {
  const theme = useTheme();
  const nav = useNavigation<NativeStackNavigationProp<ToolsStackParamList>>();

  return (
    <SafeAreaView edges={['top']} style={[styles.root, { backgroundColor: theme.bg }]}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
        <View style={styles.headerWrap}>
          <Text style={[styles.headerTitle, { color: theme.text }]}>잡기능</Text>
          <Text style={{ color: theme.textMuted, fontSize: 12.5, marginTop: 4 }}>필요할 때 꺼내 쓰는 자잘한 도구들</Text>
        </View>
        <Section label="도구">
          {TOOLS.map((t, idx) => (
            <View key={t.id}>
              <ListRow
                left={
                  <View style={[styles.iconBox, { backgroundColor: theme.brandSoft }]}>
                    <TossEmoji code={t.emojiCode} size={26} />
                  </View>
                }
                contents={
                  <View>
                    <Text style={{ color: theme.text, fontSize: 14.5, fontWeight: '600' }}>{t.name}</Text>
                    <Text style={{ color: theme.textMuted, fontSize: 11.5, marginTop: 2 }}>{t.desc}</Text>
                  </View>
                }
                withArrow
                onPress={() => nav.navigate(t.route as never)}
                verticalPadding="small"
              />
              {idx < TOOLS.length - 1 && <Border type="full" />}
            </View>
          ))}
        </Section>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  headerWrap: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 6 },
  headerTitle: { fontSize: 18, fontWeight: '800' },
  iconBox: { width: 42, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
