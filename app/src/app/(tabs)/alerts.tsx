import Ionicons from '@expo/vector-icons/Ionicons'
import { useQuery } from '@tanstack/react-query'
import { router } from 'expo-router'
import { Pressable, Text, View } from 'react-native'

import { GUARD_ICON } from '@/components/guard-text'
import { Btn, C, Card, Empty, ErrorState, H1, Loading, Muted, Row, Screen } from '@/components/ui'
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
      <H1>Alerts</H1>
      {q.isLoading ? <Loading /> : null}
      {q.error ? <ErrorState message={(q.error as Error).message} onRetry={() => void q.refetch()} /> : null}
      {q.data && q.data.events.length === 0 ? (
        <Empty icon="moon-outline" title="All quiet" body="When a guard fires you'll get a push and it will show up here." />
      ) : null}
      {q.data?.events.map((e) => (
        <Pressable key={e.id} onPress={() => router.push({ pathname: '/exit/[mint]', params: { mint: e.mint, reason: e.type } })}>
          <Card className="gap-1" style={{ borderLeftWidth: 4, borderLeftColor: SEV[e.severity] }}>
            <Row className="gap-2">
              <Ionicons name={GUARD_ICON[e.type]} size={18} color={SEV[e.severity]} />
              <Text numberOfLines={1} className="flex-1 font-bold text-tg-text">
                {e.title}
              </Text>
              <Muted className="text-xs">{ago(e.firedAt)}</Muted>
            </Row>
            <Muted>{e.body}</Muted>
            <View className="flex-row justify-end">
              <Text className="text-xs font-semibold text-tg-red">Exit →</Text>
            </View>
          </Card>
        </Pressable>
      ))}
    </Screen>
  )
}
