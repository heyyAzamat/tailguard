// TailGuard design primitives. Dark "security console" look: near-black, lime = safe, amber = caution, red = danger.
import Ionicons from '@expo/vector-icons/Ionicons'
import * as Haptics from 'expo-haptics'
import type { ComponentProps, ReactNode } from 'react'
import { LinearGradient } from 'expo-linear-gradient'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View, type ViewProps } from 'react-native'
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

export const C = {
  bg: '#0B0B0D',
  card: '#151619',
  card2: '#1F2125',
  line: '#232529',
  text: '#F4F5F6',
  muted: '#8C9096',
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
    <View className={cx('rounded-[28px] bg-tg-card p-4', className)} {...rest}>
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

type BtnVariant = 'primary' | 'lime' | 'dark' | 'danger' | 'ghost' | 'outline'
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
    primary: { box: 'bg-white', text: 'text-black', color: '#000' },
    lime: { box: 'bg-tg-lime', text: 'text-black', color: '#000' },
    dark: { box: 'bg-black', text: 'text-white', color: '#fff' },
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
        'flex-row items-center justify-center gap-2 rounded-full active:opacity-80',
        size === 'lg' ? 'h-14 px-6' : 'h-11 px-5',
        s.box,
        off && 'opacity-50',
        className,
      )}
    >
      {loading ? <ActivityIndicator color={s.color} /> : icon ? <Ionicons name={icon} size={20} color={s.color} /> : null}
      <Text className={cx('font-semibold', size === 'lg' ? 'text-base' : 'text-sm', s.text)}>{children}</Text>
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
      className={cx('rounded-full border px-4 py-2', active ? 'border-tg-lime/60 bg-tg-lime/15' : 'border-transparent bg-tg-card2')}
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
      <GlowOrb size={96} icon={icon} />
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

type IconName = ComponentProps<typeof Ionicons>['name']

/** Glowing lime sphere with an icon in the middle: the TailGuard "guardian" mark. */
export function GlowOrb({ size = 160, icon = 'shield-checkmark', color = C.lime }: { size?: number; icon?: IconName; color?: string }) {
  const s = size
  const id = `o${Math.round(s)}${color.slice(1)}`
  return (
    <View style={{ width: s * 1.5, height: s * 1.5 }} className="items-center justify-center">
      <Svg width={s * 1.5} height={s * 1.5} style={{ position: 'absolute' }}>
        <Defs>
          <RadialGradient id={`${id}g`} cx="50%" cy="50%" r="50%">
            <Stop offset="0.35" stopColor={color} stopOpacity={0.32} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id={`${id}b`} cx="34%" cy="28%" r="80%">
            <Stop offset="0" stopColor={color} stopOpacity={1} />
            <Stop offset="0.45" stopColor={color} stopOpacity={0.55} />
            <Stop offset="0.75" stopColor="#0F1A05" stopOpacity={1} />
            <Stop offset="1" stopColor="#050605" stopOpacity={1} />
          </RadialGradient>
          <RadialGradient id={`${id}i`} cx="58%" cy="64%" r="60%">
            <Stop offset="0" stopColor="#0B0B0D" stopOpacity={0.35} />
            <Stop offset="1" stopColor="#0B0B0D" stopOpacity={0.85} />
          </RadialGradient>
        </Defs>
        <Circle cx={s * 0.75} cy={s * 0.75} r={s * 0.75} fill={`url(#${id}g)`} />
        <Circle cx={s * 0.75} cy={s * 0.75} r={s * 0.5} fill={`url(#${id}b)`} />
        <Circle cx={s * 0.75} cy={s * 0.75} r={s * 0.42} fill={`url(#${id}i)`} />
        <Circle cx={s * 0.75} cy={s * 0.75} r={s * 0.5} stroke="#FFFFFF" strokeOpacity={0.12} strokeWidth={1} fill="none" />
      </Svg>
      <Ionicons name={icon} size={s * 0.34} color={color} />
    </View>
  )
}

/** Round icon button (settings, bell…), optional lime notification dot. */
export function IconBtn({ icon, onPress, dot, size = 44 }: { icon: IconName; onPress?: () => void; dot?: boolean; size?: number }) {
  return (
    <Pressable onPress={onPress} hitSlop={6} style={{ width: size, height: size }} className="items-center justify-center rounded-full bg-tg-card active:opacity-70">
      <Ionicons name={icon} size={size * 0.48} color={C.text} />
      {dot ? <View className="absolute right-2.5 top-2.5 h-2.5 w-2.5 rounded-full border-2 border-tg-card bg-tg-lime" /> : null}
    </Pressable>
  )
}

/** Three-up stat row with hairline dividers. */
export function StatRow({ items }: { items: { icon: IconName; color: string; value: string; label: string }[] }) {
  return (
    <View className="flex-row items-center">
      {items.map((it, i) => (
        <View key={it.label} className="flex-1 flex-row items-center">
          {i > 0 ? <View className="h-9 w-px bg-tg-line" /> : null}
          <View className="flex-1 items-center gap-0.5">
            <View className="flex-row items-center gap-1.5">
              <Ionicons name={it.icon} size={18} color={it.color} />
              <Text className="text-xl font-bold text-tg-text">{it.value}</Text>
            </View>
            <Text className="text-sm text-tg-muted">{it.label}</Text>
          </View>
        </View>
      ))}
    </View>
  )
}

/** Card with a diagonal color wash (lime by default), like a promo tile. */
export function GlowCard({
  children,
  className,
  color = C.lime,
  strong,
}: {
  children: ReactNode
  className?: string
  color?: string
  strong?: boolean
}) {
  return (
    <View className={cx('overflow-hidden rounded-[28px] bg-tg-card', className)}>
      <LinearGradient
        colors={strong ? [color, `${color}AA`, `${color}22`] : [`${color}55`, `${color}14`, 'transparent']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}
      />
      <View className="p-5">{children}</View>
    </View>
  )
}

/** Avatar with a dashed lime ring. */
export function RingAvatar({ label, size = 88, color = C.lime }: { label: string; size?: number; color?: string }) {
  const r = size / 2 - 2
  return (
    <View style={{ width: size, height: size }} className="items-center justify-center">
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={2} strokeDasharray="7 6" fill="none" />
      </Svg>
      <View style={{ width: size - 14, height: size - 14, borderRadius: size }} className="items-center justify-center bg-tg-card2">
        <Text className="text-2xl font-bold text-tg-text">{label}</Text>
      </View>
    </View>
  )
}

/** Small page-dots indicator. */
export function Dots({ count, index }: { count: number; index: number }) {
  return (
    <View className="flex-row items-center justify-center gap-1.5">
      {Array.from({ length: count }, (_, i) => (
        <View key={i} className={cx('h-1.5 rounded-full', i === index ? 'w-5 bg-tg-lime' : 'w-1.5 bg-tg-muted/50')} />
      ))}
    </View>
  )
}
