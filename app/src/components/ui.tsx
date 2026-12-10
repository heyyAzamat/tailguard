// TailGuard design primitives. Dark "security console" look: near-black, lime = safe, amber = caution, red = danger.
import Ionicons from '@expo/vector-icons/Ionicons'
import * as Haptics from 'expo-haptics'
import type { ComponentProps, ReactNode } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View, type ViewProps } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

export const C = {
  bg: '#07090C',
  card: '#10141A',
  card2: '#161C24',
  line: '#1F2732',
  text: '#F2F5F7',
  muted: '#8A94A3',
  lime: '#C6FF3D',
  amber: '#FFB020',
  red: '#FF3B5C',
  blue: '#4DA3FF',
}

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ')
}

export function Screen({
  children,
  refreshing,
  onRefresh,
  padTop = true,
  scroll = true,
}: {
  children: ReactNode
  refreshing?: boolean
  onRefresh?: () => void
  padTop?: boolean
  scroll?: boolean
}) {
  const insets = useSafeAreaInsets()
  const style = { paddingTop: padTop ? insets.top + 8 : 8, paddingBottom: insets.bottom + 24 }
  if (!scroll) {
    return (
      <View className="flex-1 bg-tg-bg px-4" style={style}>
        {children}
      </View>
    )
  }
  return (
    <ScrollView
      className="flex-1 bg-tg-bg"
      contentContainerClassName="gap-4 px-4"
      contentContainerStyle={style}
      refreshControl={
        onRefresh ? (
          <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={C.lime} colors={[C.lime]} progressBackgroundColor={C.card} />
        ) : undefined
      }
    >
      {children}
    </ScrollView>
  )
}

export function Card({ className, children, ...rest }: ViewProps & { className?: string }) {
  return (
    <View className={cx('rounded-3xl border border-tg-line bg-tg-card p-4', className)} {...rest}>
      {children}
    </View>
  )
}

export function H1({ children, className }: { children: ReactNode; className?: string }) {
  return <Text className={cx('text-3xl font-bold text-tg-text', className)}>{children}</Text>
}
export function H2({ children, className }: { children: ReactNode; className?: string }) {
  return <Text className={cx('text-lg font-semibold text-tg-text', className)}>{children}</Text>
}
export function Muted({ children, className, numberOfLines }: { children: ReactNode; className?: string; numberOfLines?: number }) {
  return (
    <Text numberOfLines={numberOfLines} className={cx('text-sm text-tg-muted', className)}>
      {children}
    </Text>
  )
}
export function Label({ children }: { children: ReactNode }) {
  return <Text className="text-xs font-semibold uppercase tracking-widest text-tg-muted">{children}</Text>
}

type BtnVariant = 'primary' | 'danger' | 'ghost' | 'outline'
export function Btn({
  children,
  onPress,
  variant = 'primary',
  icon,
  loading,
  disabled,
  className,
  size = 'lg',
}: {
  children: ReactNode
  onPress?: () => void
  variant?: BtnVariant
  icon?: ComponentProps<typeof Ionicons>['name']
  loading?: boolean
  disabled?: boolean
  className?: string
  size?: 'md' | 'lg'
}) {
  const styles: Record<BtnVariant, { box: string; text: string; color: string }> = {
    primary: { box: 'bg-tg-lime', text: 'text-black', color: '#000' },
    danger: { box: 'bg-tg-red', text: 'text-white', color: '#fff' },
    ghost: { box: 'bg-tg-card2', text: 'text-tg-text', color: C.text },
    outline: { box: 'border border-tg-line bg-transparent', text: 'text-tg-text', color: C.text },
  }
  const s = styles[variant]
  const off = disabled || loading
  return (
    <Pressable
      accessibilityRole="button"
      disabled={off}
      onPress={() => {
        void Haptics.impactAsync(variant === 'danger' ? Haptics.ImpactFeedbackStyle.Heavy : Haptics.ImpactFeedbackStyle.Light)
        onPress?.()
      }}
      className={cx(
        'flex-row items-center justify-center gap-2 rounded-2xl active:opacity-80',
        size === 'lg' ? 'h-14 px-5' : 'h-11 px-4',
        s.box,
        off && 'opacity-50',
        className,
      )}
    >
      {loading ? <ActivityIndicator color={s.color} /> : icon ? <Ionicons name={icon} size={20} color={s.color} /> : null}
      <Text className={cx('font-bold', size === 'lg' ? 'text-base' : 'text-sm', s.text)}>{children}</Text>
    </Pressable>
  )
}

export function Chip({
  children,
  active,
  onPress,
}: {
  children: ReactNode
  active?: boolean
  onPress?: () => void
}) {
  return (
    <Pressable
      onPress={onPress}
      className={cx('rounded-full border px-4 py-2', active ? 'border-tg-lime bg-tg-lime/15' : 'border-tg-line bg-tg-card')}
    >
      <Text className={cx('text-sm font-semibold', active ? 'text-tg-lime' : 'text-tg-text')}>{children}</Text>
    </Pressable>
  )
}

export function Row({ children, className }: { children: ReactNode; className?: string }) {
  return <View className={cx('flex-row items-center', className)}>{children}</View>
}

export function Divider() {
  return <View className="h-px bg-tg-line" />
}

export function Loading({ label }: { label?: string }) {
  return (
    <View className="items-center justify-center gap-3 py-16">
      <ActivityIndicator color={C.lime} size="large" />
      {label ? <Muted>{label}</Muted> : null}
    </View>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Card className="items-center gap-3 py-8">
      <Ionicons name="cloud-offline-outline" size={32} color={C.muted} />
      <Text className="text-center text-tg-text">{message}</Text>
      {onRetry ? (
        <Btn size="md" variant="ghost" onPress={onRetry} icon="refresh">
          Retry
        </Btn>
      ) : null}
    </Card>
  )
}

export function Empty({
  icon,
  title,
  body,
  action,
}: {
  icon: ComponentProps<typeof Ionicons>['name']
  title: string
  body?: string
  action?: ReactNode
}) {
  return (
    <Card className="items-center gap-3 py-10">
      <View className="h-14 w-14 items-center justify-center rounded-2xl bg-tg-card2">
        <Ionicons name={icon} size={28} color={C.lime} />
      </View>
      <H2 className="text-center">{title}</H2>
      {body ? <Muted className="text-center">{body}</Muted> : null}
      {action}
    </Card>
  )
}

export function changeColor(n: number | null | undefined) {
  if (n == null) return 'text-tg-muted'
  return n > 0 ? 'text-tg-lime' : n < 0 ? 'text-tg-red' : 'text-tg-muted'
}
