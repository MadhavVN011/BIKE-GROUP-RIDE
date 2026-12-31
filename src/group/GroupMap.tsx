import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import type { EdgeInsets } from 'react-native-safe-area-context';
import { boundsOf, regionOf, roadAheadPadding } from '../map/camera';
import { MapLine } from '../map/MapLine';
import { PlaceMarker } from '../map/PlaceMarker';
import { useRedraw } from '../map/useRedraw';
import { color } from '../theme';
import {
  fitMargins, formatAge, gapLabel, hasLostSignal, positionAt,
  type Coordinate, type RiderState, type Route, type StatusKind,
} from './groupRide';
import { Avatar, Icon, statuses, type IconName } from './ui';

export type Stop = { distance: number; label: string; icon: IconName };
export type Camera = 'route' | 'follow' | 'group' | 'free' | { riderId: string };

const india: Coordinate = { latitude: 21, longitude: 78 };
const ridingZoom = 14.2;
/** New padding reaches the map after a camera move from the same moment, and stops that move. So let it go first. */
const settleMs = 80;

export function GroupMap({
  route, camera, padding, stops = [], riders = [], you, now = 0, headingUp = false, tints = {}, pick, regroupAt, here, initialCenter,
  onSelectRider, onPan, onLongPress,
}: {
  route: Route | null;
  camera: Camera;
  padding: EdgeInsets;
  stops?: Stop[];
  riders?: RiderState[];
  you?: RiderState;
  now?: number;
  headingUp?: boolean;
  tints?: Record<string, string>;
  /** A pin at a place that is not on the route yet. */
  pick?: Coordinate | null;
  /** Where the captain asked everyone to come together, when that is not a stop. */
  regroupAt?: Coordinate | null;
  /** Where the phone is, while planning. */
  here?: Coordinate | null;
  /** Where to start when there is no route. The map goes there once, as soon as it is known. */
  initialCenter?: Coordinate;
  onSelectRider?: (id: string) => void;
  onPan?: () => void;
  onLongPress?: (coordinate: Coordinate) => void;
}) {
  const map = useRef<MapView>(null);
  const [ready, setReady] = useState(false);
  const [height, setHeight] = useState(0);
  const lastMoveAt = useRef(0);
  const lines = useMemo(() => route ? [route.points] : [], [route]);
  const [firstView] = useState(() => (
    route
      ? { initialRegion: regionOf(boundsOf(route.points)) }
      : { initialCamera: { center: initialCenter ?? india, zoom: 5, heading: 0, pitch: 0 } }
  ));

  const shown = riders.flatMap((rider) => {
    const place = placeOf(rider, route);
    return place ? [{ rider, place }] : [];
  });
  const yourPlace = you ? placeOf(you, route) : null;
  const places = useRef<Coordinate[]>([]);
  places.current = [...yourPlace ? [yourPlace] : [], ...shown.map(({ place }) => place)];
  const focus = camera === 'follow' ? yourPlace
    : typeof camera === 'object' ? shown.find(({ rider }) => rider.id === camera.riderId)?.place : null;
  const visibleHeight = height - padding.top - padding.bottom;
  const roadAhead = headingUp && camera === 'follow';
  // Everything the map centers or fits stays clear of this, and so does Google's logo, which must stay visible.
  const { top, right, bottom, left } = roadAhead ? roadAheadPadding(padding, height) : padding;
  const mapPadding = useMemo(() => ({ top, right, bottom, left }), [bottom, left, right, top]);

  useEffect(() => {
    if (!ready || !route || (camera !== 'route' && camera !== 'group')) return;
    const margins = fitMargins(visibleHeight);
    if (!margins) return;
    const fit = () => {
      const points = camera === 'route' ? route.points : places.current;
      if (points.length === 0) return;
      const [west, south, east, north] = boundsOf(points);
      map.current?.fitToCoordinates([{ latitude: south, longitude: west }, { latitude: north, longitude: east }], {
        // Added to the padding of the map. Labels of the riders stick out to the right.
        edgePadding: { ...margins, left: 50, right: camera === 'group' ? 110 : 40 },
        animated: true,
      });
    };
    const first = setTimeout(fit, settleMs);
    const keepInView = camera === 'group' ? setInterval(fit, 4000) : undefined;
    return () => {
      clearTimeout(first);
      clearInterval(keepInView);
    };
  }, [camera, padding.bottom, padding.top, ready, route, visibleHeight]);

  useEffect(() => {
    if (!ready || !focus) return;
    // Take as long as the last position took to arrive, so the map glides instead of stopping between positions.
    const sinceLastMove = Date.now() - lastMoveAt.current;
    lastMoveAt.current = Date.now();
    const { latitude, longitude, heading } = focus;
    const move = setTimeout(() => map.current?.animateCamera({
      center: { latitude, longitude },
      zoom: ridingZoom,
      heading: roadAhead ? heading : 0,
    }, { duration: Math.min(1200, Math.max(400, sinceLastMove)) }), settleMs);
    return () => clearTimeout(move);
  }, [camera, focus?.heading, focus?.latitude, focus?.longitude, mapPadding, ready, roadAhead]);

  const startKnown = initialCenter !== undefined;
  useEffect(() => {
    if (!ready || !initialCenter || route) return;
    const move = setTimeout(() => map.current?.animateCamera({ center: initialCenter, zoom: 12 }), settleMs);
    return () => clearTimeout(move);
  }, [ready, startKnown, route === null]);

  return (
    <View style={StyleSheet.absoluteFill} onLayout={({ nativeEvent }) => setHeight(nativeEvent.layout.height)}>
      <MapView
        ref={map}
        {...firstView}
        style={StyleSheet.absoluteFill}
        mapPadding={mapPadding}
        rotateEnabled={false}
        pitchEnabled={false}
        showsCompass={false}
        showsIndoorLevelPicker={false}
        toolbarEnabled={false}
        poiClickEnabled={false}
        moveOnMarkerPress={false}
        onMapReady={() => setReady(true)}
        onRegionChangeStart={(_, { isGesture }) => {
          if (isGesture) onPan?.();
        }}
        onLongPress={({ nativeEvent: { coordinate: { latitude, longitude } } }) => onLongPress?.({ latitude, longitude })}
      >
        {route && <MapLine edged lines={lines} />}
        {route && (
          <PlaceMarker coordinate={route.points[route.points.length - 1]} label={route.name} icon="flag" fill={color.red} tint={color.white} />
        )}
        {route && stops.map((stop) => (
          <PlaceMarker key={`${stop.label} ${stop.distance}`} coordinate={positionAt(route, stop.distance)} label={stop.label} icon={stop.icon} />
        ))}
        {regroupAt && <PlaceMarker coordinate={regroupAt} label="Regroup" icon="groups" fill={color.blue} tint={color.white} />}
        {pick && (
          <Spot place={pick} anchor={{ x: 0.5, y: 1 - pinGap / pinSize }}>
            <View style={styles.pick}><Icon name="place" size={pinSize} tint={color.red} /></View>
          </Spot>
        )}
        {here && !you && <Spot place={here}><View style={styles.here} /></Spot>}
        {shown.map(({ rider, place }) => (
          <RiderPin
            key={rider.id}
            place={place}
            name={rider.name}
            label={pinLabel(rider, you, now)}
            tint={tints[rider.id] ?? rider.color}
            onPress={() => onSelectRider?.(rider.id)}
          />
        ))}
        {yourPlace && (
          <Spot place={yourPlace} heading={yourPlace.heading}>
            <View style={styles.you}><Icon name="navigation" size={30} tint={color.blue} /></View>
          </Spot>
        )}
      </MapView>
    </View>
  );
}

