import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLayout } from './layout';
import { recorder as rideStore } from './backgroundLocation';
import type { Upcoming } from './group/PlanRide';
import { Icon, Pill, Problem, RoundButton, Row, Sheet, SheetTitle, useText } from './group/ui';
import { rideToGpx } from './plan/gpx';
import { shareGpx } from './plan/planFiles';
import { formatDistance, formatElapsed, formatSpeed, isStandingStill, rideStats, type Ride } from './ride';
import { RideMap } from './RideMap';
import { themed, useColors } from './theme';
import { useRoughPlace } from './useRoughPlace';
import type { useRideRecorder } from './useRideRecorder';

const rideDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function SoloRide({ recorder, upcoming, onBack }: {
  recorder: ReturnType<typeof useRideRecorder>;
  /** The group ride this phone is in that has not started yet. Recording leaves no other way to it. */
  upcoming: Upcoming | null;
  onBack: () => void;
}) {
  const styles = useStyles();
  const text = useText();
  const color = useColors();
  const reviewing = recorder.review !== null;
  const recording = recorder.current !== null;
  const { wide, column, mapLeft, insets: { top, bottom } } = useLayout();
  const [sheetHeight, setSheetHeight] = useState(240);
  const [bannerHeight, setBannerHeight] = useState(84);
  const here = useRoughPlace(!reviewing && !recorder.current?.points.length, recorder.tracking);

  useEffect(() => {
    // While recording, Back leaves the app as usual and the ride carries on.
    if (recording && !reviewing) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (reviewing) recorder.closeReview();
      else onBack();
      return true;
    });
    return () => listener.remove();
  }, [recording, reviewing]);

  if (recorder.review) {
    return (
      <SafeAreaView style={styles.page}>
        <View style={styles.header}>
          <RoundButton icon="arrow-back" label="Back" style={styles.plain} onPress={recorder.closeReview} />
          <Text accessibilityRole="header" style={text.title}>Your ride</Text>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" style={styles.fill} contentContainerStyle={styles.content}>
          <Problem>{recorder.message}</Problem>
          <RideReview key={recorder.review.id} ride={recorder.review} recorder={recorder} />
        </ScrollView>
        <View style={styles.footer}><Pill primary grow label="Done" onPress={recorder.closeReview} /></View>
      </SafeAreaView>
    );
  }

  const { current } = recorder;
  return (
    <View style={styles.screen}>
      <RideMap
        key={current?.id ?? 'before'}
        points={current?.points}
        here={here}
        recording
        padding={wide ? { top, bottom: 0, left: mapLeft } : { top: top + (current ? bannerHeight + 16 : 64), bottom: sheetHeight }}
      />
      {current ? (
        <View style={[styles.top, { top: top + 8 }, column]}>
          <RecordingBanner ride={current} recorder={recorder} onHeight={setBannerHeight} />
          {upcoming && (
            <View style={styles.card}><Row icon="event" title={upcoming.name} detail={upcoming.detail} onPress={upcoming.onOpen} /></View>
          )}
        </View>
      ) : (
        <View pointerEvents="box-none" style={[styles.top, { top: top + 8 }, column]}><RoundButton raised icon="arrow-back" label="Back" onPress={onBack} /></View>
      )}
      {current ? (
        <View style={[styles.bar, column, { paddingBottom: bottom + 12 }]} onLayout={({ nativeEvent }) => setSheetHeight(nativeEvent.layout.height)}>
          <Problem>{recorder.message}</Problem>
          <View style={styles.row}>
            <RecordingTimes ride={current} />
            {!recorder.tracking && <Pill label="Resume" disabled={recorder.busy} onPress={() => void recorder.recordRide()} />}
            <Pill primary label={recorder.busy ? 'Wait…' : 'Finish'} disabled={recorder.busy} onPress={() => void recorder.endRide()} />
          </View>
        </View>
      ) : (
        <Sheet
          style={styles.startSheet}
          onHeight={setSheetHeight}
          footer={recorder.ready
            ? <Pill primary grow icon="navigation" label="Start ride" disabled={recorder.busy} onPress={() => void recorder.recordRide()} />
            : !recorder.loading && <Pill primary grow label="Try again" onPress={() => void recorder.loadLocalRides()} />}
        >
          <SheetTitle title="Solo ride" />
          <Text style={text.body}>Records your route, distance and time, also with the phone locked. Rides stay on this phone.</Text>
          <Problem>{recorder.message}</Problem>
          {recorder.loading && <ActivityIndicator color={color.link} accessibilityLabel="Loading rides" />}
          {upcoming && <Row icon="event" title={upcoming.name} detail={upcoming.detail} onPress={upcoming.onOpen} />}
          {recorder.ready && recorder.savedRides.map((saved) => (
            <Row
              key={saved.id}
              icon="two-wheeler"
              title={saved.name ?? rideDate.format(saved.startedAt)}
              detail={[
                saved.name && rideDate.format(saved.startedAt),
                formatDistance(saved.distanceMeters),
                formatElapsed(saved.startedAt, saved.endedAt ?? saved.startedAt),
              ].filter(Boolean).join(' · ')}
              onPress={() => {
                if (!recorder.busy) void recorder.reviewRide(saved.id);
              }}
            />
          ))}
        </Sheet>
      )}
    </View>
  );
}

function useClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const ticker = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(ticker);
  }, []);
  return now;
}

function RecordingBanner({ ride, recorder, onHeight }: {
  ride: Ride;
  recorder: ReturnType<typeof useRideRecorder>;
  onHeight: (height: number) => void;
}) {
  const styles = useStyles();
  const color = useColors();
  const now = useClock();
  const recording = recorder.status === 'Recording';
  const [title, detail] = !recorder.tracking ? ['Recording stopped', 'Your route is not being recorded']
    : !recording || ride.points.length === 0 ? ['Finding your exact place', 'Your route starts once GPS is accurate, usually under open sky']
      : isStandingStill(ride.points, now) ? ['Paused', 'Carries on when you move']
        : [ride.name ?? 'Recording your ride', 'You can lock your phone'];
  const good = recorder.tracking && recording && ride.points.length > 0;
  return (
    <View
      accessibilityLiveRegion="polite"
      onLayout={({ nativeEvent }) => onHeight(nativeEvent.layout.height)}
      style={[styles.banner, !good && styles.warning]}
    >
      <Icon name={good ? 'two-wheeler' : recorder.tracking ? 'gps-not-fixed' : 'gps-off'} size={32} tint={good ? color.white : color.onYellow} />
      <View style={styles.fill}>
        <Text numberOfLines={2} style={[styles.bannerTitle, !good && styles.dark]}>{title}</Text>
        <Text style={[styles.bannerText, !good && styles.dark]}>{detail}</Text>
      </View>
    </View>
  );
}

function RecordingTimes({ ride }: { ride: Ride }) {
  const styles = useStyles();
  const text = useText();
  const now = useClock();
  const { movingMs } = useMemo(() => rideStats(ride), [ride]);
  return (
    <View style={styles.fill}>
      <Text style={styles.distance}>{formatDistance(ride.distanceMeters)}</Text>
      <Text accessibilityLabel={`${formatElapsed(ride.startedAt, now)} in total, ${formatElapsed(0, movingMs)} moving`} style={text.body}>
        {formatElapsed(ride.startedAt, now)} · {formatElapsed(0, movingMs)} moving
      </Text>
    </View>
  );
}

