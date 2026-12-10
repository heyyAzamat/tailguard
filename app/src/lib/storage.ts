import { createMMKV } from 'react-native-mmkv'

export const storage = createMMKV({ id: 'tailguard' })

const KEYS = {
  session: 'session', // { token, expiresAt, wallet }
  watch: 'watch-wallet', // address being viewed in watch mode
  onboarded: 'onboarded',
  widgetWallet: 'widget-wallet', // read by the widget task handler (headless)
} as const

export type StoredSession = { token: string; expiresAt: number; wallet: string }

function getJson<T>(key: string): T | null {
  const raw = storage.getString(key)
  if (!raw) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

export const store = {
  getSession(): StoredSession | null {
    const s = getJson<StoredSession>(KEYS.session)
    return s && s.expiresAt > Date.now() ? s : null
  },
  setSession(s: StoredSession | null) {
    if (s) storage.set(KEYS.session, JSON.stringify(s))
    else storage.remove(KEYS.session)
  },
  getWatch: () => storage.getString(KEYS.watch) ?? null,
  setWatch(a: string | null) {
    if (a) storage.set(KEYS.watch, a)
    else storage.remove(KEYS.watch)
  },
  isOnboarded: () => storage.getBoolean(KEYS.onboarded) ?? false,
  setOnboarded: () => storage.set(KEYS.onboarded, true),
  getWidgetWallet: () => storage.getString(KEYS.widgetWallet) ?? null,
  setWidgetWallet(a: string | null) {
    if (a) storage.set(KEYS.widgetWallet, a)
    else storage.remove(KEYS.widgetWallet)
  },
}
