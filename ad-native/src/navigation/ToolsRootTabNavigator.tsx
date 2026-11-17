import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import TossEmoji from '../components/common/TossEmoji';
import ToolsStack from './ToolsStack';
import AppMoreScreen from '../screens/AppMoreScreen';
import { useTheme } from '../lib/theme';
import { TE } from '../lib/toss-emoji';

export type ToolsTabParamList = {
  Tools: undefined;
  More: undefined;
};

const Tab = createBottomTabNavigator<ToolsTabParamList>();
const BASE_TAB_BAR_HEIGHT = 52;

/** "잡기능" 앱 — 필름 재단 같은 자잘한 도구 모음 (서버 없이 기기에서 계산·저장) */
export default function ToolsRootTabNavigator() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const tabBarHeight = BASE_TAB_BAR_HEIGHT + insets.bottom;

  return (
    <Tab.Navigator
      initialRouteName="Tools"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.brand,
        tabBarInactiveTintColor: theme.textMuted,
        tabBarStyle: {
          backgroundColor: theme.card,
          borderTopColor: theme.border,
          height: tabBarHeight,
          paddingBottom: insets.bottom,
          paddingTop: 6,
        },
      }}
    >
      <Tab.Screen
        name="Tools"
        component={ToolsStack}
        options={{ tabBarLabel: '잡기능', tabBarIcon: ({ size }) => <TossEmoji code={TE.wrench} size={size} /> }}
      />
      <Tab.Screen name="More" options={{ tabBarLabel: '더보기', tabBarIcon: ({ size }) => <TossEmoji code={TE.gear} size={size} /> }}>
        {() => <AppMoreScreen appName="잡기능" />}
      </Tab.Screen>
    </Tab.Navigator>
  );
}
