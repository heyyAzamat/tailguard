import Ionicons from '@expo/vector-icons/Ionicons'
import type { QuoteResponse } from '@shared/api'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { router, useLocalSearchParams } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { useState } from 'react'
import { Text, View } from 'react-native'

import { QuoteCard } from '@/components/quote-card'
import { Attribution, TokenAvatar } from '@/components/risk'
import { Btn, C, Card, Chip, ErrorState, GlowCard, GlowOrb, Loading, Muted, Row, Screen } from '@/components/ui'
import { api } from '@/lib/api'
import { LINKS } from '@/lib/config'
import { amount, usd } from '@/lib/format'
import { useActiveWallet } from '@/lib/session'
import { confirmSignatures, toRaw } from '@/lib/tx'
import { useTailWallet, walletErrorMessage } from '@/lib/wallet'

const REASON: Record<string, string> = {
  liquidity_drain: '🚨 Liquidity is draining from the top pool',
  whale_sell: '🐋 A whale just sold',
  price_move: '📉 Price moved past your guard',
  risk_jump: '☠️ Risk score jumped',
}

export default function ExitScreen() {
  const { mint, reason } = useLocalSearchParams<{ mint: string; reason?: string }>()
  const { wallet } = useActiveWallet()
  const tw = useTailWallet()
  const qc = useQueryClient()
  const [share, setShare] = useState<25 | 50 | 100>(100)
  const [phase, setPhase] = useState<'idle' | 'signing' | 'confirming' | 'done' | 'failed'>('idle')
  const [sig, setSig] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const portfolio = useQuery({ queryKey: ['portfolio', wallet], queryFn: () => api.portfolio(wallet!), enabled: !!wallet })
  const h = portfolio.data?.holdings.find((x) => x.mint === mint)

  const quote = useQuery({
    queryKey: ['quote', mint, share, wallet],
    enabled: !!h && !!wallet && phase === 'idle',
    refetchInterval: 20_000, // blockhash in the tx expires ~60–90s; keep it fresh
    queryFn: async (): Promise<QuoteResponse> => {
      if (share === 100) {
        // Exact on-chain balance is read by the server → no rounding dust left behind.
        const r = await api.batchQuote({ wallet: wallet!, mints: [mint] })
        const q = r.quotes[0]
        if (!q || 'error' in q) throw new Error(q && 'error' in q ? q.error : 'No route')
        return q
      }
      return api.quote({ mint, wallet: wallet!, amount: toRaw((h!.balance * share) / 100, h!.decimals) })
    },
  })

  async function exit() {
    const q = quote.data
    if (!q || q.verdict === 'block') return
    setErr(null)
    setPhase('signing')
    try {
      const fresh = quote.dataUpdatedAt < Date.now() - 30_000 ? (await quote.refetch()).data! : q
      const [signature] = await tw.signAndSend([fresh.transaction])
      setSig(signature)
      setPhase('confirming')
      const st = await confirmSignatures([signature])
      if (st[signature] === 'confirmed') {
        setPhase('done')
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        void api.reportExit({ signatures: [signature], mints: [mint] }).catch(() => undefined)
        void qc.invalidateQueries({ queryKey: ['portfolio'] })
      } else {
        setPhase('failed')
        setErr(st[signature] === 'failed' ? 'Transaction failed on-chain (slippage or expired quote). Try again.' : 'Not confirmed yet — check Solscan.')
      }
    } catch (e) {
      setPhase('idle')
      setErr(walletErrorMessage(e))
    }
  }

  if (portfolio.isLoading) return <Loading />
  if (!h) return <ExitPreview mint={mint} wallet={wallet} reason={reason} />

  if (phase === 'done' && sig) {
    return (
      <Screen padTop={false}>
        <View className="items-center gap-4 py-10">
          <GlowOrb size={140} icon="checkmark" />
          <Text className="text-2xl font-bold text-tg-text">You&apos;re out. Safe in USDC.</Text>
          <Muted>{`${share}% of ${h.symbol} → ~${quote.data?.outUiAmount.toFixed(2)} USDC`}</Muted>
        </View>
        <Btn variant="ghost" icon="open-outline" onPress={() => void WebBrowser.openBrowserAsync(LINKS.solscanTx(sig))}>
          View on Solscan
        </Btn>
        <Btn onPress={() => router.back()}>Done</Btn>
      </Screen>
    )
  }

  return (
    <Screen padTop={false}>
      {reason && REASON[reason] ? (
        <GlowCard color={C.red}>
          <Text className="text-base font-bold text-tg-text">{REASON[reason]}</Text>
        </GlowCard>
      ) : null}

      <PairHeader uri={h.imageUrl} symbol={h.symbol} sub={`${amount(h.balance)} ${h.symbol} · ${usd(h.valueUsd)}`} />

      <Row className="justify-center gap-2">
        {([25, 50, 100] as const).map((s) => (
          <Chip key={s} active={share === s} onPress={() => setShare(s)}>
            {s === 100 ? 'All' : `${s}%`}
          </Chip>
        ))}
      </Row>

      {quote.isLoading ? <Loading label="Getting best route from Jupiter…" /> : null}
      {quote.error ? <ErrorState message={(quote.error as Error).message} onRetry={() => void quote.refetch()} /> : null}
      {quote.data ? <QuoteCard q={quote.data} symbol={h.symbol} /> : null}

      <Btn
        variant="danger"
        icon="flash"
        disabled={!quote.data || quote.data.verdict === 'block'}
        loading={phase === 'signing' || phase === 'confirming'}
        onPress={() => void exit()}
      >
        {phase === 'confirming' ? 'Confirming…' : `Sign & exit ${share === 100 ? 'all' : `${share}%`}`}
      </Btn>
      {err ? <Text className="text-center text-sm text-tg-red">{err}</Text> : null}
      <Muted className="text-center text-xs">Your wallet shows the exact transaction before you sign. TailGuard never holds funds.</Muted>
      <Attribution sources={['coingecko', 'geckoterminal']} />
      <Text className="text-center text-[10px]" style={{ color: C.muted }}>
        Swap routing by Jupiter
      </Text>
    </Screen>
  )
}

