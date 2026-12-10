'use no memo'
// Home-screen / lock-screen widget. Rendered headlessly by react-native-android-widget (no hooks, no uniwind).
import type { WidgetResponse } from '@shared/api'
import { FlexWidget, TextWidget } from 'react-native-android-widget'

const COL = { bg: '#07090C', card: '#10141A', text: '#F2F5F7', muted: '#8A94A3', lime: '#C6FF3D', red: '#FF3B5C', amber: '#FFB020' } as const
type Hex = `#${string}`

function money(n: number) {
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`
  if (n >= 1e4) return `$${(n / 1e3).toFixed(1)}k`
  return `$${n.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`
}
function pctStr(n: number | null) {
  if (n == null) return '—'
  return `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}%`
}

export function PortfolioWidget({ data, state }: { data?: WidgetResponse; state?: 'empty' | 'error' }) {
  if (!data) {
    return (
      <FlexWidget
        clickAction="OPEN_APP"
        style={{ height: 'match_parent', width: 'match_parent', backgroundColor: COL.bg, borderRadius: 24, padding: 16, justifyContent: 'center' }}
      >
        <TextWidget text="🛡 TailGuard" style={{ fontSize: 16, color: COL.lime, fontWeight: 'bold' }} />
        <TextWidget
          text={state === 'error' ? 'Offline — tap to open' : 'Open the app and connect a wallet'}
          style={{ fontSize: 12, color: COL.muted, marginTop: 4 }}
        />
      </FlexWidget>
    )
  }
  const up = data.change24hPct >= 0
  return (
    <FlexWidget
      clickAction="OPEN_APP"
      style={{ height: 'match_parent', width: 'match_parent', backgroundColor: COL.bg, borderRadius: 24, padding: 14, flexDirection: 'column', justifyContent: 'space-between' }}
    >
      <FlexWidget style={{ flexDirection: 'row', justifyContent: 'space-between', width: 'match_parent', alignItems: 'center' }}>
        <TextWidget text="🛡 TailGuard" style={{ fontSize: 12, color: COL.lime, fontWeight: 'bold' }} />
        {data.redCount > 0 ? (
          <FlexWidget
            clickAction="OPEN_URI"
            clickActionData={{ uri: 'tailguard://panic' }}
            style={{ backgroundColor: COL.red, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 }}
          >
            <TextWidget text={`☠ ${data.redCount} · PANIC`} style={{ fontSize: 11, color: '#FFFFFF', fontWeight: 'bold' }} />
          </FlexWidget>
        ) : (
          <TextWidget text="all clear" style={{ fontSize: 11, color: COL.muted }} />
        )}
      </FlexWidget>

      <FlexWidget style={{ flexDirection: 'column' }}>
        <TextWidget text={money(data.totalValueUsd)} style={{ fontSize: 26, color: COL.text, fontWeight: 'bold' }} />
        <TextWidget text={`${pctStr(data.change24hPct)} 24h`} style={{ fontSize: 13, color: (up ? COL.lime : COL.red) as Hex }} />
      </FlexWidget>

      <FlexWidget style={{ flexDirection: 'row', width: 'match_parent', justifyContent: 'space-between' }}>
        {data.top.slice(0, 3).map((t) => (
          <TextWidget
            key={t.symbol}
            text={`${t.symbol} ${pctStr(t.change24hPct)}`}
            style={{ fontSize: 11, color: (t.band === 'red' ? COL.red : t.band === 'yellow' ? COL.amber : COL.muted) as Hex }}
          />
        ))}
      </FlexWidget>
      <TextWidget text="Data: CoinGecko · GeckoTerminal" style={{ fontSize: 9, color: COL.muted }} />
    </FlexWidget>
  )
}
