import { Tabs } from 'expo-router';
import { FloatingTabBar } from '@/components/tab-bar';
import { useSettings } from '@/lib/settings';

/** Home · Buildings · (New assessment) · My assessments · Settings, in the reading direction. */
export default function TabsLayout() {
  const { t, colors } = useSettings();
  return (
    <Tabs
      tabBar={(props) => <FloatingTabBar {...props} />}
      screenOptions={{ headerShown: false, animation: 'fade', sceneStyle: { backgroundColor: colors.bg } }}
    >
      <Tabs.Screen name="index" options={{ title: t('tabs.home') }} />
      <Tabs.Screen name="buildings" options={{ title: t('tabs.buildings') }} />
      <Tabs.Screen name="assessments" options={{ title: t('tabs.assessments'), tabBarLabel: t('tabs.assessmentsShort') }} />
      <Tabs.Screen name="settings" options={{ title: t('tabs.settings') }} />
    </Tabs>
  );
}
