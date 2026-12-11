import Ionicons from '@expo/vector-icons/Ionicons'
import { useQuery } from '@tanstack/react-query'
import { CameraView, useCameraPermissions } from 'expo-camera'
import * as Clipboard from 'expo-clipboard'
import * as Haptics from 'expo-haptics'
import { router, useIsFocused } from 'expo-router'
import { useRef, useState } from 'react'
import { Pressable, Text, TextInput, View } from 'react-native'

import { Attribution, FactorRow, RiskBadge, ScoreRing, TokenAvatar, TokenRow } from '@/components/risk'
import { Btn, C, Card, Divider, ErrorState, GlowCard, H1, Loading, Muted, Row, Screen } from '@/components/ui'
import { BAND } from '@/components/risk'
import { api } from '@/lib/api'
import { pct, price, short, usd } from '@/lib/format'
import { parseScan } from '@/lib/scan-parse'
import { setWatch, useActiveWallet } from '@/lib/session'

export default function Scan() {
  const focused = useIsFocused()
  const [perm, requestPerm] = useCameraPermissions()
  const [target, setTarget] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [camera, setCamera] = useState(true)
  const lastScan = useRef<string>('')
  const { isSignedIn } = useActiveWallet()

  const scan = useQuery({ queryKey: ['scan', target], queryFn: () => api.scan(target!), enabled: !!target })
  const search = useQuery({
    queryKey: ['search', input],
    queryFn: () => api.search(input.trim()),
    enabled: input.trim().length >= 2 && !parseScan(input),
  })

  function submit(raw: string) {
    const parsed = parseScan(raw)
    if (!parsed) return
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    setTarget(parsed.address)
    setCamera(false)
  }

  function reset() {
    setTarget(null)
    setInput('')
    lastScan.current = ''
    setCamera(true)
  }

  const r = scan.data

  return (
    <Screen>
      <H1>Scan before you buy</H1>
      <Muted className="-mt-2 text-[15px]">Token QR, Solana Pay code or DEX link. Or paste / search below.</Muted>

      {camera && !target ? (
        <View className="h-80 overflow-hidden rounded-3xl bg-tg-card" style={{ borderRadius: 32 }}>
          {perm?.granted && focused ? (
            <>
              <CameraView
                style={{ flex: 1 }}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={({ data }) => {
                  if (data === lastScan.current) return
                  lastScan.current = data
                  submit(data)
                }}
              />
              <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
                <ScanFrame />
              </View>
            </>
          ) : (
            <View className="flex-1 items-center justify-center gap-3 p-6">
              <ScanFrame small />
              <Text className="text-center text-tg-text">Camera access lets you scan token QR codes.</Text>
              <Btn size="md" onPress={() => void requestPerm()}>
                Allow camera
              </Btn>
            </View>
          )}
        </View>
      ) : null}

      <Row className="gap-2">
        <TextInput
          value={input}
          onChangeText={setInput}
          onSubmitEditing={() => submit(input)}
          placeholder="Address, link or symbol"
          placeholderTextColor={C.muted}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          className="h-14 flex-1 rounded-full bg-tg-card px-5 text-base text-tg-text"
        />
        <Pressable
          onPress={async () => {
            const s = await Clipboard.getStringAsync()
            setInput(s)
            submit(s)
          }}
          className="h-14 w-14 shrink-0 items-center justify-center rounded-full bg-white" style={{ width: 56, height: 56 }}
        >
          <Ionicons name="clipboard" size={22} color="#000" />
        </Pressable>
      </Row>

      {search.data && !target ? (
        <Card className="py-1">
          {search.data.results.slice(0, 8).map((t, i) => (
            <View key={t.mint}>
              {i > 0 ? <Divider /> : null}
              <TokenRow t={t} onPress={() => router.push({ pathname: '/token/[mint]', params: { mint: t.mint } })} />
            </View>
          ))}
        </Card>
      ) : null}

      {target ? (
        <>
          {scan.isLoading ? <Loading label={`Checking ${short(target)}…`} /> : null}
          {scan.error ? <ErrorState message={(scan.error as Error).message} onRetry={() => void scan.refetch()} /> : null}

          {r && (r.kind === 'token' || r.kind === 'pool') ? (
            <GlowCard color={r.token.score ? BAND[r.token.score.band].color : C.lime}>
              <View className="gap-3">
              <Row className="gap-3">
                <TokenAvatar uri={r.token.imageUrl} symbol={r.token.symbol} size={44} />
                <View className="flex-1">
                  <Text className="text-lg font-bold text-tg-text">
                    {r.token.symbol} <Text className="text-tg-muted">· {r.token.name}</Text>
                  </Text>
                  <Muted>
                    {price(r.token.priceUsd)} · {pct(r.token.change24hPct)} · liq {usd(r.token.liquidityUsd, { compact: true })}
                  </Muted>
                </View>
              </Row>
              {r.token.score ? (
                <>
                  <View className="items-center py-2">
                    <ScoreRing score={r.token.score} size={160} />
                  </View>
                  {r.token.score.factors
                    .filter((f) => f.triggered)
                    .sort((a, b) => b.points - a.points)
                    .map((f) => (
                      <FactorRow key={f.id} f={f} />
                    ))}
                  {r.token.score.factors.every((f) => !f.triggered) ? (
                    <Muted className="text-center">No red flags found in the data.</Muted>
                  ) : null}
                </>
              ) : null}
              <Row className="gap-2">
                <Btn className="flex-1" size="md" variant="ghost" onPress={() => router.push({ pathname: '/token/[mint]', params: { mint: r.token.mint } })}>
                  Details
                </Btn>
                {isSignedIn ? (
                  <Btn className="flex-1" size="md" icon="shield" onPress={() => router.push({ pathname: '/guard/new', params: { mint: r.token.mint } })}>
                    Guard it
                  </Btn>
                ) : null}
              </Row>
              </View>
            </GlowCard>
          ) : null}

          {r?.kind === 'wallet' ? (
            <Card className="gap-3">
              <Text className="text-lg font-bold text-tg-text">Wallet {r.portfolio.skrName ?? short(r.portfolio.wallet)}</Text>
              <Muted>
                {usd(r.portfolio.totalValueUsd)} · {r.portfolio.holdings.length} tokens · {r.portfolio.redCount} high-risk
              </Muted>
              {r.portfolio.holdings.slice(0, 5).map((h) => (
                <Row key={`${h.mint}:${h.isNative ? 'native' : 'spl'}`} className="justify-between">
                  <Row className="gap-2">
                    <Text className="text-tg-text">{h.symbol}</Text>
                    <RiskBadge score={h.score} />
                  </Row>
                  <Text className="text-tg-text">{usd(h.valueUsd)}</Text>
                </Row>
              ))}
              <Btn
                size="md"
                icon="eye"
                onPress={() => {
                  setWatch(r.portfolio.wallet)
                  router.push('/')
                }}
              >
                Watch this wallet
              </Btn>
            </Card>
          ) : null}

          {r?.kind === 'unknown' ? <ErrorState message="Not a token, pool or wallet we know on Solana." /> : null}

          <Btn variant="ghost" icon="scan" onPress={reset}>
            Scan another
          </Btn>
          <Attribution score />
        </>
      ) : null}
    </Screen>
  )
}

/** Four lime corner brackets, like a camera viewfinder. */
function ScanFrame({ small }: { small?: boolean }) {
  const size = small ? 96 : 220
  const len = small ? 22 : 44
  const w = small ? 4 : 5
  const corner = (pos: object, borders: object) => (
    <View style={[{ position: 'absolute', width: len, height: len, borderColor: C.lime }, pos, borders]} />
  )
  return (
    <View style={{ width: size, height: size }}>
      {corner({ top: 0, left: 0 }, { borderTopWidth: w, borderLeftWidth: w, borderTopLeftRadius: 18 })}
      {corner({ top: 0, right: 0 }, { borderTopWidth: w, borderRightWidth: w, borderTopRightRadius: 18 })}
      {corner({ bottom: 0, left: 0 }, { borderBottomWidth: w, borderLeftWidth: w, borderBottomLeftRadius: 18 })}
      {corner({ bottom: 0, right: 0 }, { borderBottomWidth: w, borderRightWidth: w, borderBottomRightRadius: 18 })}
    </View>
  )
}
