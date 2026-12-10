import Ionicons from '@expo/vector-icons/Ionicons'
import { useStore } from '@nanostores/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useEffect } from 'react'
import { Pressable, Text, View } from 'react-native'

import { Attribution, TokenRow } from '@/components/risk'
import { Btn, C, Card, changeColor, Divider, Empty, ErrorState, Label, Loading, Muted, Row, Screen } from '@/components/ui'
import { api } from '@/lib/api'
import { ago, amount, pct, short, usd } from '@/lib/format'
import { SAMPLE_WALLETS } from '@/lib/config'
import { $watch, setWatch, useActiveWallet, useMe } from '@/lib/session'
import { refreshWidget } from '@/widget/refresh'

export default function Portfolio() {
  const active = useActiveWallet()
  const { isSignedIn } = active
  // A signed-in user (e.g. a judge with an empty Fake Wallet) can still peek at a sample wallet here.
  const peek = useStore($watch)
  const wallet = isSignedIn && peek ? peek : active.wallet
  const isWatch = active.isWatch || (isSignedIn && !!peek)
  const me = useMe()
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ['portfolio', wallet],
    queryFn: () => api.portfolio(wallet!),
    enabled: !!wallet,
    refetchInterval: 60_000,
  })
  const guards = useQuery({ queryKey: ['guards'], queryFn: api.guards, enabled: isSignedIn })
  const feed = useQuery({ queryKey: ['feed'], queryFn: api.feed, refetchInterval: 60_000 })
  const quick = useMutation({
    mutationFn: api.quickGuard,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['guards'] }),
  })

  useEffect(() => {
    if (q.data) void refreshWidget()
  }, [q.data])

  if (!wallet) {
    return (
      <Screen>
        <Empty
          icon="wallet-outline"
          title="No wallet yet"
          body="Sign in with your wallet or watch any address."
          action={<Btn onPress={() => router.push('/onboarding')}>Get started</Btn>}
        />
      </Screen>
    )
  }

  const p = q.data
  const red = p?.holdings.filter((h) => h.score?.band === 'red') ?? []
  const noGuards = isSignedIn && !isWatch && guards.data && guards.data.guards.length === 0

  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <Row className="justify-between">
        <View>
          <Label>{isWatch ? 'Watching' : 'Your portfolio'}</Label>
          <Text className="text-base font-semibold text-tg-text">{p?.skrName ?? short(wallet, 6)}</Text>
        </View>
        <Row className="gap-2">
          {me.data?.tier && me.data.tier !== 'free' ? (
            <View className="rounded-full bg-tg-lime/15 px-3 py-1">
              <Text className="text-xs font-bold text-tg-lime">{me.data.tier === 'genesis' ? 'SEEKER GENESIS' : 'PRO'}</Text>
            </View>
          ) : null}
          {isWatch ? (
            <Pressable onPress={() => setWatch(null)} hitSlop={10}>
              <Ionicons name="close-circle" size={24} color={C.muted} />
            </Pressable>
          ) : null}
        </Row>
      </Row>

      {q.isLoading ? <Loading label="Reading wallet via CoinGecko…" /> : null}
      {q.error ? <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} /> : null}

      {p ? (
        <>
          <View className="gap-1">
            <Text className="text-5xl font-black tracking-tight text-tg-text">{usd(p.totalValueUsd)}</Text>
            <Row className="gap-3">
              <Text className={`text-base font-semibold ${changeColor(p.change24hUsd)}`}>
                {usd(p.change24hUsd, { sign: true })} ({pct(p.change24hPct)}) 24h
              </Text>
            </Row>
            {p.unrealizedPnlUsd != null || p.realizedPnlUsd != null ? (
              <Row className="gap-4">
                <Muted>
                  Unrealized <Text className={changeColor(p.unrealizedPnlUsd)}>{usd(p.unrealizedPnlUsd, { sign: true, compact: true })}</Text>
                </Muted>
                <Muted>
                  Realized <Text className={changeColor(p.realizedPnlUsd)}>{usd(p.realizedPnlUsd, { sign: true, compact: true })}</Text>
                </Muted>
              </Row>
            ) : null}
          </View>

          {red.length > 0 ? (
            <Card className="gap-3 border-tg-red/50 bg-tg-red/10">
              <Row className="gap-3">
                <Ionicons name="skull" size={24} color={C.red} />
                <View className="flex-1">
                  <Text className="text-base font-bold text-tg-text">
                    {red.length} high-risk {red.length === 1 ? 'token' : 'tokens'} · {usd(red.reduce((s, h) => s + (h.valueUsd ?? 0), 0), { compact: true })}
                  </Text>
                  <Muted>{red.map((h) => h.symbol).join(', ')}</Muted>
                </View>
              </Row>
              {isSignedIn && !isWatch ? (
                <Btn variant="danger" icon="flash" onPress={() => router.push('/panic')}>
                  Panic Exit → USDC
                </Btn>
              ) : null}
            </Card>
          ) : null}

          {noGuards && p.holdings.length > 0 ? (
            <Card className="gap-3">
              <Row className="gap-3">
                <Ionicons name="shield-checkmark" size={24} color={C.lime} />
                <View className="flex-1">
                  <Text className="text-base font-bold text-tg-text">Guard my whole bag</Text>
                  <Muted>Liquidity-drain and −25% alerts on every token worth $5+.</Muted>
                </View>
              </Row>
              <Btn loading={quick.isPending} onPress={() => quick.mutate()}>
                Turn on guards
              </Btn>
              {quick.data ? <Muted className="text-center">{quick.data.created} guards created</Muted> : null}
              {quick.error ? <Text className="text-center text-sm text-tg-red">{(quick.error as Error).message}</Text> : null}
            </Card>
          ) : null}

          <Card className="py-1">
            {p.holdings.length === 0 ? (
              <View className="items-center gap-2 py-8">
                <Ionicons name="file-tray-outline" size={28} color={C.muted} />
                <Text className="text-tg-text">This wallet holds no tokens</Text>
                <Muted className="text-center">Try watching a sample wallet or scan any token.</Muted>
                <Row className="gap-2">
                  {!isWatch && SAMPLE_WALLETS[0] ? (
                    <Btn size="md" icon="eye" onPress={() => setWatch(SAMPLE_WALLETS[0]!.address)}>
                      Watch sample wallet
                    </Btn>
                  ) : null}
                  <Btn size="md" variant="ghost" icon="scan" onPress={() => router.push('/scan')}>
                    Scan a token
                  </Btn>
                </Row>
              </View>
            ) : (
              p.holdings.map((h, i) => (
                <View key={`${h.mint}:${h.isNative ? 'native' : 'spl'}`}>
                  {i > 0 ? <Divider /> : null}
                  <TokenRow
                    t={h}
                    sub={`${amount(h.balance)} ${h.symbol}`}
                    right={{ top: usd(h.valueUsd), bottom: pct(h.change24hPct) }}
                    onPress={() => router.push({ pathname: '/token/[mint]', params: { mint: h.mint } })}
                  />
                </View>
              ))
            )}
          </Card>
          <Muted className="text-center text-xs">Updated {ago(p.updatedAt)} · pull to refresh</Muted>
        </>
      ) : null}

      {feed.data && feed.data.events.length > 0 ? (
        <Card className="gap-2">
          <Row className="justify-between">
            <Label>Caught by TailGuard · 24h</Label>
            <Text className="text-sm font-bold text-tg-lime">{feed.data.caught24h}</Text>
          </Row>
          {feed.data.events.slice(0, 4).map((e, i) => (
            <Row key={i} className="gap-2">
              <View className="h-2 w-2 rounded-full" style={{ backgroundColor: e.severity === 'critical' ? C.red : C.amber }} />
              <Text numberOfLines={1} className="flex-1 text-sm text-tg-text">
                {e.title}
              </Text>
              <Muted className="text-xs">{ago(e.firedAt)}</Muted>
            </Row>
          ))}
        </Card>
      ) : null}

      <Attribution score />
    </Screen>
  )
}
