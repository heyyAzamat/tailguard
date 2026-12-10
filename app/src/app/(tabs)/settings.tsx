import Ionicons from '@expo/vector-icons/Ionicons'
import { useMutation } from '@tanstack/react-query'
import Constants from 'expo-constants'
import { router } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { Attribution } from '@/components/risk'
import { Btn, C, Card, Divider, H1, Label, Muted, Row, Screen } from '@/components/ui'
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

  return (
    <Screen>
      <H1>Me</H1>
      <Card className="gap-3">
        <Row className="gap-3">
          <View className="h-12 w-12 items-center justify-center rounded-2xl bg-tg-card2">
            <Ionicons name={isSignedIn ? 'person' : 'eye'} size={24} color={C.lime} />
          </View>
          <View className="flex-1">
            <Text className="text-base font-bold text-tg-text">{me.data?.skrName ?? (wallet ? short(wallet, 6) : 'Not signed in')}</Text>
            <Muted>
              {isSignedIn ? `Signed in via ${tw.transport === 'seeker' ? 'Seeker Connect' : 'Mobile Wallet Adapter'}` : isWatch ? 'Watch mode (read-only)' : '—'}
            </Muted>
          </View>
        </Row>
        {isSignedIn && me.data ? (
          <>
            <Divider />
            <Row className="justify-between">
              <Muted>Plan</Muted>
              <Text className="font-bold text-tg-lime">
                {me.data.tier === 'genesis' ? 'Seeker Genesis' : me.data.tier === 'pro' ? `Pro · until ${new Date(me.data.proUntil!).toLocaleDateString()}` : 'Free'}
              </Text>
            </Row>
            <Row className="justify-between">
              <Muted>Guards</Muted>
              <Text className="text-tg-text">
                {me.data.guardCount}/{me.data.guardLimit}
              </Text>
            </Row>
            {me.data.tier === 'free' ? (
              <Btn size="md" icon="rocket" onPress={() => router.push('/pro')}>
                Upgrade
              </Btn>
            ) : null}
          </>
        ) : null}
        {!isSignedIn ? (
          <Btn
            icon="wallet"
            loading={login.isPending}
            onPress={() => login.mutate(undefined, { onSuccess: () => void registerForPush() })}
          >
            Connect wallet & sign in
          </Btn>
        ) : null}
        {login.error && walletErrorMessage(login.error) ? <Text className="text-sm text-tg-red">{walletErrorMessage(login.error)}</Text> : null}
      </Card>

      {isSignedIn ? (
        <Card className="gap-3">
          <Label>Notifications</Label>
          <Btn
            size="md"
            variant="ghost"
            icon="notifications"
            onPress={async () => {
              const r = await registerForPush()
              setPushMsg(r.ok ? 'Push enabled on this device ✓' : r.reason)
            }}
          >
            Enable push on this device
          </Btn>
          {pushMsg ? <Muted>{pushMsg}</Muted> : null}
          <Muted className="text-xs">Tip: add the TailGuard widget to your home screen — long-press the home screen → Widgets.</Muted>
        </Card>
      ) : null}

      <Card className="gap-1">
        <LinkRow icon="document-text-outline" label="Privacy policy" url={LINKS.privacy} />
        <Divider />
        <LinkRow icon="reader-outline" label="Terms" url={LINKS.terms} />
        <Divider />
        <LinkRow icon="logo-github" label="Source code" url="https://github.com/heyyAzamat/tailguard" />
      </Card>

      {isSignedIn || isWatch ? (
        <Btn variant="outline" icon="log-out-outline" onPress={() => void signOut()}>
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
    <Pressable onPress={() => void WebBrowser.openBrowserAsync(url)} className="flex-row items-center gap-3 py-3">
      <Ionicons name={icon} size={20} color={C.muted} />
      <Text className="flex-1 text-tg-text">{label}</Text>
      <Ionicons name="open-outline" size={16} color={C.muted} />
    </Pressable>
  )
}
