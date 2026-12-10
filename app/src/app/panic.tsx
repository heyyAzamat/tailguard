// Panic Exit: dump every selected high-risk token to USDC with ONE wallet prompt (MWA signAndSendTransactions batch).
import Ionicons from '@expo/vector-icons/Ionicons'
import { MINTS, type QuoteResponse } from '@shared/api'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { useMemo, useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { VERDICT } from '@/components/quote-card'
import { Attribution, RiskBadge, TokenAvatar } from '@/components/risk'
import { Btn, C, Card, Divider, Empty, Loading, Muted, Row, Screen } from '@/components/ui'
import { api } from '@/lib/api'
import { LINKS } from '@/lib/config'
import { usd } from '@/lib/format'
import { useActiveWallet } from '@/lib/session'
import { confirmSignatures } from '@/lib/tx'
import { useTailWallet, walletErrorMessage } from '@/lib/wallet'

export default function Panic() {
  const { wallet } = useActiveWallet()
  const tw = useTailWallet()
  const qc = useQueryClient()
  const portfolio = useQuery({ queryKey: ['portfolio', wallet], queryFn: () => api.portfolio(wallet!), enabled: !!wallet })
  const candidates = useMemo(
    () => (portfolio.data?.holdings ?? []).filter((h) => !h.isNative && h.mint !== MINTS.USDC && (h.valueUsd ?? 0) >= 1),
    [portfolio.data],
  )
  // null = untouched → default selection is every red-risk token
  const [picked, setPicked] = useState<Set<string> | null>(null)
  const selected = useMemo(
    () => picked ?? new Set(candidates.filter((h) => h.score?.band === 'red').map((h) => h.mint)),
    [picked, candidates],
  )

  const quotes = useMutation({
    mutationFn: () => api.batchQuote({ wallet: wallet!, mints: [...selected] }),
  })
  const [result, setResult] = useState<Record<string, 'confirmed' | 'failed' | 'pending'> | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const ok = (quotes.data?.quotes ?? []).filter((q): q is QuoteResponse => 'transaction' in q && q.verdict !== 'block')
  const totalOut = ok.reduce((s, q) => s + q.outUiAmount, 0)

  async function go() {
    setBusy(true)
    setErr(null)
    try {
      // Re-quote right before signing so all blockhashes are fresh.
      const fresh = await quotes.mutateAsync()
      const txs = fresh.quotes.filter((q): q is QuoteResponse => 'transaction' in q && q.verdict !== 'block')
      if (txs.length === 0) throw new Error('No safe routes to exit')
      const sigs = await tw.signAndSend(txs.map((q) => q.transaction))
      const st = await confirmSignatures(sigs)
      setResult(st)
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      void api.reportExit({ signatures: sigs, mints: txs.map((q) => q.inputMint) }).catch(() => undefined)
      void qc.invalidateQueries({ queryKey: ['portfolio'] })
    } catch (e) {
      setErr(walletErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  if (portfolio.isLoading) return <Loading />

  if (result) {
    const sigs = Object.entries(result)
    const good = sigs.filter(([, s]) => s === 'confirmed').length
    return (
      <Screen padTop={false}>
        <View className="items-center gap-3 py-8">
          <Ionicons name={good === sigs.length ? 'shield-checkmark' : 'warning'} size={56} color={good === sigs.length ? C.lime : C.amber} />
          <Text className="text-2xl font-bold text-tg-text">
            {good}/{sigs.length} exits confirmed
          </Text>
          <Muted>~{totalOut.toFixed(2)} USDC secured</Muted>
        </View>
        {sigs.map(([s, status]) => (
          <Pressable key={s} onPress={() => void WebBrowser.openBrowserAsync(LINKS.solscanTx(s))}>
            <Row className="justify-between py-1">
              <Text className="text-tg-text">{s.slice(0, 16)}…</Text>
              <Text className={status === 'confirmed' ? 'text-tg-lime' : status === 'failed' ? 'text-tg-red' : 'text-tg-amber'}>{status}</Text>
            </Row>
          </Pressable>
        ))}
        <Btn onPress={() => router.back()}>Done</Btn>
      </Screen>
    )
  }

  if (candidates.length === 0) {
    return (
      <Screen padTop={false}>
        <Empty icon="happy-outline" title="Nothing to exit" body="No tokens worth $1+ besides SOL and USDC." />
      </Screen>
    )
  }

  return (
    <Screen padTop={false}>
      <Muted>Pick tokens to dump into USDC. Your wallet will ask once and sign all swaps together.</Muted>
      <Card className="py-1">
        {candidates.map((h, i) => {
          const on = selected.has(h.mint)
          const q = quotes.data?.quotes.find((x) => x.inputMint === h.mint)
          return (
            <View key={h.mint}>
              {i > 0 ? <Divider /> : null}
              <Pressable
                onPress={() => {
                  const next = new Set(selected)
                  if (on) next.delete(h.mint)
                  else next.add(h.mint)
                  setPicked(next)
                  quotes.reset()
                }}
                className="flex-row items-center gap-3 py-3"
              >
                <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? C.red : C.muted} />
                <TokenAvatar uri={h.imageUrl} symbol={h.symbol} size={32} />
                <View className="flex-1">
                  <Row className="gap-2">
                    <Text className="font-semibold text-tg-text">{h.symbol}</Text>
                    <RiskBadge score={h.score} />
                  </Row>
                  {q ? (
                    'error' in q ? (
                      <Text className="text-xs text-tg-red">{q.error}</Text>
                    ) : (
                      <Text className="text-xs" style={{ color: VERDICT[q.verdict].color }}>
                        → {q.outUiAmount.toFixed(2)} USDC · dev {q.deviationPct?.toFixed(1) ?? '–'}%
                      </Text>
                    )
                  ) : null}
                </View>
                <Text className="text-tg-text">{usd(h.valueUsd)}</Text>
              </Pressable>
            </View>
          )
        })}
      </Card>

      {quotes.data ? (
        <Card className="gap-1">
          <Muted>Total you receive (est.)</Muted>
          <Text className="text-3xl font-black text-tg-text">{totalOut.toFixed(2)} USDC</Text>
          <Muted className="text-xs">Quotes far from the CoinGecko price are skipped automatically.</Muted>
        </Card>
      ) : (
        <Btn variant="ghost" icon="calculator" disabled={selected.size === 0} loading={quotes.isPending} onPress={() => quotes.mutate()}>
          {`Preview ${selected.size} exits`}
        </Btn>
      )}

      <Btn variant="danger" icon="flash" disabled={selected.size === 0} loading={busy} onPress={() => void go()}>
        {`PANIC EXIT ${selected.size} → USDC`}
      </Btn>
      {err ? <Text className="text-center text-sm text-tg-red">{err}</Text> : null}
      <Attribution />
    </Screen>
  )
}
