import Ionicons from '@expo/vector-icons/Ionicons'
import { Redirect } from 'expo-router'
import { Tabs } from 'expo-router/js-tabs'

import { C } from '@/components/ui'
import { store } from '@/lib/storage'

type IconName = React.ComponentProps<typeof Ionicons>['name']
const tab = (on: IconName, off: IconName) => ({
  tabBarIcon: ({ color, focused, size }: { color: unknown; focused: boolean; size: number }) => (
    <Ionicons color={color as string} name={focused ? on : off} size={size} />
  ),
})

export default function TabsLayout() {
  if (!store.isOnboarded()) return <Redirect href="/onboarding" />
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: C.bg },
        tabBarActiveTintColor: C.lime,
        tabBarInactiveTintColor: C.muted,
        tabBarHideOnKeyboard: true,
        tabBarStyle: { backgroundColor: C.bg, borderTopColor: C.line, height: 64, paddingTop: 6 },
        tabBarLabelStyle: { fontWeight: '600', fontSize: 11 },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Portfolio', ...tab('pie-chart', 'pie-chart-outline') }} />
      <Tabs.Screen name="guards" options={{ title: 'Guards', ...tab('shield', 'shield-outline') }} />
      <Tabs.Screen name="scan" options={{ title: 'Scan', ...tab('scan-circle', 'scan-circle-outline') }} />
      <Tabs.Screen name="alerts" options={{ title: 'Alerts', ...tab('notifications', 'notifications-outline') }} />
      <Tabs.Screen name="settings" options={{ title: 'Me', ...tab('person-circle', 'person-circle-outline') }} />
    </Tabs>
  )
}
