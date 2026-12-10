import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MobileWalletProvider } from '@wallet-ui/react-native-kit'
import { HeroUINativeProvider } from 'heroui-native/provider'
import { View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import type { ReactNode } from 'react'
import { StatusBar } from 'expo-status-bar'

import { APP_IDENTITY, CHAIN, RPC_PROXY_URL } from '@/lib/config'
import { TailWalletProvider } from '@/lib/wallet'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 20_000, refetchOnWindowFocus: true },
  },
})

// TailGuard runs on mainnet only: CoinGecko data, Jupiter swaps, SGT and SKR all live there.
// RPC goes through our worker proxy, so no RPC key ships in the APK.
const cluster = { id: CHAIN, url: RPC_PROXY_URL } as const

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <HeroUINativeProvider config={{ devInfo: { stylingPrinciples: false } }}>
        <QueryClientProvider client={queryClient}>
          <MobileWalletProvider cluster={cluster} identity={APP_IDENTITY}>
            <TailWalletProvider>
              <View className="flex-1 bg-tg-bg">
                {children}
                <StatusBar style="light" />
              </View>
            </TailWalletProvider>
          </MobileWalletProvider>
        </QueryClientProvider>
      </HeroUINativeProvider>
    </GestureHandlerRootView>
  )
}
