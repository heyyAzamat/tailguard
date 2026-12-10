import { useStore } from '@nanostores/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { atom } from 'nanostores'
import { useCallback } from 'react'

import { api } from './api'
import { store, type StoredSession } from './storage'
import { useTailWallet } from './wallet'

export const $session = atom<StoredSession | null>(store.getSession())
export const $watch = atom<string | null>(store.getWatch())

export function setSession(s: StoredSession | null) {
  store.setSession(s)
  $session.set(s)
  store.setWidgetWallet(s?.wallet ?? $watch.get())
}

export function setWatch(a: string | null) {
  store.setWatch(a)
  $watch.set(a)
  if (!$session.get()) store.setWidgetWallet(a)
}

/** Wallet whose data the app shows: signed-in wallet, else watched address. */
export function useActiveWallet() {
  const session = useStore($session)
  const watch = useStore($watch)
  return { wallet: session?.wallet ?? watch, isWatch: !session && !!watch, isSignedIn: !!session }
}

export function useMe() {
  const session = useStore($session)
  return useQuery({ queryKey: ['me', session?.wallet], queryFn: api.me, enabled: !!session, staleTime: 30_000 })
}

/**
 * Server nonce → ONE wallet session that authorizes + signs SIWS (MWA sign_in_payload / Seeker Connect signIn)
 * → server verifies → session. Two separate sessions (connect, then sign) time out on some wallets.
 */
export function useSignIn() {
  const wallet = useTailWallet()
  const qc = useQueryClient()
  return useCallback(async () => {
    const nonce = await api.nonce(wallet.address ?? undefined)
    const signed = await wallet.signIn(nonce)
    const res = await api.verify(signed)
    setSession({ token: res.token, expiresAt: res.expiresAt, wallet: res.user.wallet })
    qc.setQueryData(['me', res.user.wallet], res.user)
    return res.user
  }, [wallet, qc])
}

export function useSignOut() {
  const wallet = useTailWallet()
  const qc = useQueryClient()
  return useCallback(async () => {
    setSession(null)
    qc.clear()
    await wallet.disconnect().catch(() => undefined)
  }, [wallet, qc])
}
