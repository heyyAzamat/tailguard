import Ionicons from '@expo/vector-icons/Ionicons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'
import { useState } from 'react'
import { Text, View } from 'react-native'

import { Attribution } from '@/components/risk'
import { Btn, C, Card, Chip, Divider, Label, Loading, Muted, Row, Screen } from '@/components/ui'
import { api, ApiRequestError } from '@/lib/api'
import { useMe } from '@/lib/session'
import { confirmSignatures } from '@/lib/tx'
import { useTailWallet, walletErrorMessage } from '@/lib/wallet'

const PERKS = [
  ['shield', '25 guards instead of 3'],
  ['timer', 'Checks every 60 s instead of 5 min'],
  ['alarm', 'Rug alarm on every guard'],
  ['flash', 'Panic Exit for the whole bag'],
] as const

export default function Pro() {
  const me = useMe()
  const qc = useQueryClient()
  const tw = useTailWallet()
  const quote = useQuery({ queryKey: ['pro-quote'], queryFn: api.proQuote, refetchInterval: 30_000 })
  const [pick, setPick] = useState<'SKR' | 'USDC'>('SKR')
  const [phase, setPhase] = useState<'idle' | 'paying' | 'done'>('idle')
  const [err, setErr] = useState<string | null>(null)

  const sgt = useMutation({
    mutationFn: api.claimSgt,
    onSuccess: (r) => {
      qc.setQueryData(['me', r.me.wallet], r.me)
      if (r.ok) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    },
  })

  async function pay() {
    const opt = quote.data?.options.find((o) => o.symbol === pick)
    if (!opt) return
    setErr(null)
    setPhase('paying')
    try {
      const { transaction } = await api.proTx(opt.mint)
      const [sig] = await tw.signAndSend([transaction])
      const st = await confirmSignatures([sig])
      if (st[sig] !== 'confirmed') throw new Error('Payment not confirmed — check your wallet activity.')
      const r = await api.payPro(sig)
      qc.setQueryData(['me', r.me.wallet], r.me)
      setPhase('done')
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    } catch (e) {
      setPhase('idle')
      setErr(walletErrorMessage(e))
    }
  }

  const tier = me.data?.tier
  if (tier && tier !== 'free') {
    return (
      <Screen padTop={false}>
        <View className="items-center gap-3 py-10">
          <Ionicons name="shield-checkmark" size={64} color={C.lime} />
          <Text className="text-2xl font-bold text-tg-text">{tier === 'genesis' ? 'Seeker Genesis unlocked' : 'You are Pro'}</Text>
          <Muted className="text-center">25 guards · 60 s checks · rug alarm</Muted>
        </View>
        <Btn onPress={() => router.back()}>Back to guards</Btn>
      </Screen>
    )
  }

  const opt = quote.data?.options.find((o) => o.symbol === pick)

  return (
    <Screen padTop={false}>
      <Card className="gap-3">
        {PERKS.map(([icon, text]) => (
          <Row key={text} className="gap-3">
            <Ionicons name={icon} size={20} color={C.lime} />
            <Text className="text-tg-text">{text}</Text>
          </Row>
        ))}
      </Card>

      <Card className="gap-3 border-tg-lime/50">
        <Row className="gap-3">
          <Ionicons name="phone-portrait" size={24} color={C.lime} />
          <View className="flex-1">
            <Text className="text-base font-bold text-tg-text">Own a Seeker? It&apos;s free.</Text>
            <Muted>We check your Seeker Genesis Token on-chain. One device = one account.</Muted>
          </View>
        </Row>
        <Btn variant="ghost" icon="key" loading={sgt.isPending} onPress={() => sgt.mutate()}>
          Verify Seeker Genesis Token
        </Btn>
        {sgt.data && !sgt.data.ok ? <Muted className="text-center">No Seeker Genesis Token in this wallet.</Muted> : null}
        {sgt.error ? (
          <Text className="text-center text-sm text-tg-red">
            {sgt.error instanceof ApiRequestError && sgt.error.code === 'conflict'
              ? 'This Genesis Token is already linked to another wallet.'
              : (sgt.error as Error).message}
          </Text>
        ) : null}
      </Card>

      <Divider />
      <Label>Or pay 30 days</Label>
      {quote.isLoading ? <Loading /> : null}
      {quote.data ? (
        <Card className="gap-3">
          <Row className="gap-2">
            {quote.data.options.map((o) => (
              <Chip key={o.symbol} active={pick === o.symbol} onPress={() => setPick(o.symbol)}>
                {o.symbol}
              </Chip>
            ))}
          </Row>
          {opt ? (
            <View>
              <Text className="text-4xl font-black text-tg-text">
                {opt.uiAmount.toLocaleString('en-US', { maximumFractionDigits: opt.symbol === 'USDC' ? 2 : 2 })} {opt.symbol}
              </Text>
              <Muted>
                = ${quote.data.usd} at {opt.symbol} ${opt.priceUsd.toPrecision(4)} (CoinGecko price, refreshed every 30s)
              </Muted>
            </View>
          ) : null}
          <Btn icon="card" loading={phase === 'paying'} onPress={() => void pay()}>
            {`Pay with ${pick}`}
          </Btn>
          {phase === 'done' ? <Text className="text-center text-tg-lime">Payment confirmed — Pro is on!</Text> : null}
          {err ? <Text className="text-center text-sm text-tg-red">{err}</Text> : null}
        </Card>
      ) : null}
      <Attribution sources={['coingecko']} />
    </Screen>
  )
}
