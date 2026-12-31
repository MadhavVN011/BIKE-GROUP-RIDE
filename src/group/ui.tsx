import type { ComponentProps, ComponentRef, ReactNode, Ref } from 'react';
import {
  Pressable, ScrollView, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle,
} from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useLayout } from '../layout';
import { themed, useColors } from '../theme';
import type { PlanStop } from '../live/protocol';
import type { StatusKind } from './groupRide';

export type IconName = ComponentProps<typeof MaterialIcons>['name'];

export const statuses: Record<StatusKind, { label: string; icon: IconName }> = {
  restroom: { label: 'Restroom break', icon: 'wc' },
  fuel: { label: 'Refueling', icon: 'local-gas-station' },
  food: { label: 'Food break', icon: 'fastfood' },
  break: { label: 'Short break', icon: 'hourglass-empty' },
  help: { label: 'Need help', icon: 'pan-tool' },
};

export const stopKinds: Record<PlanStop['kind'], { label: string; icon: IconName }> = {
  fuel: { label: 'Fuel', icon: 'local-gas-station' },
  food: { label: 'Food', icon: 'fastfood' },
  regroup: { label: 'Regroup', icon: 'groups' },
  stop: { label: 'Other stop', icon: 'place' },
};

export function Icon({ name, size = 22, tint }: { name: IconName; size?: number; tint?: string }) {
  const color = useColors();
  return <MaterialIcons name={name} size={size} color={tint ?? color.text} />;
}

export function Sheet({ children, footer, style, page = false, onHeight }: {
  children: ReactNode;
  /** Fills the screen instead of lying on a map. */
  page?: boolean;
  footer?: ReactNode;
  style?: StyleProp<ViewStyle>;
  onHeight?: (height: number) => void;
}) {
  const styles = useStyles();
  const { wide, column, width, insets: { bottom } } = useLayout();
  const side = Math.max(0, (width - 640) / 2);
  return (
    <View
      style={[styles.sheet, style, wide && (page ? { left: side, right: side } : [column, styles.beside])]}
      onLayout={({ nativeEvent }) => onHeight?.(nativeEvent.layout.height)}
    >
      <ScrollView
        style={styles.sheetScroll}
        contentContainerStyle={[styles.sheetContent, { paddingBottom: footer ? 16 : bottom + 20 }]}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
      {footer && <View style={[styles.sheetFooter, { paddingBottom: bottom + 12 }]}>{footer}</View>}
    </View>
  );
}

export function Pill({ label, icon, primary = false, grow = false, disabled = false, onPress }: {
  label: string;
  icon?: IconName;
  primary?: boolean;
  grow?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const styles = useStyles();
  const color = useColors();
  const tint = primary ? color.white : color.link;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.pill, primary && styles.primary, grow && styles.grow, (pressed || disabled) && styles.pressed,
      ]}
    >
      {icon && <Icon name={icon} size={20} tint={tint} />}
      <Text style={[styles.pillLabel, { color: tint }]}>{label}</Text>
    </Pressable>
  );
}

export function RoundButton({ icon, label, tint, size = 48, raised = false, style, onPress }: {
  icon: IconName;
  label: string;
  tint?: string;
  size?: number;
  raised?: boolean;
  style?: StyleProp<ViewStyle>;
  onPress: () => void;
}) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.round,
        { width: size, height: size, borderRadius: size / 2 },
        raised ? styles.raised : styles.outlined,
        style,
        pressed && styles.pressed,
      ]}
    >
      <Icon name={icon} size={size * 0.48} tint={tint} />
    </Pressable>
  );
}

export function Avatar({ name, tint, size = 40 }: { name: string; tint: string; size?: number }) {
  const styles = useStyles();
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: tint }]}>
      <Text allowFontScaling={false} style={[styles.initial, { fontSize: size * 0.44 }]}>{name[0]}</Text>
    </View>
  );
}

export function StatusTile({ kind, wide = false, onPress }: { kind: StatusKind; wide?: boolean; onPress: () => void }) {
  const styles = useStyles();
  const color = useColors();
  const { label, icon } = statuses[kind];
  const urgent = kind === 'help';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.tile, wide && styles.wideTile, pressed && styles.pressed]}
    >
      <View style={[styles.tileIcon, { backgroundColor: urgent ? color.red : color.yellow }]}>
        <Icon name={icon} size={26} tint={urgent ? color.white : color.onYellow} />
      </View>
      <Text style={styles.tileLabel}>{label}</Text>
    </Pressable>
  );
}