function placeOf({ hidden, position, distance }: RiderState, route: Route | null) {
  if (hidden) return null;
  return position ?? (route && positionAt(route, distance));
}

type PinLabel = { kind: StatusKind | 'lost' | 'riding' | 'off-route'; title: string; age: string };

function pinLabel(rider: RiderState, you: RiderState | undefined, now: number): PinLabel {
  // Someone who asked for help and then went quiet needs it more, not less.
  if (rider.status?.kind === 'help') {
    return { kind: 'help', title: statuses.help.label, age: formatAge(now - rider.status.since) };
  }
  if (hasLostSignal(rider, now)) return { kind: 'lost', title: 'No signal', age: formatAge(now - rider.seenAt) };
  if (rider.status) {
    const { kind, since } = rider.status;
    return { kind, title: statuses[kind].label, age: formatAge(now - since) };
  }
  if (rider.offRoute) return { kind: 'off-route', title: 'Off route', age: '' };
  // Without your own place on the route there is no gap to show.
  return { kind: 'riding', title: you && !you.offRoute ? gapLabel(rider.distance - you.distance) : rider.name, age: '' };
}

/** Something that never changes its looks and cannot be tapped. With a heading it turns with the map. */
function Spot({ place, anchor = { x: 0.5, y: 0.5 }, heading, children }: {
  place: Coordinate;
  anchor?: { x: number; y: number };
  heading?: number;
  children: ReactElement;
}) {
  const redraw = useRedraw('');
  return (
    <Marker
      coordinate={{ latitude: place.latitude, longitude: place.longitude }}
      anchor={anchor}
      flat={heading !== undefined}
      rotation={heading ?? 0}
      tappable={false}
      tracksViewChanges={redraw}
      zIndex={1}
    >
      {children}
    </Marker>
  );
}

