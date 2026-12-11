import Ionicons from '@expo/vector-icons/Ionicons'
import { SeekerConnectButton } from '@solana-mobile/seeker-connect-react-native'
import { router } from 'expo-router'
import { useState } from 'react'
import { ScrollView, Text, TextInput, View } from 'react-native'

import { Btn, C, Dots, GlowOrb, Muted, Screen } from '@/components/ui'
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
  const [page, setPage] = useState(0)
  const [pageW, setPageW] = useState(0)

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
      <View className="items-center">
        <GlowOrb size={150} icon="shield-checkmark" />
        <Muted className="-mt-2 text-base">Hello, degen</Muted>
        <Text className="mt-2 text-center text-[34px] font-bold leading-[40px] tracking-tight text-tg-text">
          Your pocket bodyguard for long-tail tokens
        </Text>
      </View>

      <View className="mt-2">
        <ScrollView
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onLayout={(e) => setPageW(e.nativeEvent.layout.width)}
          onMomentumScrollEnd={(e) => setPage(Math.round(e.nativeEvent.contentOffset.x / Math.max(1, pageW)))}
        >
          {POINTS.map((p) => (
            <View key={p.title} style={{ width: pageW || undefined }} className="pr-0">
              <View className="gap-3 rounded-[28px] border border-white/10 bg-tg-card p-5">
                <View className="h-11 w-11 items-center justify-center rounded-full bg-tg-lime/15">
                  <Ionicons name={p.icon} size={22} color={C.lime} />
                </View>
                <Text className="text-xl font-semibold text-tg-text">{p.title}</Text>
                <Muted className="text-[15px] leading-[22px]">{p.body}</Muted>
              </View>
            </View>
          ))}
        </ScrollView>
        <View className="mt-3">
          <Dots count={POINTS.length} index={page} />
        </View>
      </View>

      <View className="mt-2 gap-3">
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
          <View className="gap-2 rounded-[28px] bg-tg-card p-4">
            <Text className="font-semibold text-tg-text">Watch any wallet (read-only)</Text>
            <TextInput
              value={watchInput}
              onChangeText={setWatchInput}
              placeholder="Solana address"
              placeholderTextColor={C.muted}
              autoCapitalize="none"
              autoCorrect={false}
              className="h-12 rounded-full bg-tg-card2 px-5 text-tg-text"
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
          <Btn variant="ghost" icon="eye-outline" onPress={() => setShowWatch(true)}>
            Just look around first
          </Btn>
        )}
      </View>
    </Screen>
  )
}