/** Demo value used when the wallet doesn't hold the token, so the route and price check can still be shown. */
const PREVIEW_USD = 100

/**
 * The wallet doesn't hold this token (e.g. a judge's empty Fake Wallet after a test alert): show what an exit
 * would look like (Jupiter route, CoinGecko price check, verdict) without anything to sign.
 */
function ExitPreview({ mint, wallet, reason }: { mint: string; wallet: string | null; reason?: string }) {
  const token = useQuery({ queryKey: ['token', mint], queryFn: () => api.token(mint) })
  const t = token.data
  const quote = useQuery({
    queryKey: ['quote-preview', mint, wallet],
    enabled: !!t?.priceUsd && !!wallet,
    queryFn: () => api.quote({ mint, wallet: wallet!, amount: toRaw(PREVIEW_USD / t!.priceUsd!, t!.decimals) }),
  })

  if (token.isLoading) return <Loading />
  if (!t) return <Screen padTop={false}><ErrorState message={(token.error as Error | null)?.message ?? 'Token not found'} /></Screen>

  return (
    <Screen padTop={false}>
      {reason && REASON[reason] ? (
        <GlowCard color={C.red}>
          <Text className="text-base font-bold text-tg-text">{REASON[reason]}</Text>
        </GlowCard>
      ) : null}
      <PairHeader uri={t.imageUrl} symbol={t.symbol} sub={`Preview for a ${usd(PREVIEW_USD)} position`} />
      <Card>
        <Muted className="text-[15px] leading-[22px]">{`This wallet doesn't hold ${t.symbol}. Here is the route and price check TailGuard runs before you'd sign a real exit.`}</Muted>
      </Card>
      {!wallet ? <ErrorState message="Sign in to get a live Jupiter quote." /> : null}
      {quote.isLoading ? <Loading label="Getting best route from Jupiter…" /> : null}
      {quote.error ? <ErrorState message={(quote.error as Error).message} onRetry={() => void quote.refetch()} /> : null}
      {quote.data ? <QuoteCard q={quote.data} symbol={t.symbol} /> : null}
      <Btn variant="danger" icon="flash" disabled onPress={() => undefined}>
        {`Nothing to sign: no ${t.symbol} in this wallet`}
      </Btn>
      <Attribution sources={['coingecko', 'geckoterminal']} />
      <Text className="text-center text-[10px]" style={{ color: C.muted }}>
        Swap routing by Jupiter
      </Text>
    </Screen>
  )
}

/** "TOKEN → USDC" header with overlapping avatars. */
function PairHeader({ uri, symbol, sub }: { uri: string | null; symbol: string; sub: string }) {
  return (
    <View className="items-center gap-2 pt-2">
      <Row>
        <View style={{ borderRadius: 36, borderWidth: 4, borderColor: C.bg }}>
          <TokenAvatar uri={uri} symbol={symbol} size={64} />
        </View>
        <View
          style={{ width: 72, height: 72, borderRadius: 36, marginLeft: -16, backgroundColor: '#2775CA', borderWidth: 4, borderColor: C.bg }}
          className="items-center justify-center"
        >
          <Text className="text-2xl font-bold text-white">$</Text>
        </View>
      </Row>
      <Text className="text-2xl font-bold text-tg-text">{symbol} → USDC</Text>
      <Muted className="text-[15px]">{sub}</Muted>
    </View>
  )
}
