import Ionicons from '@expo/vector-icons/Ionicons'
import type { QuoteResponse } from '@shared/api'
import { Text, View } from 'react-native'

import { price } from '@/lib/format'
import { C, GlowCard, Muted, Row } from './ui'

export const VERDICT = {
  ok: { color: C.lime, icon: 'checkmark-circle' as const, text: 'Quote matches CoinGecko price' },
  warn: { color: C.amber, icon: 'warning' as const, text: 'Quote is off the market price — check before signing' },
  block: { color: C.red, icon: 'close-circle' as const, text: 'Quote is far from the market price — blocked to protect you' },
}

export function QuoteCard({ q, symbol }: { q: QuoteResponse; symbol: string }) {
  const v = VERDICT[q.verdict]
  return (
    <GlowCard color={v.color}>
      <Muted>You receive (est.)</Muted>
      <Text className="mb-3 mt-1 text-[44px] font-bold tracking-tight text-tg-text">
        {q.outUiAmount.toLocaleString('en-US', { maximumFractionDigits: 2 })} <Text className="text-xl text-tg-muted">USDC</Text>
      </Text>
      <View className="gap-2.5 rounded-3xl bg-black/30 p-4">
        <Line k="Route" v={q.routeLabel} />
        <Line k="Price impact" v={`${q.priceImpactPct.toFixed(2)}%`} warn={q.priceImpactPct > 3} />
        <Line k={`${symbol} via Jupiter`} v={price(q.jupiterPriceUsd)} />
        <Line k={`${symbol} via CoinGecko`} v={price(q.coingeckoPriceUsd)} />
        <Line k="Deviation" v={q.deviationPct != null ? `${q.deviationPct.toFixed(2)}%` : 'n/a'} warn={q.verdict !== 'ok'} />
      </View>
      <View className="mt-4 flex-row items-center gap-2 rounded-full px-4 py-3" style={{ backgroundColor: `${v.color}1F` }}>
        <Ionicons name={v.icon} size={20} color={v.color} />
        <Text style={{ color: v.color }} className="flex-1 text-sm font-semibold">
          {v.text}
        </Text>
      </View>
    </GlowCard>
  )
}

function Line({ k, v, warn }: { k: string; v: string; warn?: boolean }) {
  return (
    <Row className="justify-between">
      <Muted>{k}</Muted>
      <Text className={warn ? 'font-semibold text-tg-amber' : 'font-semibold text-tg-text'}>{v}</Text>
    </Row>
  )
}
