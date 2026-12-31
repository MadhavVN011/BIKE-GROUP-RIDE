import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PanResponder, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { useLayout } from '../layout';
import type { MapAvatar, MapOptions } from '../map/options';
import { loadProfile, saveProfile, type Profile } from '../profile';
import { themed, useColors } from '../theme';
import { formatGap, type Route } from './groupRide';
import { turnIcons } from './turnIcons';
import { Chip, Icon, useText, type IconName } from './ui';
import { VoiceAndLook } from './VoiceAndLook';

/** The bar at the bottom of the ride, pulled up. The header is the bar itself, so it seems to grow. */
export function RideMenu({ header, options, onOptions, onClose, items }: {
  header: ReactNode;
  options: MapOptions;
  onOptions: (options: MapOptions) => void;
  onClose: () => void;
  items: { icon: IconName; title: string; onPress: () => void }[];
}) {
  const styles = useStyles();
  const color = useColors();
  const { wide, column, insets: { bottom } } = useLayout();
  const [choosing, setChoosing] = useState(false);
  const swipe = useSwipe('down', onClose);
  const toggle = (label: string, value: boolean, onValueChange: (on: boolean) => void) => (
    <Switch
      accessibilityLabel={label}
      value={value}
      onValueChange={onValueChange}
      trackColor={{ true: color.blue, false: color.switchOff }}
      thumbColor={color.white}
    />
  );
  const settings = items.at(-1)!;
  return (
    <View style={[styles.sheet, column, wide && styles.beside]}>
      <View {...swipe}>
        <Handle label="Close the menu" onPress={onClose} />
        <View style={styles.header}>{header}</View>
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: bottom + 8 }}>
        {items.slice(0, -1).map((item) => <Item key={item.title} {...item} />)}
        <Item
          icon="traffic"
          title="Show traffic on map"
          onPress={() => onOptions({ ...options, traffic: !options.traffic })}
          trailing={toggle('Show traffic on map', options.traffic, (traffic) => onOptions({ ...options, traffic }))}
        />
        <Item
          icon="satellite"
          title="Show satellite map"
          onPress={() => onOptions({ ...options, satellite: !options.satellite })}
          trailing={toggle('Show satellite map', options.satellite, (satellite) => onOptions({ ...options, satellite }))}
        />
        <Item icon={options.avatar} title="Your icon on the map" onPress={() => setChoosing(!choosing)} />
        {choosing && (
          <View style={styles.choices}>
            {avatars.map(({ avatar, label }) => (
              <Chip key={avatar} label={label} chosen={options.avatar === avatar} onPress={() => onOptions({ ...options, avatar })} />
            ))}
          </View>
        )}
        <Item {...settings} />
      </ScrollView>
    </View>
  );
}

const avatars: { avatar: MapAvatar; label: string }[] = [
  { avatar: 'navigation', label: 'Arrow' },
  { avatar: 'two-wheeler', label: 'Motorcycle' },
  { avatar: 'sports-motorsports', label: 'Helmet' },
];

function Item({ icon, title, trailing, onPress }: { icon: IconName; title: string; trailing?: ReactNode; onPress: () => void }) {
  const styles = useStyles();
  return (
    <View style={styles.item}>
      <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.itemMain, pressed && styles.pressed]}>
        <View style={styles.itemIcon}><Icon name={icon} size={28} /></View>
        <Text style={styles.itemTitle}>{title}</Text>
      </Pressable>
      {trailing}
    </View>
  );
}

/** The short line that shows a sheet can be pulled. */
export function Handle({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.handleArea}>
      <View style={styles.handle} />
    </Pressable>
  );
}

/** Taps still reach what is inside, because this only takes over once the finger has moved. */
export function useSwipe(direction: 'up' | 'down', onSwipe: () => void) {
  const latest = useRef(onSwipe);
  latest.current = onSwipe;
  // Made once: the ride redraws all the time, and a new one would forget the swipe that is going on.
  const [handlers] = useState(() => {
    const far = (dy: number, distance: number) => (direction === 'up' ? -dy : dy) > distance;
    const swiping = (_: unknown, { dx, dy }: { dx: number; dy: number }) => far(dy, 8) && Math.abs(dy) > Math.abs(dx);
    return PanResponder.create({
      onMoveShouldSetPanResponder: swiping,
      onMoveShouldSetPanResponderCapture: swiping,
      onPanResponderRelease: (_, { dy }) => {
        if (far(dy, 24)) latest.current();
      },
    }).panHandlers;
  });
  return handlers;
}

/** Every turn still to come. */
export function Directions({ route, distance }: { route: Route; distance: number }) {
  const styles = useStyles();
  const text = useText();
  const ahead = route.turns?.filter(({ at }) => at > distance) ?? [];
  if (ahead.length === 0) {
    return <Text style={text.body}>{route.turns ? 'No more turns.' : 'This route came from a file, which has no directions. Follow the blue line.'}</Text>;
  }
  return ahead.slice(0, 60).map(({ at, kind, text: turn }) => (
    <View key={`${at} ${turn}`} style={styles.turn}>
      <Icon name={turnIcons[kind]} size={28} />
      <View style={styles.fill}>
        <Text style={text.strong}>{turn}</Text>
        <Text style={text.body}>In {formatGap(at - distance)}</Text>
      </View>
    </View>
  ));
}

/** Changes count at once, because nobody should have to look for a Save button on the road. */
export function RideSettings() {
  const [profile, setProfile] = useState<Profile | null>(null);
  useEffect(() => {
    loadProfile().then(setProfile, () => {});
  }, []);
  return profile && (
    <VoiceAndLook
      value={profile}
      onChange={(change) => {
        const next = { ...profile, ...change };
        setProfile(next);
        saveProfile(next).catch(() => {});
      }}
    />
  );
}

const useStyles = themed((color) => ({
  fill: { flex: 1 },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '82%',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    backgroundColor: color.background,
    boxShadow: '0 -2px 12px rgba(0, 0, 0, 0.18)',
  },
  beside: { maxHeight: '72%' },
  header: { paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: color.border },
  handleArea: { alignItems: 'center', paddingTop: 8, paddingBottom: 8 },
  handle: { width: 34, height: 5, borderRadius: 3, backgroundColor: color.muted },
  item: { flexDirection: 'row', alignItems: 'center', paddingRight: 16 },
  itemMain: { flex: 1, minHeight: 66, flexDirection: 'row', alignItems: 'center' },
  itemIcon: { width: 72, alignItems: 'center' },
  itemTitle: { flex: 1, color: color.text, fontSize: 18 },
  pressed: { opacity: 0.6 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingLeft: 72, paddingBottom: 12 },
  turn: { flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 64, borderBottomWidth: 1, borderBottomColor: color.border },
}));
