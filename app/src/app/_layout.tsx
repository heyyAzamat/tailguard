import '../global.css'

import { Stack } from 'expo-router/stack'
import { useEffect } from 'react'

import { C } from '@/components/ui'
import { AppProviders } from '@/features/core/data-access/app-providers'
import { setupNotificationChannels, useNotificationRouting } from '@/lib/push'

export default function RootLayout() {
  return (
    <AppProviders>
      <Root />
    </AppProviders>
  )
}

function Root() {
  useNotificationRouting()
  useEffect(() => {
    void setupNotificationChannels()
  }, [])

  const header = {
    headerShadowVisible: false,
    headerStyle: { backgroundColor: C.bg },
    headerTintColor: C.text,
    headerTitleStyle: { color: C.text, fontWeight: '700' as const },
    contentStyle: { backgroundColor: C.bg },
  }

  return (
    <Stack screenOptions={{ ...header, animation: 'slide_from_right' }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="onboarding" options={{ headerShown: false, animation: 'fade' }} />
      <Stack.Screen name="token/[mint]" options={{ title: '' }} />
      <Stack.Screen name="exit/[mint]" options={{ title: 'Exit to USDC', presentation: 'modal' }} />
      <Stack.Screen name="panic" options={{ title: 'Panic Exit', presentation: 'modal' }} />
      <Stack.Screen name="guard/new" options={{ title: 'New guard', presentation: 'modal' }} />
      <Stack.Screen name="pro" options={{ title: 'TailGuard Pro', presentation: 'modal' }} />
    </Stack>
  )
}