function RideReview({ ride, recorder }: { ride: Ride; recorder: ReturnType<typeof useRideRecorder> }) {
  const styles = useStyles();
  const color = useColors();
  const [newName, setNewName] = useState<string | null>(null);
  const stats = useMemo(() => rideStats(ride), [ride]);
  const endedAt = ride.endedAt ?? ride.startedAt;

  async function rename(name: string) {
    try {
      await rideStore.rename(ride.id, name);
      setNewName(null);
      await recorder.reviewRide(ride.id);
    } catch {
      Alert.alert('Could not rename this ride', 'Try again.');
    }
  }

  async function remove() {
    try {
      await rideStore.remove(ride.id);
      recorder.closeReview();
      await recorder.loadLocalRides();
    } catch {
      Alert.alert('Could not delete this ride', 'Try again.');
    }
  }

  function confirmRemove() {
    Alert.alert('Delete this ride?', 'Its route and times are removed from this phone. You cannot undo this.', [
      { text: 'Keep', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void remove() },
    ]);
  }

  function share() {
    shareGpx(rideToGpx(ride), ride.name ?? `Ride ${rideDate.format(ride.startedAt)}`)
      .catch(() => Alert.alert('Could not share the GPX file', 'Try again.'));
  }

  return (
    <>
      {newName === null ? (
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={styles.title}>{ride.name ?? 'Ride summary'}</Text>
          <Text style={styles.muted}>{rideDate.format(ride.startedAt)}</Text>
        </View>
      ) : (
        <View style={styles.row}>
          <TextInput
            autoFocus
            accessibilityLabel="Ride name"
            placeholder="Ride name"
            placeholderTextColor={color.muted}
            maxLength={60}
            returnKeyType="done"
            value={newName}
            onChangeText={setNewName}
            onSubmitEditing={() => void rename(newName)}
            style={styles.nameInput}
          />
          <Pill primary label="Save" onPress={() => void rename(newName)} />
        </View>
      )}
      {ride.points.length > 0
        ? <RideMap points={ride.points} stops={stats.stops} />
        : <EmptyMap text="No GPS points were recorded." />}
      <View style={styles.metrics}>
        <Metric label="Distance" value={formatDistance(ride.distanceMeters)} />
        <Metric label="Stops" value={String(stats.stops.length)} />
        <Metric label="Moving time" value={formatElapsed(0, stats.movingMs)} />
        <Metric label="Elapsed time" value={formatElapsed(ride.startedAt, endedAt)} />
        <Metric label="Average speed" value={formatSpeed(stats.averageSpeed)} />
        <Metric label="Top speed" value={formatSpeed(stats.topSpeed)} />
      </View>
      {stats.gaps.length > 0 && <Text style={styles.muted}>{gapNote(stats.gaps)}</Text>}
      <View style={styles.row}>
        {ride.points.length > 0 && <Pill grow icon="share" label="Share GPX" onPress={share} />}
        <RoundButton icon="edit" label="Rename ride" onPress={() => setNewName(ride.name ?? '')} />
        <RoundButton icon="delete-outline" label="Delete ride" tint={color.danger} onPress={confirmRemove} />
      </View>
    </>
  );
}

function gapNote(gaps: { from: number; to: number; meters: number }[]) {
  const time = gaps.reduce((total, { from, to }) => total + to - from, 0);
  const meters = gaps.reduce((total, gap) => total + gap.meters, 0);
  return `GPS was lost for ${formatElapsed(0, time)}. At least ${formatDistance(meters)} is not counted in the distance.`;
}

function EmptyMap({ text }: { text: string }) {
  const styles = useStyles();
  return <View style={styles.mapPlaceholder}><Text style={styles.placeholderText}>{text}</Text></View>;
}

function Metric({ label, value }: { label: string; value: string }) {
  const styles = useStyles();
  return (
    <View style={styles.metric}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={styles.metricValue}>{value}</Text>
    </View>
  );
}

const useStyles = themed((color) => ({
  page: { flex: 1, backgroundColor: color.background },
  screen: { flex: 1, backgroundColor: color.tile },
  fill: { flex: 1 },
  plain: { borderWidth: 0, backgroundColor: 'transparent' },
  header: { paddingHorizontal: 8, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 4 },
  top: { position: 'absolute', left: 8, right: 8, gap: 8 },
  banner: {
    minHeight: 84,
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: color.green,
    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.25)',
  },
  warning: { backgroundColor: color.yellow },
  bannerTitle: { color: color.white, fontSize: 22, fontWeight: '500' },
  bannerText: { color: color.white, fontSize: 15, marginTop: 2 },
  dark: { color: color.onYellow },
  card: { paddingHorizontal: 12, borderRadius: 14, overflow: 'hidden', backgroundColor: color.raised },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 14,
    paddingHorizontal: 18,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    backgroundColor: color.background,
    boxShadow: '0 -2px 10px rgba(0, 0, 0, 0.18)',
  },
  distance: { color: color.goText, fontSize: 21, fontWeight: '500' },
  startSheet: { maxHeight: '52%' },
  content: { paddingHorizontal: 18, paddingBottom: 18, gap: 18 },
  heading: { gap: 5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  nameInput: {
    flex: 1,
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: 13,
    backgroundColor: color.field,
    color: color.text,
    fontSize: 18,
  },
  title: { color: color.text, fontSize: 26, fontWeight: '600' },
  muted: { color: color.muted, fontSize: 14, lineHeight: 20 },
  mapPlaceholder: {
    minHeight: 160,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.field,
    padding: 16,
  },
  placeholderText: { color: color.muted, textAlign: 'center' },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  metric: { flex: 1, minWidth: 125, padding: 14, borderRadius: 14, gap: 7, backgroundColor: color.field },
  metricValue: { color: color.text, fontSize: 24, fontWeight: '500', fontVariant: ['tabular-nums'] },
  footer: { flexDirection: 'row', paddingHorizontal: 18, paddingTop: 10, paddingBottom: 12 },
}));
