import type { PushData } from '@shared/api'
import Constants from 'expo-constants'
import * as Device from 'expo-device'
import * as Notifications from 'expo-notifications'
import { AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications'
import { router } from 'expo-router'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Platform } from 'react-native'

import { refreshWidget } from '@/widget/refresh'

import { api } from './api'

export const CHANNELS = { guards: 'guards', alarm: 'rug-alarm' } as const
export const CATEGORY = 'guard-alert'
export const ACTION = { exit: 'exit', snooze: 'snooze' } as const

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
})

export async function setupNotificationChannels() {
  if (Platform.OS !== 'android') return
  await Notifications.setNotificationChannelAsync(CHANNELS.guards, {
    name: 'Guard alerts',
    description: 'Price, liquidity and whale alerts for tokens you guard',
    importance: AndroidImportance.HIGH,
    vibrationPattern: [0, 200, 100, 200],
    lightColor: '#C6FF3D',
  })
  // "Rug alarm": critical events (liquidity drained ≥50%, mint authority re-enabled). Loud, bypasses DND.
  await Notifications.setNotificationChannelAsync(CHANNELS.alarm, {
    name: 'Rug alarm (critical)',
    description: 'Critical rug signals. Loud, even in Do Not Disturb.',
    importance: AndroidImportance.MAX,
    bypassDnd: true,
    lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
    vibrationPattern: [0, 500, 200, 500, 200, 800],
    lightColor: '#FF3B5C',
    enableVibrate: true,
  })
  await Notifications.setNotificationCategoryAsync(CATEGORY, [
    { identifier: ACTION.exit, buttonTitle: 'Exit to USDC', options: { opensAppToForeground: true } },
    { identifier: ACTION.snooze, buttonTitle: 'Snooze 1h', options: { opensAppToForeground: false } },
  ])
}

export type PushRegistration = { ok: true; token: string } | { ok: false; reason: string }

/** Asks permission, gets Expo push token (FCM under the hood) and registers it with the server. */
export async function registerForPush(): Promise<PushRegistration> {
  if (!Device.isDevice && !Constants.isDevice) {
    // Emulators with Google Play images do receive FCM — continue anyway.
  }
  await setupNotificationChannels()
  const current = await Notifications.getPermissionsAsync()
  let granted = current.granted
  if (!granted && current.canAskAgain) granted = (await Notifications.requestPermissionsAsync()).granted
  if (!granted) return { ok: false, reason: 'Notifications are blocked. Enable them in Android settings.' }

  const projectId =
    (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ??
    Constants.easConfig?.projectId
  if (!projectId) return { ok: false, reason: 'Push not configured (missing EAS projectId).' }
  try {
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId })
    await api.registerPush(token, Device.deviceName ?? undefined)
    return { ok: true, token }
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : 'Could not get push token' }
  }
}

function routeFromUrl(url: string) {
  // tailguard://exit/<mint>?reason=...  →  /exit/<mint>?reason=...
  const path = url.replace(/^tailguard:\/\//, '/')
  router.push(path as never)
}

/** Handles taps on notifications (incl. cold start) and the action buttons. Mount once at root. */
export function useNotificationRouting() {
  const last = Notifications.useLastNotificationResponse()
  const qc = useQueryClient()

  // Alert arrived while app is open: refresh alert list, portfolio and the home-screen widget.
  useEffect(() => {
    const sub = Notifications.addNotificationReceivedListener(() => {
      void qc.invalidateQueries({ queryKey: ['events'] })
      void qc.invalidateQueries({ queryKey: ['portfolio'] })
      void refreshWidget()
    })
    return () => sub.remove()
  }, [qc])

  useEffect(() => {
    if (!last) return
    const data = last.notification.request.content.data as Partial<PushData> | undefined
    if (!data?.url) return
    if (last.actionIdentifier === ACTION.snooze) {
      void Notifications.dismissNotificationAsync(last.notification.request.identifier)
      return
    }
    routeFromUrl(data.url)
    void Notifications.clearLastNotificationResponseAsync()
  }, [last])
}
