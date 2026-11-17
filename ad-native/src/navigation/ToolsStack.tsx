import { createNativeStackNavigator } from '@react-navigation/native-stack';
import ToolsHomeScreen from '../screens/tools/ToolsHomeScreen';
import FilmProjectsScreen from '../screens/tools/film/FilmProjectsScreen';
import FilmProjectScreen from '../screens/tools/film/FilmProjectScreen';

export type ToolsStackParamList = {
  ToolsHome: undefined;
  FilmProjects: undefined;
  FilmProject: { id: string };
};

const Stack = createNativeStackNavigator<ToolsStackParamList>();

export default function ToolsStack() {
  return (
    <Stack.Navigator>
      <Stack.Screen name="ToolsHome" component={ToolsHomeScreen} options={{ headerShown: false }} />
      <Stack.Screen name="FilmProjects" component={FilmProjectsScreen} options={{ title: '필름 재단' }} />
      <Stack.Screen name="FilmProject" component={FilmProjectScreen} options={{ title: '' }} />
    </Stack.Navigator>
  );
}
