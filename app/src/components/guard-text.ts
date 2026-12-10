import type { GuardParams } from '@shared/api'

import { usd } from '@/lib/format'

export function guardTitle(p: GuardParams): string {
  switch (p.type) {
    case 'price_move':
      return `Price ${p.direction === 'up' ? '+' : p.direction === 'down' ? '−' : '±'}${p.pct}%`
    case 'liquidity_drain':
      return `Liquidity −${p.pct}%`
    case 'whale_sell':
      return `Whale sell ≥ ${usd(p.usd, { compact: true })}`
    case 'risk_jump':
      return `Risk score ≥ ${p.minScore}`
  }
}

export function guardHint(p: GuardParams): string {
  switch (p.type) {
    case 'price_move':
      return 'vs price when the guard was set (resets after firing or every 24h)'
    case 'liquidity_drain':
      return 'top pool reserve drop — the classic rug signal'
    case 'whale_sell':
      return 'any single sell in the top pool above this size'
    case 'risk_jump':
      return 'e.g. mint authority re-enabled, liquidity pulled, holders concentrate'
  }
}

export const GUARD_ICON = {
  price_move: 'trending-down',
  liquidity_drain: 'water',
  whale_sell: 'fish',
  risk_jump: 'skull',
} as const
