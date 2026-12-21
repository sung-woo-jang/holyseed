import { createNativeStackNavigator } from '@react-navigation/native-stack';
import InvestDiaryHomeScreen from '../screens/invest-diary/InvestDiaryHomeScreen';
import DayDetailScreen from '../screens/invest-diary/DayDetailScreen';
import SymbolDetailScreen from '../screens/invest-diary/SymbolDetailScreen';
import DiarySettingsScreen from '../screens/invest-diary/DiarySettingsScreen';
import KeywordsScreen from '../screens/invest-diary/KeywordsScreen';
import KeywordEntriesScreen from '../screens/invest-diary/KeywordEntriesScreen';

export type InvestDiaryStackParamList = {
  DiaryHome: undefined;
  DayDetail: { date: string; edit?: boolean };
  SymbolDetail: { symbol: string; date?: string };
  DiarySettings: undefined;
  Keywords: undefined;
  KeywordEntries: { keyword: string };
};

const Stack = createNativeStackNavigator<InvestDiaryStackParamList>();

/** "일기" 탭 — 투자일기: 타임라인·달력(홈), 일 상세, 종목 상세, 설정, 키워드 목록·키워드별 일기 */
export default function InvestDiaryStack() {
  return (
    <Stack.Navigator initialRouteName="DiaryHome">
      <Stack.Screen name="DiaryHome" component={InvestDiaryHomeScreen} options={{ headerShown: false }} />
      <Stack.Screen name="DayDetail" component={DayDetailScreen} options={{ title: '일기' }} />
      <Stack.Screen name="SymbolDetail" component={SymbolDetailScreen} options={({ route }) => ({ title: route.params.symbol })} />
      <Stack.Screen name="DiarySettings" component={DiarySettingsScreen} options={{ title: '투자일기 설정' }} />
      <Stack.Screen name="Keywords" component={KeywordsScreen} options={{ title: '키워드' }} />
      <Stack.Screen name="KeywordEntries" component={KeywordEntriesScreen} options={{ title: '키워드 일기' }} />
    </Stack.Navigator>
  );
}
