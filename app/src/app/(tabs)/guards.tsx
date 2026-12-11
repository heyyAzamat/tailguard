import Ionicons from '@expo/vector-icons/Ionicons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import { Pressable, Switch, Text, View } from 'react-native'

import { GUARD_ICON, guardHint, guardTitle } from '@/components/guard-text'
import { TokenAvatar } from '@/components/risk'
import { Btn, C, Card, Divider, Empty, ErrorState, GlowCard, H1, Loading, Muted, Row, Screen } from '@/components/ui'
import { api } from '@/lib/api'
import { ago } from '@/lib/format'
import { useActiveWallet, useMe } from '@/lib/session'

export default function Guards() {
  const { isSignedIn } = useActiveWallet()
  const me = useMe()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['guards'], queryFn: api.guards, enabled: isSignedIn })
  const update = useMutation({
    mutationFn: ({ id, ...b }: { id: string; enabled?: boolean; alarm?: boolean }) => api.updateGuard(id, b),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['guards'] }),
  })
  const del = useMutation({
    mutationFn: api.deleteGuard,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['guards'] }),
  })
  const quick = useMutation({ mutationFn: api.quickGuard, onSuccess: () => void qc.invalidateQueries({ queryKey: ['guards'] }) })
  const test = useMutation({ mutationFn: api.testPush })

  if (!isSignedIn) {
    return (
      <Screen>
        <H1>Guards</H1>
        <Empty
          icon="shield-outline"
          title="Sign in to set guards"
          body="Guards watch your tokens 24/7 on our server and push you the moment something breaks."
          action={<Btn onPress={() => router.push('/onboarding')}>Connect wallet</Btn>}
        />
      </Screen>
    )
  }

  const guards = q.data?.guards ?? []
  const limit = q.data?.limit ?? me.data?.guardLimit ?? 3
  const atLimit = guards.length >= limit

  // group by token
  const byMint = new Map<string, typeof guards>()
  for (const g of guards) byMint.set(g.mint, [...(byMint.get(g.mint) ?? []), g])

  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <Row className="justify-between">
        <H1>Guards</H1>
        <Text className="rounded-full bg-tg-card px-4 py-2 text-sm font-semibold text-tg-text">
          {guards.length}/{limit} · every {me.data ? (me.data.checkIntervalSec >= 60 ? `${me.data.checkIntervalSec / 60} min` : `${me.data.checkIntervalSec}s`) : '…'}
        </Text>
      </Row>

      {me.data?.tier === 'free' ? (
        <Pressable onPress={() => router.push('/pro')}>
          <GlowCard strong>
            <Row className="gap-4">
              <View className="h-16 w-16 items-center justify-center rounded-full bg-black/15">
                <Ionicons name="rocket" size={30} color="#000" />
              </View>
              <View className="flex-1">
                <Text className="text-lg font-bold text-black">25 guards, checks every minute</Text>
                <Text className="mt-0.5 text-sm text-black/70">Free for Seeker Genesis holders · or $3 in SKR</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="#000" />
            </Row>
          </GlowCard>
        </Pressable>
      ) : null}

      {q.isLoading ? <Loading /> : null}
      {q.error ? <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} /> : null}

      {q.data && guards.length === 0 ? (
        <Empty
          icon="shield-checkmark-outline"
          title="No guards yet"
          body="One tap guards every token worth $5+ against liquidity drains and −25% dumps."
          action={
            <Btn loading={quick.isPending} onPress={() => quick.mutate()}>
              Guard my whole bag
            </Btn>
          }
        />
      ) : null}

      {[...byMint.entries()].map(([mint, list]) => (
        <Card key={mint} className="gap-2">
          <Pressable onPress={() => router.push({ pathname: '/token/[mint]', params: { mint } })}>
            <Row className="gap-3">
              <TokenAvatar uri={list[0].imageUrl} symbol={list[0].symbol} size={32} />
              <Text className="flex-1 text-base font-bold text-tg-text">{list[0].symbol}</Text>
              <Ionicons name="chevron-forward" size={18} color={C.muted} />
            </Row>
          </Pressable>
          {list.map((g) => (
            <View key={g.id}>
              <Divider />
              <Row className="gap-3 pt-3">
                <Ionicons name={GUARD_ICON[g.params.type]} size={20} color={g.enabled ? C.lime : C.muted} />
                <View className="flex-1">
                  <Text className="font-semibold text-tg-text">{guardTitle(g.params)}</Text>
                  <Muted className="text-xs">{g.lastFiredAt ? `Last fired ${ago(g.lastFiredAt)}` : guardHint(g.params)}</Muted>
                </View>
                <Switch
                  value={g.enabled}
                  onValueChange={(enabled) => update.mutate({ id: g.id, enabled })}
                  trackColor={{ true: C.lime, false: C.line }}
                  thumbColor="#fff"
                />
              </Row>
              <Row className="justify-between pl-8 pt-1">
                <Pressable onPress={() => update.mutate({ id: g.id, alarm: !g.alarm })}>
                  <Text className={g.alarm ? 'text-xs font-semibold text-tg-red' : 'text-xs text-tg-muted'}>
                    {g.alarm ? '🔔 Rug alarm ON' : 'Rug alarm off'}
                  </Text>
                </Pressable>
                <Pressable onPress={() => del.mutate(g.id)} hitSlop={8}>
                  <Text className="text-xs text-tg-muted">Delete</Text>
                </Pressable>
              </Row>
            </View>
          ))}
        </Card>
      ))}

      {/* always available: a judge with an empty wallet has no guards yet but should still see an alert arrive */}
      {isSignedIn ? (
        <Row className="gap-2">
          <Btn className="flex-1" size="md" variant="ghost" icon="add" disabled={atLimit} onPress={() => router.push('/scan')}>
            Add token
          </Btn>
          <Btn className="flex-1" size="md" variant="ghost" icon="notifications" loading={test.isPending} onPress={() => test.mutate()}>
            Test alert
          </Btn>
        </Row>
      ) : null}
      {test.isSuccess ? <Muted className="text-center">Test alert sent — check your notifications.</Muted> : null}
      {test.error ? <Text className="text-center text-sm text-tg-red">{(test.error as Error).message}</Text> : null}
    </Screen>
  )
}
