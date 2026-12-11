import Ionicons from '@expo/vector-icons/Ionicons'
import { useQuery } from '@tanstack/react-query'
import * as Clipboard from 'expo-clipboard'
import { router, Stack, useLocalSearchParams } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { Pressable, Text, View } from 'react-native'

import { Attribution, BAND, FactorRow, PriceChart, ScoreRing, TokenAvatar } from '@/components/risk'
import { Btn, C, Card, changeColor, Divider, ErrorState, GlowCard, H2, Label, Loading, Muted, Row, Screen } from '@/components/ui'
import { api } from '@/lib/api'
import { LINKS } from '@/lib/config'
import { ago, pct, price, short, usd } from '@/lib/format'
import { useActiveWallet } from '@/lib/session'

export default function TokenScreen() {
  const { mint } = useLocalSearchParams<{ mint: string }>()
  const { isSignedIn, wallet } = useActiveWallet()
  const q = useQuery({ queryKey: ['token', mint], queryFn: () => api.token(mint), refetchInterval: 60_000 })
  const portfolio = useQuery({ queryKey: ['portfolio', wallet], queryFn: () => api.portfolio(wallet!), enabled: !!wallet })
  const holding = portfolio.data?.holdings.find((h) => h.mint === mint)
  const t = q.data

  return (
    <Screen padTop={false} refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <Stack.Screen options={{ title: t?.symbol ?? '' }} />
      {q.isLoading ? <Loading label="Checking token…" /> : null}
      {q.error ? <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} /> : null}
      {t ? (
        <>
          <View className="items-center gap-1">
            <TokenAvatar uri={t.imageUrl} symbol={t.symbol} size={72} />
            <Row className="mt-2 gap-2">
              <Text className="text-2xl font-bold text-tg-text">{t.name}</Text>
              {t.gtVerified ? <Ionicons name="checkmark-circle" size={20} color={C.blue} /> : null}
            </Row>
            <Pressable onPress={() => void Clipboard.setStringAsync(t.mint)} className="flex-row items-center gap-1.5 rounded-full bg-tg-card px-3 py-1.5">
              <Text className="text-sm text-tg-muted">{short(t.mint, 6)}</Text>
              <Ionicons name="copy-outline" size={13} color={C.muted} />
            </Pressable>
            <Text className="mt-3 text-[44px] font-bold tracking-tight text-tg-text">{price(t.priceUsd)}</Text>
            <Text className={`text-base font-semibold ${changeColor(t.change24hPct)}`}>{pct(t.change24hPct)} 24h</Text>
          </View>

          <Card className="px-0 py-2">
            <PriceChart candles={t.candles} />
            <Muted className="px-4 text-xs">7 days · hourly · top pool</Muted>
          </Card>

          {holding ? (
            <Card className="gap-1">
              <Label>Your position</Label>
              <Row className="justify-between">
                <Text className="text-lg font-bold text-tg-text">{usd(holding.valueUsd)}</Text>
                <Text className={changeColor(holding.unrealizedPnlUsd)}>PnL {usd(holding.unrealizedPnlUsd, { sign: true })}</Text>
              </Row>
              {holding.avgBuyPriceUsd ? <Muted>Avg buy {price(holding.avgBuyPriceUsd)}</Muted> : null}
            </Card>
          ) : null}

          <Row className="gap-3">
            {isSignedIn ? (
              <Btn
                className="flex-1"
                variant="ghost"
                icon="shield-outline"
                onPress={() => router.push({ pathname: '/guard/new', params: { mint: t.mint } })}
              >
                Guard
              </Btn>
            ) : null}
            {isSignedIn && holding ? (
              <Btn className="flex-1" variant="danger" icon="flash" onPress={() => router.push({ pathname: '/exit/[mint]', params: { mint: t.mint } })}>
                Exit to USDC
              </Btn>
            ) : null}
          </Row>

          {t.score ? (
            <GlowCard color={BAND[t.score.band].color}>
              <View className="gap-2">
              <Row className="gap-4">
                <ScoreRing score={t.score} />
                <View className="flex-1 gap-1">
                  <H2>TailGuard Score</H2>
                  <Muted>
                    0 = safe, 100 = dangerous. Every point below comes from a real data field — tap a source to verify.
                  </Muted>
                  {t.score.partial ? <Text className="text-xs text-tg-amber">Partial: some data not indexed yet</Text> : null}
                </View>
              </Row>
              <Divider />
              {[...t.score.factors]
                .sort((a, b) => Number(b.triggered) - Number(a.triggered) || b.points - a.points)
                .map((f) => (
                  <FactorRow key={f.id} f={f} />
                ))}
              </View>
            </GlowCard>
          ) : null}

          <View className="flex-row flex-wrap gap-3">
            <Tile k="Liquidity" v={usd(t.liquidityUsd, { compact: true })} />
            <Tile k="Holders" v={t.holdersCount?.toLocaleString('en-US') ?? '—'} />
            <Tile k="Top-10 holders" v={t.top10Pct != null ? `${t.top10Pct.toFixed(1)}%` : '—'} />
            <Tile k="GT Score" v={t.gtScore != null ? t.gtScore.toFixed(0) : '—'} />
            <Tile k="Mint authority" v={t.mintAuthority === 'no' ? 'Revoked' : t.mintAuthority ? 'LIVE' : '—'} tone={t.mintAuthority === 'no' ? 'ok' : t.mintAuthority ? 'bad' : undefined} />
            <Tile k="Freeze authority" v={t.freezeAuthority === 'no' ? 'Revoked' : t.freezeAuthority ? 'LIVE' : '—'} tone={t.freezeAuthority === 'no' ? 'ok' : t.freezeAuthority ? 'bad' : undefined} />
          </View>

          {t.pools.length > 0 ? (
            <Card className="gap-1">
              <Label>Top pools</Label>
              {t.pools.map((p, i) => (
                <View key={p.address}>
                  {i > 0 ? <Divider /> : null}
                  <Row className="justify-between py-2">
                    <View className="flex-1">
                      <Text className="font-semibold text-tg-text">{p.name}</Text>
                      <Muted className="text-xs">
                        {p.dex}
                        {p.createdAt ? ` · ${ago(p.createdAt)}` : ''}
                        {p.txH1 ? ` · 1h ${p.txH1.buys}B/${p.txH1.sells}S` : ''}
                      </Muted>
                    </View>
                    <View className="items-end">
                      <Text className="text-tg-text">{usd(p.reserveUsd, { compact: true })}</Text>
                      <Text className={`text-xs ${changeColor(p.priceChange.h1)}`}>{pct(p.priceChange.h1)} 1h</Text>
                    </View>
                  </Row>
                </View>
              ))}
            </Card>
          ) : null}

          {t.whaleTrades.length > 0 ? (
            <Card className="gap-1">
              <Label>Whale trades · 24h · ≥$5k</Label>
              {t.whaleTrades.slice(0, 8).map((w) => (
                <Pressable key={w.tx} onPress={() => void WebBrowser.openBrowserAsync(LINKS.solscanTx(w.tx))}>
                  <Row className="justify-between py-1.5">
                    <Row className="gap-2">
                      <Ionicons name={w.kind === 'sell' ? 'arrow-down-circle' : 'arrow-up-circle'} size={18} color={w.kind === 'sell' ? C.red : C.lime} />
                      <Text className="text-tg-text">{short(w.from)}</Text>
                    </Row>
                    <Row className="gap-3">
                      <Text className={w.kind === 'sell' ? 'text-tg-red' : 'text-tg-lime'}>{usd(w.volumeUsd, { compact: true })}</Text>
                      <Muted className="text-xs">{ago(w.at)}</Muted>
                    </Row>
                  </Row>
                </Pressable>
              ))}
            </Card>
          ) : null}

          {t.topHolders.length > 0 ? (
            <Card className="gap-1">
              <Label>Top holders</Label>
              {t.topHolders.map((h) => (
                <Row key={h.address} className="justify-between py-1">
                  <Text className="text-tg-text">
                    #{h.rank} {h.label ?? short(h.address)}
                  </Text>
                  <Text className="text-tg-muted">{h.percentage.toFixed(2)}%</Text>
                </Row>
              ))}
            </Card>
          ) : null}

          <Attribution sources={t.sources} score />
        </>
      ) : null}
    </Screen>
  )
}

function Tile({ k, v, tone }: { k: string; v: string; tone?: 'ok' | 'bad' }) {
  return (
    <View style={{ width: '47%', flexGrow: 1 }} className="gap-1 rounded-3xl bg-tg-card p-4">
      <Muted className="text-xs uppercase tracking-wider">{k}</Muted>
      <Text className={tone === 'ok' ? 'text-lg font-bold text-tg-lime' : tone === 'bad' ? 'text-lg font-bold text-tg-red' : 'text-lg font-bold text-tg-text'}>{v}</Text>
    </View>
  )
}
