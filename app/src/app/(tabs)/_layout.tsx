import Ionicons from '@expo/vector-icons/Ionicons'
import { Redirect } from 'expo-router'
import { Tabs } from 'expo-router/js-tabs'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { C } from '@/components/ui'
import { store } from '@/lib/storage'

type IconName = React.ComponentProps<typeof Ionicons>['name']
const tab = (on: IconName, off: IconName) => ({
  tabBarIcon: ({ color, focused }: { color: unknown; focused: boolean; size: number }) => (
    <View style={{ alignItems: 'center', width: 64 }}>
      {focused ? (
        <View style={{ position: 'absolute', top: -11, width: 34, height: 4, borderRadius: 4, backgroundColor: C.lime }} />
      ) : null}
      <Ionicons color={color as string} name={focused ? on : off} size={25} />
    </View>
  ),
})

export default function TabsLayout() {
  const insets = useSafeAreaInsets()
  if (!store.isOnboarded()) return <Redirect href="/onboarding" />
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: C.bg },
        tabBarActiveTintColor: C.lime,
        tabBarInactiveTintColor: C.muted,
        tabBarHideOnKeyboard: true,
        tabBarStyle: { backgroundColor: C.bg, borderTopColor: C.line, borderTopWidth: 1, height: 74 + insets.bottom, paddingTop: 10, paddingBottom: insets.bottom + 8 },
        tabBarLabelStyle: { fontWeight: '500', fontSize: 12, marginTop: 2 },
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
