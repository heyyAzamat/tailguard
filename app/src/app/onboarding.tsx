import Ionicons from '@expo/vector-icons/Ionicons'
import { SeekerConnectButton } from '@solana-mobile/seeker-connect-react-native'
import { router } from 'expo-router'
import { useState } from 'react'
import { Text, TextInput, View } from 'react-native'

import { Btn, C, Muted, Screen } from '@/components/ui'
import { SAMPLE_WALLETS } from '@/lib/config'
import { registerForPush } from '@/lib/push'
import { isAddress } from '@/lib/scan-parse'
import { setWatch, useSignIn } from '@/lib/session'
import { store } from '@/lib/storage'
import { useTailWallet, walletErrorMessage } from '@/lib/wallet'

const POINTS: { icon: React.ComponentProps<typeof Ionicons>['name']; title: string; body: string }[] = [
  { icon: 'pulse', title: 'Rug signals in your pocket', body: 'Liquidity drains, whale dumps and authority changes on the tokens you hold — pushed the minute they happen.' },
  { icon: 'flash', title: 'Exit in two taps', body: 'Tap the alert, check the Jupiter quote against the CoinGecko price, sign in your wallet. Done.' },
  { icon: 'scan', title: 'Scan before you buy', body: 'Point the camera at any token QR or link and get a plain-language risk score.' },
]

export default function Onboarding() {
  const wallet = useTailWallet()
  const signIn = useSignIn()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [watchInput, setWatchInput] = useState('')
  const [showWatch, setShowWatch] = useState(false)

  async function onConnect() {
    setBusy(true)
    setError(null)
    try {
      await signIn()
      store.setOnboarded()
      void registerForPush()
      router.replace('/')
    } catch (e) {
      setError(walletErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  function onWatch(address: string) {
    setWatch(address)
    store.setOnboarded()
    router.replace('/')
  }

  return (
    <Screen>
      <View className="mt-6 items-center gap-3">
        <View className="h-20 w-20 items-center justify-center rounded-[28px] bg-tg-lime">
          <Ionicons name="shield-half" size={44} color="#000" />
        </View>
        <Text className="text-4xl font-black tracking-tight text-tg-text">TailGuard</Text>
        <Muted className="text-center text-base">Your pocket bodyguard for long-tail tokens.</Muted>
      </View>

      <View className="mt-4 gap-4">
        {POINTS.map((p) => (
          <View key={p.title} className="flex-row gap-4 rounded-3xl border border-tg-line bg-tg-card p-4">
            <View className="h-11 w-11 items-center justify-center rounded-2xl bg-tg-card2">
              <Ionicons name={p.icon} size={22} color={C.lime} />
            </View>
            <View className="flex-1 gap-1">
              <Text className="text-base font-semibold text-tg-text">{p.title}</Text>
              <Muted>{p.body}</Muted>
            </View>
          </View>
        ))}
      </View>

      <View className="mt-4 gap-3">
        {wallet.isSeeker ? (
          <SeekerConnectButton variant="sign-in" theme="dark" style={{ height: 56 }} onPress={() => void onConnect()} />
        ) : (
          <Btn icon="wallet" loading={busy} onPress={() => void onConnect()}>
            Connect wallet & sign in
          </Btn>
        )}
        {error ? <Text className="text-center text-sm text-tg-red">{error}</Text> : null}
        <Muted className="text-center text-xs">
          Sign-In With Solana proves you own the wallet. No transaction, no fee.
        </Muted>

        {showWatch ? (
          <View className="gap-2 rounded-3xl border border-tg-line bg-tg-card p-4">
            <Text className="font-semibold text-tg-text">Watch any wallet (read-only)</Text>
            <TextInput
              value={watchInput}
              onChangeText={setWatchInput}
              placeholder="Solana address"
              placeholderTextColor={C.muted}
              autoCapitalize="none"
              autoCorrect={false}
              className="h-12 rounded-2xl bg-tg-card2 px-4 text-tg-text"
            />
            <Btn size="md" disabled={!isAddress(watchInput.trim())} onPress={() => onWatch(watchInput.trim())}>
              Watch
            </Btn>
            {SAMPLE_WALLETS.map((w) => (
              <Btn key={w.address} size="md" variant="ghost" icon="eye" onPress={() => onWatch(w.address)}>
                {`Try sample: ${w.label}`}
              </Btn>
            ))}
          </View>
        ) : (
          <Btn variant="outline" icon="eye-outline" onPress={() => setShowWatch(true)}>
            Just look around first
          </Btn>
        )}
      </View>
    </Screen>
  )
}
