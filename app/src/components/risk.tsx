import Ionicons from '@expo/vector-icons/Ionicons'
import type { Candle, RiskBand, ScoreFactor, Source, TailScore, TokenSummary } from '@shared/api'
import * as WebBrowser from 'expo-web-browser'
import { Image, Pressable, Text, View } from 'react-native'
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg'

import { LINKS } from '@/lib/config'
import { pct, price } from '@/lib/format'
import { C, changeColor, cx, Muted } from './ui'

export const BAND = {
  green: { color: C.lime, label: 'Low risk', icon: 'shield-checkmark' as const },
  yellow: { color: C.amber, label: 'Caution', icon: 'warning' as const },
  red: { color: C.red, label: 'High risk', icon: 'skull' as const },
}

export function RiskBadge({ score, size = 'sm' }: { score: TailScore | null; size?: 'sm' | 'md' }) {
  if (!score) {
    return (
      <View className="rounded-full bg-tg-card2 px-2 py-0.5">
        <Text className="text-xs text-tg-muted">n/a</Text>
      </View>
    )
  }
  const b = BAND[score.band]
  return (
    <View
      className={cx('flex-row items-center gap-1 rounded-full', size === 'sm' ? 'px-2 py-0.5' : 'px-3 py-1')}
      style={{ backgroundColor: `${b.color}22` }}
    >
      <Ionicons name={b.icon} size={size === 'sm' ? 11 : 14} color={b.color} />
      <Text style={{ color: b.color }} className={cx('font-bold', size === 'sm' ? 'text-xs' : 'text-sm')}>
        {score.score}
      </Text>
    </View>
  )
}

/** Big circular gauge for the token screen. */
export function ScoreRing({ score, size = 132 }: { score: TailScore; size?: number }) {
  const stroke = 12
  const r = (size - stroke) / 2
  const circ = 2 * Math.PI * r
  const b = BAND[score.band]
  const dash = (Math.min(100, Math.max(0, score.score)) / 100) * circ
  return (
    <View style={{ width: size, height: size }} className="items-center justify-center">
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={C.line} strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={b.color}
          strokeWidth={stroke}
          fill="none"
          strokeDasharray={`${dash} ${circ}`}
          strokeLinecap="round"
          rotation={-90}
          origin={`${size / 2}, ${size / 2}`}
        />
      </Svg>
      <Text style={{ color: b.color }} className="text-4xl font-black">
        {score.score}
      </Text>
      <Text className="text-xs font-semibold text-tg-muted">{b.label}</Text>
    </View>
  )
}

export function FactorRow({ f }: { f: ScoreFactor }) {
  const color = !f.triggered ? C.lime : f.points >= 20 ? C.red : C.amber
  return (
    <View className="flex-row items-center gap-3 py-2.5">
      <Ionicons name={f.triggered ? 'alert-circle' : 'checkmark-circle'} size={20} color={color} />
      <View className="flex-1">
        <Text className="text-sm text-tg-text">{f.label}</Text>
        <Text className="text-xs text-tg-muted">
          {f.value} · source: {SOURCE_LABEL[f.source]}
        </Text>
      </View>
      <Text style={{ color: f.triggered ? color : C.muted }} className="w-10 text-right text-sm font-bold">
        {f.triggered ? `+${f.points}` : '0'}
      </Text>
    </View>
  )
}

const SOURCE_LABEL: Record<Source, string> = {
  coingecko: 'CoinGecko',
  geckoterminal: 'GeckoTerminal',
  jupiter: 'Jupiter',
  solana: 'Solana RPC',
}

/**
 * Attribution required by CoinGecko's guide wherever their data is shown.
 * Our own TailGuard Score is labelled as ours, never as a CoinGecko field.
 */
export function Attribution({ sources = ['coingecko', 'geckoterminal'], score }: { sources?: Source[]; score?: boolean }) {
  const cg = sources.includes('coingecko')
  const gt = sources.includes('geckoterminal')
  return (
    <View className="items-center gap-1 py-2">
      <View className="flex-row flex-wrap items-center justify-center gap-x-1">
        {cg ? (
          <Pressable onPress={() => void WebBrowser.openBrowserAsync(LINKS.coingeckoApi)} className="flex-row items-center gap-1">
            <Image source={require('@/assets/images/coingecko.png')} style={{ width: 14, height: 14 }} />
            <Text className="text-xs text-tg-muted">Data provided by CoinGecko</Text>
          </Pressable>
        ) : null}
        {cg && gt ? <Text className="text-xs text-tg-muted">·</Text> : null}
        {gt ? (
          <Pressable onPress={() => void WebBrowser.openBrowserAsync(LINKS.geckoterminal)}>
            <Text className="text-xs text-tg-muted">On-chain data by GeckoTerminal</Text>
          </Pressable>
        ) : null}
      </View>
      {score ? <Text className="text-[10px] text-tg-muted">TailGuard Score is our own metric computed from this data.</Text> : null}
    </View>
  )
}

export function TokenAvatar({ uri, symbol, size = 40 }: { uri: string | null; symbol: string; size?: number }) {
  if (uri) return <Image source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: C.card2 }} />
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2 }} className="items-center justify-center bg-tg-card2">
      <Text className="font-bold text-tg-muted">{symbol.slice(0, 2).toUpperCase()}</Text>
    </View>
  )
}

export function TokenRow({
  t,
  right,
  sub,
  onPress,
}: {
  t: TokenSummary
  right?: { top: string; bottom?: string; bottomClass?: string }
  sub?: string
  onPress?: () => void
}) {
  return (
    <Pressable onPress={onPress} className="flex-row items-center gap-3 py-3 active:opacity-70">
      <TokenAvatar uri={t.imageUrl} symbol={t.symbol} />
      <View className="flex-1 gap-0.5">
        <View className="flex-row items-center gap-2">
          <Text numberOfLines={1} className="max-w-[60%] text-base font-semibold text-tg-text">
            {t.symbol}
          </Text>
          <RiskBadge score={t.score} />
        </View>
        <Muted numberOfLines={1}>{sub ?? price(t.priceUsd)}</Muted>
      </View>
      <View className="items-end gap-0.5">
        <Text className="text-base font-semibold text-tg-text">{right?.top ?? price(t.priceUsd)}</Text>
        <Text className={cx('text-sm', right?.bottomClass ?? changeColor(t.change24hPct))}>
          {right?.bottom ?? pct(t.change24hPct)}
        </Text>
      </View>
    </Pressable>
  )
}

/** Area chart from OHLCV closes. */
export function PriceChart({ candles, height = 160, width = 340 }: { candles: Candle[]; height?: number; width?: number }) {
  if (candles.length < 2) return <View style={{ height }} className="items-center justify-center"><Muted>No chart data</Muted></View>
  const closes = candles.map((c) => c[4])
  const min = Math.min(...closes)
  const max = Math.max(...closes)
  const span = max - min || 1
  const up = closes[closes.length - 1] >= closes[0]
  const color = up ? C.lime : C.red
  const pts = closes.map((v, i) => [(i / (closes.length - 1)) * width, height - 8 - ((v - min) / span) * (height - 16)] as const)
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const area = `${line} L${width},${height} L0,${height} Z`
  return (
    <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
      <Defs>
        <LinearGradient id="g" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={color} stopOpacity={0.35} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      <Path d={area} fill="url(#g)" />
      <Path d={line} stroke={color} strokeWidth={2} fill="none" />
    </Svg>
  )
}

export function bandOf(score: number): RiskBand {
  return score >= 60 ? 'red' : score >= 30 ? 'yellow' : 'green'
}
