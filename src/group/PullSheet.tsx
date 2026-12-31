import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, PanResponder, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useLayout } from '../layout';
import { themed, useColors } from '../theme';
import { Icon, Problem, useText } from './ui';

/** Lets the map show: closed, only the header is left at the bottom. The header is dragged or tapped. */
export function PullSheet({ title, detail, problem, open, onOpen, onHeight, children }: {
  title: string;
  detail: string;
  /** In the header, so it is seen while the sheet is closed too. */
  problem: string | null;
  open: boolean;
  onOpen: (open: boolean) => void;
  /** How much of the screen the sheet covers. */
  onHeight: (height: number) => void;
  children: ReactNode;
}) {
  const styles = useStyles();
  const text = useText();
  const color = useColors();
  const { column, insets: { bottom } } = useLayout();
  const window = useWindowDimensions();
  const [sheet, setSheet] = useState(0);
  const [header, setHeader] = useState(0);
  const measured = sheet > 0 && header > 0;
  /** How far down the sheet moves to close. */
  const travel = Math.max(0, sheet - header - bottom);
  // Off the screen until its size is known, so it does not flash open.
  const [y] = useState(() => new Animated.Value(window.height));
  const placed = useRef<boolean | null>(null);

  function settle(toOpen: boolean) {
    Animated.timing(y, {
      toValue: toOpen ? 0 : travel, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    }).start();
  }

  useEffect(() => {
    if (!measured) return;
    onHeight(open ? sheet : header + bottom);
    // Glides when opened or closed, but stays put when only its size changed.
    if (placed.current === null || placed.current === open) y.setValue(open ? 0 : travel);
    else settle(open);
    placed.current = open;
  }, [measured, open, sheet, header, bottom]);

  const latest = useRef({ open, travel, onOpen, settle });
  latest.current = { open, travel, onOpen, settle };
  // Made once, because a new one would forget the drag that is going on.
  const [drag] = useState(() => {
    const dragging = (_: unknown, { dx, dy }: { dx: number; dy: number }) => Math.abs(dy) > 6 && Math.abs(dy) > Math.abs(dx);
    const at = (dy: number) => {
      const { open: wasOpen, travel: far } = latest.current;
      return Math.min(far, Math.max(0, (wasOpen ? 0 : far) + dy));
    };
    return PanResponder.create({
      onMoveShouldSetPanResponder: dragging,
      onMoveShouldSetPanResponderCapture: dragging,
      onPanResponderMove: (_, { dy }) => y.setValue(at(dy)),
      onPanResponderRelease: (_, { dy, vy }) => {
        const now = latest.current;
        const next = Math.abs(vy) > 0.3 ? vy < 0 : at(dy) < now.travel / 2;
        if (next === now.open) now.settle(next);
        else now.onOpen(next);
      },
      onPanResponderTerminate: () => latest.current.settle(latest.current.open),
    }).panHandlers;
  });

  return (
    <Animated.View
      style={[styles.sheet, column, { transform: [{ translateY: y }] }]}
      onLayout={({ nativeEvent }) => setSheet(nativeEvent.layout.height)}
    >
      <View {...drag} onLayout={({ nativeEvent }) => setHeader(nativeEvent.layout.height)}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${title}, ${detail}`}
          accessibilityState={{ expanded: open }}
          onPress={() => onOpen(!open)}
          style={styles.header}
        >
          <View style={styles.handle} />
          <View style={styles.titles}>
            <View style={styles.fill}>
              <Text style={text.title}>{title}</Text>
              <Text numberOfLines={1} style={text.body}>{detail}</Text>
            </View>
            <Icon name={open ? 'expand-more' : 'expand-less'} size={28} tint={color.muted} />
          </View>
        </Pressable>
        {problem && <View style={styles.problem}><Problem>{problem}</Problem></View>}
      </View>
      {/* Faded when closed, or the first row would show behind the phone's own buttons. */}
      <Animated.View
        style={[styles.list, { opacity: y.interpolate({ inputRange: [0, Math.max(1, travel)], outputRange: [1, 0], extrapolate: 'clamp' }) }]}
        pointerEvents={open ? 'auto' : 'none'}
        importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
        accessibilityElementsHidden={!open}
      >
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: bottom + 20 }]} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </Animated.View>
    </Animated.View>
  );
}

const useStyles = themed((color) => ({
  fill: { flex: 1 },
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
  header: { paddingTop: 8, paddingBottom: 10, paddingHorizontal: 18 },
  handle: { width: 34, height: 5, borderRadius: 3, alignSelf: 'center', marginBottom: 8, backgroundColor: color.muted },
  titles: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  problem: { paddingHorizontal: 18 },
  list: { flexShrink: 1 },
  content: { paddingHorizontal: 18 },
}));
