import type { GuardParams, GuardType } from '@shared/api'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Pressable, Switch, Text, View } from 'react-native'

import { GUARD_ICON, guardHint, guardTitle } from '@/components/guard-text'
import { RiskBadge, TokenAvatar } from '@/components/risk'
import { Btn, C, Card, Chip, Label, Loading, Muted, Row, Screen } from '@/components/ui'
import { api, ApiRequestError } from '@/lib/api'
import { price, usd } from '@/lib/format'
import Ionicons from '@expo/vector-icons/Ionicons'

const PRESETS: Record<GuardType, number[]> = {
  liquidity_drain: [20, 30, 50],
  price_move: [10, 25, 50],
  whale_sell: [5000, 25000, 100000],
  risk_jump: [50, 60, 75],
}

function build(type: GuardType, v: number, direction: 'up' | 'down' | 'both'): GuardParams {
  switch (type) {
    case 'price_move':
      return { type, pct: v, direction }
    case 'liquidity_drain':
      return { type, pct: v }
    case 'whale_sell':
      return { type, usd: v }
    case 'risk_jump':
      return { type, minScore: v }
  }
}

export default function NewGuard() {
  const { mint } = useLocalSearchParams<{ mint: string }>()
  const qc = useQueryClient()
  const token = useQuery({ queryKey: ['token', mint], queryFn: () => api.token(mint) })
  const [type, setType] = useState<GuardType>('liquidity_drain')
  const [value, setValue] = useState(30)
  const [direction, setDirection] = useState<'up' | 'down' | 'both'>('down')
  const [alarm, setAlarm] = useState(true)
  const params = build(type, value, direction)

  const create = useMutation({
    mutationFn: () => api.createGuard({ mint, params, alarm }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['guards'] })
      router.back()
    },
  })
  const limitHit = create.error instanceof ApiRequestError && create.error.code === 'limit_reached'

  if (token.isLoading) return <Loading />
  const t = token.data

  return (
    <Screen padTop={false}>
      {t ? (
        <Row className="gap-3">
          <TokenAvatar uri={t.imageUrl} symbol={t.symbol} />
          <View className="flex-1">
            <Text className="text-lg font-bold text-tg-text">{t.symbol}</Text>
            <Muted>
              {price(t.priceUsd)} · liq {usd(t.liquidityUsd, { compact: true })}
            </Muted>
          </View>
          <RiskBadge score={t.score} size="md" />
        </Row>
      ) : null}

      <Label>Watch for</Label>
      <View className="gap-2">
        {(Object.keys(PRESETS) as GuardType[]).map((k) => (
          <Pressable
            key={k}
            onPress={() => {
              setType(k)
              setValue(PRESETS[k][1])
            }}
          >
          <Card className={type === k ? 'border-tg-lime' : ''}>
            <Row className="gap-3">
              <Ionicons name={GUARD_ICON[k]} size={22} color={type === k ? C.lime : C.muted} />
              <View className="flex-1">
                <Text className="font-semibold text-tg-text">{guardTitle(build(k, PRESETS[k][1], 'down'))}</Text>
                <Muted className="text-xs">{guardHint(build(k, 1, 'down'))}</Muted>
              </View>
            </Row>
          </Card>
          </Pressable>
        ))}
      </View>

      <Label>Threshold</Label>
      <Row className="flex-wrap gap-2">
        {PRESETS[type].map((v) => (
          <Chip key={v} active={value === v} onPress={() => setValue(v)}>
            {type === 'whale_sell' ? usd(v, { compact: true }) : type === 'risk_jump' ? `≥ ${v}` : `${v}%`}
          </Chip>
        ))}
      </Row>
      {type === 'price_move' ? (
        <Row className="gap-2">
          {(['down', 'both', 'up'] as const).map((d) => (
            <Chip key={d} active={direction === d} onPress={() => setDirection(d)}>
              {d === 'down' ? 'Drops' : d === 'up' ? 'Pumps' : 'Either'}
            </Chip>
          ))}
        </Row>
      ) : null}

      <Card className="flex-row items-center gap-3">
        <Ionicons name="alarm" size={22} color={alarm ? C.red : C.muted} />
        <View className="flex-1">
          <Text className="font-semibold text-tg-text">Rug alarm for critical hits</Text>
          <Muted className="text-xs">Loud alert that breaks through Do Not Disturb</Muted>
        </View>
        <Switch value={alarm} onValueChange={setAlarm} trackColor={{ true: C.red, false: C.line }} thumbColor="#fff" />
      </Card>

      <Btn icon="shield-checkmark" loading={create.isPending} onPress={() => create.mutate()}>
        {`Set guard: ${guardTitle(params)}`}
      </Btn>
      {create.error ? (
        <View className="items-center gap-2">
          <Text className="text-center text-sm text-tg-red">{(create.error as Error).message}</Text>
          {limitHit ? (
            <Btn size="md" variant="ghost" onPress={() => router.push('/pro')}>
              Get more guards
            </Btn>
          ) : null}
        </View>
      ) : null}
    </Screen>
  )
}
