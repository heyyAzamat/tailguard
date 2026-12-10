import type { WidgetResponse } from '@shared/api'
import type { WidgetTaskHandlerProps } from 'react-native-android-widget'

import { API_URL } from '@/lib/config'
import { store } from '@/lib/storage'
import { PortfolioWidget } from './PortfolioWidget'

export const WIDGET_NAME = 'Portfolio'

export async function loadWidgetData(): Promise<{ data?: WidgetResponse; state?: 'empty' | 'error' }> {
  const wallet = store.getWidgetWallet()
  if (!wallet) return { state: 'empty' }
  try {
    const res = await fetch(`${API_URL}/widget/${encodeURIComponent(wallet)}`)
    if (!res.ok) return { state: 'error' }
    return { data: (await res.json()) as WidgetResponse }
  } catch {
    return { state: 'error' }
  }
}

export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  if (props.widgetInfo.widgetName !== WIDGET_NAME) return
  switch (props.widgetAction) {
    case 'WIDGET_ADDED':
    case 'WIDGET_UPDATE':
    case 'WIDGET_RESIZED':
      props.renderWidget(<PortfolioWidget {...await loadWidgetData()} />)
      break
    default:
      break
  }
}
