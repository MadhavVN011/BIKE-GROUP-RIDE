import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import MapView, { Circle, Marker } from 'react-native-maps';
import type { Coordinate } from './group/groupRide';
import { boundsOf, regionOf } from './map/camera';
import { MapLine } from './map/MapLine';
import { PlaceMarker } from './map/PlaceMarker';
import { useRedraw } from './map/useRedraw';
import { formatElapsed, maximumAccuracyMeters, routeSegments, type RideStop, type TrackPoint } from './ride';
import { color } from './theme';
import type { RoughPlace } from './useRoughPlace';

/** While recording, only the points after the last full block are sent to the map again. */
const blockSize = 300;
const india: Coordinate = { latitude: 21, longitude: 78 };
const closeUp = 16;
const noPoints: TrackPoint[] = [];

export function RideMap({ points = noPoints, stops = [], recording = false, here = null }: {
  points?: TrackPoint[];
  stops?: RideStop[];
  /** Follows you. Also for the map before a ride starts. */
  recording?: boolean;
  /** Where the phone roughly is, shown until there is a recorded point. */
  here?: RoughPlace | null;
}) {
  const map = useRef<MapView>(null);
  const [ready, setReady] = useState(false);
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
    map.current?.animateCamera({ center: placeOf(latest), ...!closedIn.current && { zoom: closeUp } }, { duration: 1000 });
    closedIn.current = true;
  }, [following, latest?.latitude, latest?.longitude, ready, recording]);

  return (
    <View accessibilityLabel={points.length > 0 ? 'Recorded ride route' : 'Map around you'} style={styles.frame}>
      <MapView
        ref={map}
        {...firstView}
        style={StyleSheet.absoluteFill}
        rotateEnabled={false}
        pitchEnabled={false}
        toolbarEnabled={false}
        poiClickEnabled={false}
        moveOnMarkerPress={false}
        onMapReady={() => setReady(true)}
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
          <PlaceMarker coordinate={last} label="Finish" icon="flag" fill={color.red} tint={color.white} />
        )}
      </MapView>
      {recording && !following && latest && (
        <Pressable accessibilityRole="button" onPress={() => setFollowing(true)} style={styles.recenter}>
          <Text style={styles.recenterText}>Re-center</Text>
        </Pressable>
      )}
    </View>
  );
}

function LatestPlace({ place }: { place: Coordinate }) {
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

const styles = StyleSheet.create({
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
  recenter: {
    position: 'absolute',
    right: 12,
    top: 12,
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: 12,
    paddingHorizontal: 15,
    backgroundColor: color.white,
  },
  recenterText: { color: color.blue, fontWeight: '700' },
});
