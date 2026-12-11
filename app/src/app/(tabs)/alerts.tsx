import Ionicons from '@expo/vector-icons/Ionicons'
import { useQuery } from '@tanstack/react-query'
import { router } from 'expo-router'
import { Pressable, Text, View } from 'react-native'

import { GUARD_ICON } from '@/components/guard-text'
import { Btn, C, Empty, ErrorState, GlowCard, H1, Loading, Muted, Row, Screen } from '@/components/ui'
import { api } from '@/lib/api'
import { ago } from '@/lib/format'
import { useActiveWallet } from '@/lib/session'

const SEV = { critical: C.red, warning: C.amber, info: C.blue }

export default function Alerts() {
  const { isSignedIn } = useActiveWallet()
  const q = useQuery({ queryKey: ['events'], queryFn: api.events, enabled: isSignedIn, refetchInterval: 30_000 })

  if (!isSignedIn) {
    return (
      <Screen>
        <H1>Alerts</H1>
        <Empty icon="notifications-outline" title="Sign in to get alerts" action={<Btn onPress={() => router.push('/onboarding')}>Connect wallet</Btn>} />
      </Screen>
    )
  }

  return (
    <Screen refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <Row className="justify-between">
        <H1>Alerts</H1>
        {q.data ? (
          <Text className="rounded-full bg-tg-card px-4 py-2 text-sm font-semibold text-tg-text">{q.data.events.length} total</Text>
        ) : null}
      </Row>
      {q.isLoading ? <Loading /> : null}
      {q.error ? <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} /> : null}
      {q.data && q.data.events.length === 0 ? (
        <Empty icon="moon-outline" title="All quiet" body="When a guard fires you'll get a push and it will show up here." />
      ) : null}
      {q.data?.events.map((e) => (
        <Pressable key={e.id} onPress={() => router.push({ pathname: '/exit/[mint]', params: { mint: e.mint, reason: e.type } })}>
          <GlowCard color={SEV[e.severity]}>
            <Row className="items-start gap-3">
              <View className="h-12 w-12 items-center justify-center rounded-full" style={{ backgroundColor: `${SEV[e.severity]}26` }}>
                <Ionicons name={GUARD_ICON[e.type]} size={22} color={SEV[e.severity]} />
              </View>
              <View className="flex-1 gap-1">
                <Row className="gap-2">
                  <Text numberOfLines={1} className="flex-1 text-base font-bold text-tg-text">
                    {e.title}
                  </Text>
                  <Muted className="text-xs">{ago(e.firedAt)}</Muted>
                </Row>
                <Muted>{e.body}</Muted>
              </View>
            </Row>
            <View className="mt-3 flex-row justify-end">
              <View className="flex-row items-center gap-1 rounded-full bg-white px-4 py-2">
                <Ionicons name="flash" size={14} color="#000" />
                <Text className="text-sm font-semibold text-black">Exit to USDC</Text>
              </View>
            </View>
          </GlowCard>
        </Pressable>
      ))}
    </Screen>
  )
}
