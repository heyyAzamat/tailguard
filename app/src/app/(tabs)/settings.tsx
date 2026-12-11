import Ionicons from '@expo/vector-icons/Ionicons'
import { useMutation } from '@tanstack/react-query'
import Constants from 'expo-constants'
import { router } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { Attribution } from '@/components/risk'
import { Btn, C, Card, GlowCard, Muted, RingAvatar, Row, Screen, StatRow } from '@/components/ui'
import { LINKS } from '@/lib/config'
import { short } from '@/lib/format'
import { registerForPush } from '@/lib/push'
import { useActiveWallet, useMe, useSignIn, useSignOut } from '@/lib/session'
import { useTailWallet, walletErrorMessage } from '@/lib/wallet'

export default function Me() {
  const { wallet, isSignedIn, isWatch } = useActiveWallet()
  const me = useMe()
  const tw = useTailWallet()
  const signIn = useSignIn()
  const signOut = useSignOut()
  const [pushMsg, setPushMsg] = useState<string | null>(null)
  const login = useMutation({ mutationFn: signIn })

  const name = me.data?.skrName ?? (wallet ? short(wallet, 4) : 'Guest')
  const plan = me.data?.tier === 'genesis' ? 'Genesis' : me.data?.tier === 'pro' ? 'Pro' : 'Free'
  const interval = me.data ? (me.data.checkIntervalSec >= 60 ? `${me.data.checkIntervalSec / 60} min` : `${me.data.checkIntervalSec}s`) : '—'

  return (
    <Screen>
      <View className="items-center pt-2">
        <RingAvatar size={108} label={wallet ? name.slice(0, 2).toUpperCase() : '?'} />
        <Text className="mt-3 text-3xl font-bold text-tg-text">{name}</Text>
        <Muted className="text-[15px]">
          {isSignedIn ? `via ${tw.transport === 'seeker' ? 'Seeker Connect' : 'Mobile Wallet Adapter'}` : isWatch ? 'watch mode · read-only' : 'not signed in'}
        </Muted>
      </View>

      {isSignedIn && me.data ? (
        <View className="py-2">
          <StatRow
            items={[
              { icon: 'sparkles', color: C.lime, value: plan, label: 'Plan' },
              { icon: 'shield-checkmark', color: C.lime, value: `${me.data.guardCount}/${me.data.guardLimit}`, label: 'Guards' },
              { icon: 'timer', color: C.lime, value: interval, label: 'Checks' },
            ]}
          />
        </View>
      ) : null}

      {!isSignedIn ? (
        <View className="gap-2">
          <Btn icon="wallet" loading={login.isPending} onPress={() => login.mutate(undefined, { onSuccess: () => void registerForPush() })}>
            Connect wallet & sign in
          </Btn>
          {login.error && walletErrorMessage(login.error) ? <Text className="text-center text-sm text-tg-red">{walletErrorMessage(login.error)}</Text> : null}
        </View>
      ) : null}

      {isSignedIn ? (
        <Row className="items-stretch gap-3">
          <Pressable
            className="w-[40%]"
            onPress={async () => {
              const r = await registerForPush()
              setPushMsg(r.ok ? 'Push is on ✓' : r.reason)
            }}
          >
            <Card className="flex-1 items-center justify-center gap-1 py-5">
              <View className="h-12 w-12 items-center justify-center rounded-full bg-tg-lime/15">
                <Ionicons name="notifications" size={24} color={C.lime} />
              </View>
              <Text className="mt-1 text-lg font-bold text-tg-text">Push</Text>
              <Text numberOfLines={2} className="text-center text-sm font-semibold text-tg-lime">{pushMsg ?? 'tap to enable'}</Text>
            </Card>
          </Pressable>
          <Pressable className="flex-1" onPress={() => router.push('/pro')}>
            {me.data?.tier === 'free' ? (
              <GlowCard strong className="flex-1">
                <Ionicons name="rocket" size={28} color="#000" />
                <Text className="mt-2 text-lg font-bold text-black">Upgrade to Pro</Text>
                <Text className="mt-0.5 text-sm text-black/70">25 guards, checks every minute. Free with SGT.</Text>
              </GlowCard>
            ) : (
              <GlowCard className="flex-1">
                <Ionicons name="sparkles" size={28} color={C.lime} />
                <Text className="mt-2 text-lg font-bold text-tg-text">{me.data?.tier === 'genesis' ? 'Seeker Genesis' : 'Pro'}</Text>
                <Muted className="mt-0.5">
                  {me.data?.tier === 'pro' && me.data.proUntil ? `Active until ${new Date(me.data.proUntil).toLocaleDateString()}` : 'Pro unlocked by your Genesis Token'}
                </Muted>
              </GlowCard>
            )}
          </Pressable>
        </Row>
      ) : null}

      <GlowCard>
        <Row className="gap-4">
          <View className="h-12 w-12 items-center justify-center rounded-full bg-tg-lime/15">
            <Ionicons name="apps" size={22} color={C.lime} />
          </View>
          <View className="flex-1">
            <Text className="text-base font-bold text-tg-text">Add the home-screen widget</Text>
            <Muted>Long-press the home screen → Widgets → TailGuard.</Muted>
          </View>
        </Row>
      </GlowCard>

      <Card className="gap-1 py-2">
        <LinkRow icon="document-text" label="Privacy policy" url={LINKS.privacy} />
        <LinkRow icon="reader" label="Terms" url={LINKS.terms} />
        <LinkRow icon="logo-github" label="Source code" url="https://github.com/heyyAzamat/tailguard" />
      </Card>

      {isSignedIn || isWatch ? (
        <Btn variant="ghost" icon="log-out-outline" onPress={() => void signOut()}>
          {isSignedIn ? 'Sign out' : 'Stop watching'}
        </Btn>
      ) : null}

      <Muted className="text-center text-xs">
        TailGuard v{Constants.expoConfig?.version ?? '1.0.0'} · Solana mainnet
      </Muted>
      <Attribution />
    </Screen>
  )
}

function LinkRow({ icon, label, url }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; url: string }) {
  return (
    <Pressable onPress={() => void WebBrowser.openBrowserAsync(url)} className="flex-row items-center gap-3 py-2.5 active:opacity-70">
      <View className="h-10 w-10 items-center justify-center rounded-full bg-tg-card2">
        <Ionicons name={icon} size={18} color={C.text} />
      </View>
      <Text className="flex-1 text-base text-tg-text">{label}</Text>
      <Ionicons name="chevron-forward" size={18} color={C.muted} />
    </Pressable>
  )
}