export function Row({ icon, title, detail, trailing, onPress }: {
  icon: IconName;
  title: string;
  detail?: string;
  trailing?: ReactNode;
  onPress: () => void;
}) {
  const styles = useStyles();
  const text = useText();
  const color = useColors();
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [styles.rowMain, pressed && styles.pressed]}
      >
        <View style={styles.rowIcon}><Icon name={icon} tint={color.link} /></View>
        <View style={styles.fill}>
          <Text style={text.strong}>{title}</Text>
          {detail ? <Text style={text.body}>{detail}</Text> : null}
        </View>
        {!trailing && <Icon name="chevron-right" />}
      </Pressable>
      {trailing}
    </View>
  );
}

export function Person({ name, detail, tint, trailing }: { name: string; detail: string; tint: string; trailing?: ReactNode }) {
  const styles = useStyles();
  const text = useText();
  return (
    <View style={styles.person}>
      <Avatar name={name} tint={tint} />
      <View style={styles.fill}>
        <Text style={text.strong}>{name}</Text>
        <Text style={text.body}>{detail}</Text>
      </View>
      {trailing}
    </View>
  );
}

/** A choice that is on or off, or one of a few. */
export function Chip({ label, chosen, onPress }: { label: string; chosen: boolean; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: chosen }}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, chosen && styles.chosenChip, pressed && styles.pressed]}
    >
      <Text style={[styles.chipLabel, chosen && styles.chosenChipLabel]}>{label}</Text>
    </Pressable>
  );
}

export function Field({ label, ...input }: TextInputProps & { label: string; ref?: Ref<ComponentRef<typeof TextInput>> }) {
  const styles = useStyles();
  const color = useColors();
  return (
    <TextInput
      accessibilityLabel={label}
      placeholder={label}
      placeholderTextColor={color.muted}
      {...input}
      style={[styles.field, input.style]}
    />
  );
}

export function SheetTitle({ title, onBack }: { title: string; onBack?: () => void }) {
  const styles = useStyles();
  const text = useText();
  return (
    <View style={styles.sheetTitle}>
      {onBack && <RoundButton icon="arrow-back" label="Back" style={styles.plain} onPress={onBack} />}
      <Text accessibilityRole="header" style={[text.title, styles.fill]}>{title}</Text>
    </View>
  );
}

export function Problem({ children }: { children: string | null }) {
  const styles = useStyles();
  return children ? <Text accessibilityLiveRegion="polite" style={styles.problem}>{children}</Text> : null;
}

export const useText = themed((color) => ({
  title: { color: color.text, fontSize: 22, fontWeight: '500' },
  strong: { color: color.text, fontSize: 16, fontWeight: '500' },
  body: { color: color.muted, fontSize: 14, lineHeight: 20 },
}));

const useStyles = themed((color) => ({
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '72%',
    backgroundColor: color.background,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    boxShadow: '0 -2px 12px rgba(0, 0, 0, 0.18)',
  },
  /** Leaves room above for a search bar or directions. */
  beside: { maxHeight: '72%' },
  sheetScroll: { flexGrow: 0, flexShrink: 1 },
  sheetContent: { paddingTop: 18, paddingHorizontal: 18 },
  sheetFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingTop: 12,
    paddingHorizontal: 18,
    borderTopWidth: 1,
    borderTopColor: color.border,
  },
  pill: {
    minHeight: 48,
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 24,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: color.paleBlue,
  },
  primary: { backgroundColor: color.blue },
  grow: { flex: 1 },
  pillLabel: { fontSize: 15, fontWeight: '500' },
  pressed: { opacity: 0.65 },
  round: { alignItems: 'center', justifyContent: 'center', backgroundColor: color.raised },
  outlined: { borderWidth: 1, borderColor: color.border },
  raised: { boxShadow: '0 1px 5px rgba(0, 0, 0, 0.28)' },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  initial: { color: color.white, fontWeight: '700' },
  tile: {
    flexGrow: 1,
    flexBasis: '46%',
    minHeight: 104,
    padding: 12,
    gap: 8,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.tile,
  },
  wideTile: { flexBasis: '100%' },
  tileIcon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  tileLabel: { color: color.text, fontSize: 15, fontWeight: '500', textAlign: 'center' },
  fill: { flex: 1 },
  plain: { borderWidth: 0, backgroundColor: 'transparent' },
  row: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: color.border },
  rowMain: { flex: 1, minHeight: 68, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 14 },
  rowIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.paleBlue,
  },
  person: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12 },
  chip: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: color.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chosenChip: { borderColor: color.link, backgroundColor: color.paleBlue },
  chipLabel: { color: color.text, fontSize: 14 },
  chosenChipLabel: { color: color.link, fontWeight: '500' },
  field: {
    minHeight: 54,
    paddingHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: color.fieldBorder,
    backgroundColor: color.field,
    color: color.text,
    fontSize: 16,
  },
  sheetTitle: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 6 },
  problem: { color: color.warning, fontSize: 14, lineHeight: 20, marginVertical: 10 },
}));
