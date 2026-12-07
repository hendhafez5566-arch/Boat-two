import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export const C = {
  green: '#205A46',
  greenDark: '#153D32',
  accent: '#23704E',
  lime: '#23704E',
  outgoing: '#DDF2E5',
  wallpaper: '#F1F3EA',
  white: '#FFFFFF',
  background: '#F7F9F5',
  muted: '#456052',
  ink: '#183229',
  line: '#CCDAD0',
  blue: '#2353A5',
  red: '#A92B42',
  purple: '#6240A0',
};

const tones = {
  mint: ['#DDF5ED', '#096156'],
  blue: ['#E7EFFF', '#265395'],
  purple: ['#EFE8FF', '#6240A0'],
  amber: ['#FFF0D3', '#84520B'],
  gray: ['#E9EFF5', '#4C6278'],
  rose: ['#FCE7F3', '#8B2558'],
  cyan: ['#DFF3FB', '#14506A'],
  red: ['#FCE6EB', '#A92B42'],
} as const;
export type Tone = keyof typeof tones;
type Icon = React.ComponentProps<typeof Ionicons>['name'];

export function StatusChip({ label, tone, icon, variant = "status" }: { label: string; tone: Tone; icon: Icon; variant?: "status" | "channel" }) {
  const [backgroundColor, color] = tones[tone];
  return <View style={[styles.chip, variant === "channel" ? { backgroundColor: C.white, borderColor: color } : { backgroundColor, borderColor: backgroundColor }]}>
    <Text numberOfLines={1} style={[styles.chipText, { color }]}>{label}</Text>
    <Ionicons name={icon} color={color} size={13} />
  </View>;
}

export function ScreenHeader({ title, subtitle, icon, onRefresh }: {
  title: string; subtitle: string; icon: Icon; onRefresh?: () => void;
}) {
  return <View style={styles.screenHeader}>
    {onRefresh ? <IconButton name="refresh-outline" label="تحديث" color="#D6EAF9" onPress={onRefresh} /> : null}
    <View style={styles.headerCopy}>
      <Text accessibilityRole="header" style={styles.headerTitle}>{title}</Text>
      <Text style={styles.headerSubtitle}>{subtitle}</Text>
    </View>
    <View style={styles.headerIcon}><Ionicons name={icon} size={22} color="#AAEBDD" /></View>
  </View>;
}

export function IconButton({ name, onPress, label, color = C.green, size = 22, disabled = false }: {
  name: React.ComponentProps<typeof Ionicons>['name'];
  onPress: () => void; label?: string; color?: string; size?: number; disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={disabled}
    style={({ pressed }) => [styles.iconButton, pressed && { opacity: .65 }]}>
    <Ionicons name={name} size={size} color={disabled ? '#B5BFBA' : color} />
  </Pressable>;
}

export function RoundAvatar({ name, size = 52 }: { name?: string; size?: number }) {
  const letters = (name || '؟').trim().split(/\s+/).slice(0, 2).map(x => x.charAt(0)).join('').toUpperCase();
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#D9EDE7', alignItems: 'center', justifyContent: 'center' }}>
    <Text style={{ color: C.green, fontSize: Math.round(size * .32), fontWeight: '800' }}>{letters}</Text>
  </View>;
}

export function Pill({ children, selected, onPress }: {
  children: React.ReactNode; selected?: boolean; onPress: () => void;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}
    style={[styles.pill, selected && styles.pillSelected]}>
    <Text style={[styles.pillText, selected && styles.pillTextSelected]}>{children}</Text>
  </Pressable>;
}

export function PrimaryButton({ title, onPress, loading = false, disabled = false }: {
  title: string; onPress: () => void; loading?: boolean; disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" disabled={loading || disabled} onPress={onPress}
    style={[styles.primary, (loading || disabled) && { opacity: .5 }]}>
    {loading ? <ActivityIndicator color="white" /> : <Text style={styles.primaryLabel}>{title}</Text>}
  </Pressable>;
}

export function Placeholder({ text, action, onPress }: { text: string; action?: string; onPress?: () => void }) {
  return <View style={styles.placeholder}>
    <Ionicons name="chatbubble-ellipses-outline" size={40} color="#A9C5BA" />
    <Text style={styles.placeholderText}>{text}</Text>
    {action && onPress && <PrimaryButton title={action} onPress={onPress} />}
  </View>;
}

export function Banner({ text, danger = false }: { text: string; danger?: boolean }) {
  return <View style={{ padding: 11, backgroundColor: danger ? '#FFF0EF' : '#E6F4EF', borderRadius: 10, margin: 10 }}>
    <Text style={{ color: danger ? C.red : C.green, textAlign: 'center', fontSize: 13 }}>{text}</Text>
  </View>;
}

export const styles = StyleSheet.create({
  screenHeader: { backgroundColor: C.greenDark, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingTop: 12, paddingBottom: 21 },
  headerCopy: { flex: 1, alignItems: 'flex-end' },
  headerTitle: { color: 'white', fontSize: 28, fontWeight: '900', textAlign: 'right' },
  headerSubtitle: { color: '#C6E7D8', fontSize: 12, marginTop: 3, textAlign: 'right' },
  headerIcon: { width: 46, height: 46, borderRadius: 15, backgroundColor: '#2C5948', borderWidth: 1, borderColor: '#477462', alignItems: 'center', justifyContent: 'center' },
  chip: { borderWidth: 1, alignSelf: 'center', maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  chipText: { fontSize: 11, fontWeight: '800', flexShrink: 1 },
  iconButton: { minWidth: 44, minHeight: 44, padding: 10, borderRadius: 14, justifyContent: 'center', alignItems: 'center' },
  pill: { minHeight: 38, flexShrink: 0, justifyContent: 'center', backgroundColor: '#EDF3ED', borderWidth: 1, borderColor: C.line, borderRadius: 11, paddingHorizontal: 12, paddingVertical: 5 },
  pillSelected: { backgroundColor: C.green, borderColor: C.green },
  pillText: { color: C.ink, fontWeight: '700', fontSize: 13, textAlign: 'center' },
  pillTextSelected: { color: C.white, fontWeight: '800' },
  primary: { backgroundColor: C.green, paddingVertical: 14, paddingHorizontal: 22, alignItems: 'center', borderRadius: 14, minWidth: 116 },
  primaryLabel: { color: 'white', fontSize: 15, fontWeight: '800' },
  placeholder: { flex: 1, minHeight: 220, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 35, gap: 16 },
  placeholderText: { color: C.muted, lineHeight: 24, fontSize: 14, textAlign: 'center' },
});
