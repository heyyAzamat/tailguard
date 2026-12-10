import { Platform } from 'react-native'
import { requestWidgetUpdate } from 'react-native-android-widget'

import { PortfolioWidget } from './PortfolioWidget'
import { loadWidgetData, WIDGET_NAME } from './task-handler'

/** Push fresh data into any placed widgets (called on app data refresh and when an alert arrives). */
export async function refreshWidget() {
  if (Platform.OS !== 'android') return
  try {
    const props = await loadWidgetData()
    await requestWidgetUpdate({ widgetName: WIDGET_NAME, renderWidget: () => <PortfolioWidget {...props} /> })
  } catch {
    // no widget placed / headless JS unavailable — ignore
  }
}