function RiderPin({ place, name, label: { kind, title, age }, tint = color.muted, onPress }: {
  place: Coordinate;
  name: string;
  label: PinLabel;
  tint?: string;
  onPress: () => void;
}) {
  const redraw = useRedraw([name, kind, title, age, tint].join('|'));
  const urgent = kind === 'help';
  const lost = kind === 'lost';
  const status = kind === 'lost' || kind === 'riding' || kind === 'off-route' ? null : statuses[kind];
  return (
    <Marker
      coordinate={{ latitude: place.latitude, longitude: place.longitude }}
      // The pin sits at the left of a wide view so its label never shifts the position.
      anchor={{ x: pinWidth / 2 / markerWidth, y: 1 }}
      onPress={onPress}
      tracksViewChanges={redraw}
      zIndex={urgent ? 3 : 2}
    >
      <View style={styles.marker}>
        <View style={styles.pin}>
          <View style={[styles.pinHead, lost && styles.faded]}><Avatar name={name} tint={tint} size={32} /></View>
          <View style={styles.pinTip} />
          {status && (
            <View style={[styles.badge, urgent && styles.urgentBadge]}>
              <Icon name={status.icon} size={11} tint={urgent ? color.white : color.text} />
            </View>
          )}
        </View>
        <View style={styles.labels}>
          <View style={styles.labelBox}>
            <Text allowFontScaling={false} numberOfLines={1} style={[
              styles.label, (status || kind === 'off-route') && styles.statusLabel, urgent && styles.urgentLabel, lost && styles.lostLabel,
            ]}>
              {title}
            </Text>
            {age !== '' && <Text allowFontScaling={false} numberOfLines={1} style={styles.age}>{age}</Text>}
          </View>
        </View>
      </View>
    </Marker>
  );
}

const markerWidth = 160;
const markerHeight = 48;
const pinWidth = 40;
/** The icon has this much empty space under its tip. */
const pinGap = 4;
const pinSize = 44;

const styles = StyleSheet.create({
  pick: { width: pinSize, height: pinSize },
  here: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 3,
    borderColor: color.white,
    backgroundColor: color.blue,
  },
  you: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  marker: { width: markerWidth, height: markerHeight, flexDirection: 'row', gap: 5 },
  pin: { width: pinWidth, height: markerHeight, alignItems: 'center' },
  pinHead: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: color.white,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  faded: { opacity: 0.55 },
  pinTip: {
    width: 0,
    height: 0,
    marginTop: -3,
    borderLeftWidth: 7,
    borderRightWidth: 7,
    borderTopWidth: 11,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: color.white,
  },
  badge: {
    position: 'absolute',
    right: 0,
    bottom: 8,
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: color.white,
    backgroundColor: color.yellow,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  urgentBadge: { backgroundColor: color.red },
  labels: { flex: 1, height: 38, justifyContent: 'center', alignItems: 'flex-start' },
  // Google's map has names and icons everywhere, which made plain text hard to read.
  labelBox: { maxWidth: '100%', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 8, backgroundColor: 'rgba(255, 255, 255, 0.92)' },
  label: { color: color.text, fontSize: 14, fontWeight: '600' },
  statusLabel: { color: color.statusText },
  urgentLabel: { color: color.red },
  lostLabel: { color: color.muted },
  age: { color: color.text, fontSize: 12 },
});
