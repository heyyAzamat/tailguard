// index.js
import './polyfill'
import { registerWidgetTaskHandler } from 'react-native-android-widget'
import { widgetTaskHandler } from './src/widget/task-handler'

// Widget handler must be registered before the router entry (runs headless when the widget updates).
registerWidgetTaskHandler(widgetTaskHandler)

import 'expo-router/entry'
