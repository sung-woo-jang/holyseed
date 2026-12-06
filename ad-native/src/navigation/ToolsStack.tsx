import { createNativeStackNavigator } from '@react-navigation/native-stack';
import ToolsHomeScreen from '../screens/tools/ToolsHomeScreen';
import FilmProjectsScreen from '../screens/tools/film/FilmProjectsScreen';
import FilmProjectScreen from '../screens/tools/film/FilmProjectScreen';
import SiteListScreen from '../screens/tools/site-memo/SiteListScreen';
import SiteDetailScreen from '../screens/tools/site-memo/SiteDetailScreen';
import ZoneScreen from '../screens/tools/site-memo/ZoneScreen';
import MaterialDetailScreen from '../screens/tools/site-memo/MaterialDetailScreen';
import UsageHistoryScreen from '../screens/tools/site-memo/UsageHistoryScreen';
import SiteSummaryScreen from '../screens/tools/site-memo/SiteSummaryScreen';
import PresetsScreen from '../screens/tools/site-memo/PresetsScreen';
import TextButton from '../components/ui/TextButton';

export type ToolsStackParamList = {
  ToolsHome: undefined;
  FilmProjects: undefined;
  FilmProject: { id: string };
  SiteList: undefined;
  SiteDetail: { id: number };
  Zone: { id: number };
  SiteMaterial: { id: number };
  SiteSummary: { id: number };
  SiteUsages: { materialId?: number; zoneId?: number; title: string };
  SitePresets: undefined;
};

const Stack = createNativeStackNavigator<ToolsStackParamList>();

export default function ToolsStack() {
  return (
    <Stack.Navigator>
      <Stack.Screen name="ToolsHome" component={ToolsHomeScreen} options={{ headerShown: false }} />
      <Stack.Screen name="FilmProjects" component={FilmProjectsScreen} options={{ title: '필름 재단' }} />
      <Stack.Screen name="FilmProject" component={FilmProjectScreen} options={{ title: '' }} />
      <Stack.Screen
        name="SiteList"
        component={SiteListScreen}
        options={({ navigation }) => ({
          title: '현장 자재 메모',
          headerRight: () => <TextButton onPress={() => navigation.navigate('SitePresets')}>자재 목록</TextButton>,
        })}
      />
      <Stack.Screen name="SiteDetail" component={SiteDetailScreen} options={{ title: '' }} />
      <Stack.Screen name="Zone" component={ZoneScreen} options={{ title: '' }} />
      <Stack.Screen name="SiteMaterial" component={MaterialDetailScreen} options={{ title: '' }} />
      <Stack.Screen name="SiteSummary" component={SiteSummaryScreen} options={{ title: '현장 요약' }} />
      <Stack.Screen name="SiteUsages" component={UsageHistoryScreen} options={{ title: '기록' }} />
      <Stack.Screen name="SitePresets" component={PresetsScreen} options={{ title: '자재 목록 관리' }} />
    </Stack.Navigator>
  );
}
