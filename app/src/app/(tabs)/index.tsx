import Ionicons from '@expo/vector-icons/Ionicons'
import { useStore } from '@nanostores/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useEffect } from 'react'
import { Pressable, Text, View } from 'react-native'

import { Attribution, TokenRow } from '@/components/risk'
import { Btn, C, Card, changeColor, Divider, Empty, ErrorState, GlowCard, IconBtn, Label, Loading, Muted, RingAvatar, Row, Screen, StatRow } from '@/components/ui'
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
  const bands = { green: 0, yellow: 0, red: 0 }
  for (const h of p?.holdings ?? []) if (h.score) bands[h.score.band]++
  const noGuards = isSignedIn && !isWatch && guards.data && guards.data.guards.length === 0

  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <Row className="justify-between">
        <Row className="gap-2">
          <IconBtn icon="settings-sharp" onPress={() => router.push('/settings')} />
          <IconBtn icon="notifications" dot={(feed.data?.caught24h ?? 0) > 0} onPress={() => router.push('/alerts')} />
        </Row>
        <Row className="gap-2">
          {me.data?.tier && me.data.tier !== 'free' ? (
            <View className="h-11 flex-row items-center gap-1.5 rounded-full bg-tg-card px-4">
              <Ionicons name="sparkles" size={14} color={C.lime} />
              <Text className="text-sm font-semibold text-tg-text">{me.data.tier === 'genesis' ? 'Seeker Genesis' : 'Pro'}</Text>
            </View>
          ) : null}
          {isWatch ? (
            <Pressable onPress={() => setWatch(null)} className="h-11 flex-row items-center gap-2 rounded-full bg-tg-card pl-4 pr-2">
              <Text className="text-sm font-semibold text-tg-text">Watching</Text>
              <View className="h-7 w-7 items-center justify-center rounded-full bg-tg-card2">
                <Ionicons name="close" size={16} color={C.text} />
              </View>
            </Pressable>
          ) : null}
        </Row>
      </Row>

      <View className="items-center">
        <RingAvatar label={(p?.skrName ?? wallet).slice(0, 2).toUpperCase()} />
        <Text className="mt-3 text-2xl font-bold text-tg-text">{p?.skrName ?? short(wallet, 4)}</Text>
        <Muted className="text-[15px]">{isWatch ? 'read-only wallet' : 'your wallet'}</Muted>
      </View>

      {q.isLoading ? <Loading label="Reading wallet via CoinGecko…" /> : null}
      {q.error ? <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} /> : null}

      {p ? (
        <>
          <View className="items-center gap-1">
            <Text className="text-[44px] font-bold tracking-tight text-tg-text">{usd(p.totalValueUsd)}</Text>
            <Text className={`text-base font-semibold ${changeColor(p.change24hUsd)}`}>
              {usd(p.change24hUsd, { sign: true })} ({pct(p.change24hPct)}) 24h
            </Text>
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

          {p.holdings.length > 0 ? (
            <View className="py-2">
              <StatRow
                items={[
                  { icon: 'shield-checkmark', color: C.lime, value: String(bands.green), label: 'Low risk' },
                  { icon: 'warning', color: C.amber, value: String(bands.yellow), label: 'Caution' },
                  { icon: 'skull', color: C.red, value: String(bands.red), label: 'High risk' },
                ]}
              />
            </View>
          ) : null}

          <Row className="items-stretch gap-3">
            <Pressable className="w-[40%]" onPress={() => router.push('/guards')}>
              <Card className="flex-1 items-center justify-center gap-1 py-5">
                <Ionicons name="shield-half" size={30} color={C.lime} />
                <Text className="mt-1 text-lg font-bold text-tg-text">Guards</Text>
                <Text className="text-sm font-semibold text-tg-lime">
                  {isSignedIn && guards.data ? `${guards.data.guards.length} active` : 'set up'}
                </Text>
              </Card>
            </Pressable>
            <View className="flex-1">
              <GlowCard className="flex-1">
                <Text className="text-lg font-bold text-tg-text">Caught today</Text>
                <Muted className="mt-1">Rug signals TailGuard flagged in the last 24h</Muted>
                <Text className="mt-2 text-3xl font-bold text-tg-lime">{feed.data?.caught24h ?? '—'}</Text>
              </GlowCard>
            </View>
          </Row>

          {red.length > 0 ? (
            <GlowCard color={C.red}>
              <Row className="gap-3">
                <View className="h-12 w-12 items-center justify-center rounded-full bg-tg-red/20">
                  <Ionicons name="skull" size={24} color={C.red} />
                </View>
                <View className="flex-1">
                  <Text className="text-lg font-bold text-tg-text">
                    {red.length} high-risk {red.length === 1 ? 'token' : 'tokens'} · {usd(red.reduce((s, h) => s + (h.valueUsd ?? 0), 0), { compact: true })}
                  </Text>
                  <Muted numberOfLines={1}>{red.map((h) => h.symbol).join(', ')}</Muted>
                </View>
              </Row>
              {isSignedIn && !isWatch ? (
                <Btn className="mt-4" variant="danger" icon="flash" onPress={() => router.push('/panic')}>
                  Panic Exit → USDC
                </Btn>
              ) : null}
            </GlowCard>
          ) : null}

          {noGuards && p.holdings.length > 0 ? (
            <GlowCard strong>
              <Text className="text-xl font-bold text-black">Guard my whole bag</Text>
              <Text className="mt-1 text-[15px] text-black/70">Liquidity-drain and −25% alerts on every token worth $5+.</Text>
              <Btn className="mt-4" variant="dark" loading={quick.isPending} onPress={() => quick.mutate()}>
                Turn on guards
              </Btn>
              {quick.data ? <Text className="mt-2 text-center text-black/70">{quick.data.created} guards created</Text> : null}
              {quick.error ? <Text className="mt-2 text-center text-sm text-black">{(quick.error as Error).message}</Text> : null}
            </GlowCard>
          ) : null}

          <Text className="mt-2 text-xl font-bold text-tg-text">Tokens</Text>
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
