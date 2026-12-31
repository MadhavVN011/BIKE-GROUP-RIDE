import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import MapView, { Circle, Marker } from 'react-native-maps';
import type { Coordinate } from './group/groupRide';
import { Pill } from './group/ui';
import { boundsOf, regionOf } from './map/camera';
import { MapGlass } from './map/MapGlass';
import { MapLine } from './map/MapLine';
import { NightCover } from './map/NightCover';
import { PlaceMarker } from './map/PlaceMarker';
import { DestinationPin } from './map/DestinationPin';
import { mapStyle } from './map/style';
import { useRedraw } from './map/useRedraw';
import { formatElapsed, maximumAccuracyMeters, routeSegments, type RideStop, type TrackPoint } from './ride';
import { useLayout } from './layout';
import { themed, useColors, useIsDark } from './theme';
import type { RoughPlace } from './useRoughPlace';

/** While recording, only the points after the last full block are sent to the map again. */
const blockSize = 300;
const india: Coordinate = { latitude: 21, longitude: 78 };
const closeUp = 16;
const noPoints: TrackPoint[] = [];
/** New padding stops a camera move from the same moment, so let it reach the map first. */
const settleMs = 80;

export function RideMap({ points = noPoints, stops = [], recording = false, here = null, padding }: {
  points?: TrackPoint[];
  stops?: RideStop[];
  /** Follows you. Also for the map before a ride starts. */
  recording?: boolean;
  /** Where the phone roughly is, shown until there is a recorded point. */
  here?: RoughPlace | null;
  /** What covers the map. With this it fills the screen instead of being a picture on a page. */
  padding?: { top: number; bottom: number; left?: number };
}) {
  const styles = useStyles();
  const color = useColors();
  const dark = useIsDark();
  const map = useRef<MapView>(null);
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const { wide } = useLayout();
  const [following, setFollowing] = useState(true);
  const first = points[0];
  const last: TrackPoint | undefined = points[points.length - 1];
  const latest = last ?? here;
  const closedIn = useRef(latest !== null);
  const settled = recording ? Math.floor(points.length / blockSize) * blockSize : points.length;
  const settledLines = useMemo(() => linesOf(points.slice(0, settled)), [settled]);
  const newestLines = useMemo(() => linesOf(points.slice(Math.max(0, settled - 1))), [points, settled]);
  const [firstView] = useState(() => (
    recording
      ? { initialCamera: { center: latest ? placeOf(latest) : india, zoom: latest ? closeUp : 4, heading: 0, pitch: 0 } }
      : { initialRegion: regionOf(boundsOf(points), 1.35) }
  ));

  useEffect(() => {
    if (!ready || !recording || !following || !latest) return;
    // Keeps the zoom the rider chose, except when the map first finds them.
    const move = setTimeout(() => {
      map.current?.animateCamera({ center: placeOf(latest), ...!closedIn.current && { zoom: closeUp } }, { duration: 600 });
      closedIn.current = true;
    }, settleMs);
    return () => clearTimeout(move);
  }, [following, latest?.latitude, latest?.longitude, padding?.bottom, padding?.left, padding?.top, ready, recording]);
  const mapPadding = useMemo(() => ({ top: padding?.top ?? 0, right: 0, bottom: padding?.bottom ?? 0, left: padding?.left ?? 0 }), [padding?.bottom, padding?.left, padding?.top]);

  return (
    <View accessibilityLabel={points.length > 0 ? 'Recorded ride route' : 'Map around you'} style={padding ? StyleSheet.absoluteFill : [styles.frame, wide && styles.wideFrame]}>
      <MapView
        ref={map}
        {...firstView}
        style={StyleSheet.absoluteFill}
        mapPadding={mapPadding}
        customMapStyle={mapStyle(dark, padding !== undefined)}
        showsCompass={false}
        rotateEnabled={false}
        pitchEnabled={false}
        toolbarEnabled={false}
        poiClickEnabled={false}
        moveOnMarkerPress={false}
        // Only read when the map opens. It also sets the color of parts that have not loaded.
        userInterfaceStyle={dark ? 'dark' : 'light'}
        onMapReady={() => setReady(true)}
        onMapLoaded={() => setLoaded(true)}
        onRegionChangeStart={(_, { isGesture }) => {
          if (isGesture) setFollowing(false);
        }}
      >
        <MapLine lines={settledLines} />
        <MapLine lines={newestLines} />
        {!recording && points.length > 1 && (
          <PlaceMarker coordinate={first} label="Start" icon="play-arrow" fill={color.success} tint={color.white} />
        )}
        {stops.map((stop) => (
          <PlaceMarker key={stop.from} coordinate={stop} label={`Stopped for ${formatElapsed(stop.from, stop.to)}`} icon="pause" />
        ))}
        {recording && !last && here && (here.accuracy ?? 0) > maximumAccuracyMeters && (
          <Circle center={placeOf(here)} radius={here.accuracy ?? 0} strokeWidth={1} strokeColor="rgba(26, 111, 227, 0.4)" fillColor="rgba(26, 111, 227, 0.12)" />
        )}
        {recording ? latest && <LatestPlace place={latest} /> : last && (
          <DestinationPin coordinate={last} label="Finish" />
        )}
      </MapView>
      <MapGlass />
      {dark && <NightCover loaded={loaded} />}
      {recording && !following && latest && (
        // Above Google's logo, which has to stay visible.
        <View style={[styles.recenter, { bottom: (padding?.bottom ?? 0) + 36, left: (padding?.left ?? 0) + 14 }]}>
          <Pill icon="navigation" label="Re-center" onPress={() => setFollowing(true)} />
        </View>
      )}
    </View>
  );
}

function LatestPlace({ place }: { place: Coordinate }) {
  const styles = useStyles();
  const redraw = useRedraw('');
  return (
    <Marker coordinate={placeOf(place)} anchor={{ x: 0.5, y: 0.5 }} tappable={false} tracksViewChanges={redraw}>
      <View style={styles.latest} />
    </Marker>
  );
}

function placeOf({ latitude, longitude }: Coordinate) {
  return { latitude, longitude };
}

function linesOf(points: TrackPoint[]) {
  return routeSegments(points).filter((segment) => segment.length > 1);
}

const useStyles = themed((color) => ({
  frame: {
    aspectRatio: 1.22,
    minHeight: 225,
    maxHeight: 410,
    borderRadius: 20,
    backgroundColor: color.tile,
    overflow: 'hidden',
  },
  latest: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 3,
    borderColor: color.white,
    backgroundColor: color.blue,
  },
  /** Low enough to scroll past on a phone held sideways. */
  wideFrame: { aspectRatio: undefined, height: 230 },
  recenter: {
    position: 'absolute',
  },
}));
