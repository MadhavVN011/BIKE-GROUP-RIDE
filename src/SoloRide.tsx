import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { recorder as rideStore } from './backgroundLocation';
import type { Upcoming } from './group/PlanRide';
import { Pill, RoundButton, Row } from './group/ui';
import { rideToGpx } from './plan/gpx';
import { shareGpx } from './plan/planFiles';
import { formatDistance, formatElapsed, formatSpeed, isStandingStill, rideStats, type Ride } from './ride';
import { RideMap } from './RideMap';
import { color } from './theme';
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
  const ride = recorder.review ?? recorder.current;
  const reviewing = recorder.review !== null;
  const recording = recorder.current !== null;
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

  return (
    <View style={styles.app}>
      <View style={styles.header}>
        {!ride && <RoundButton icon="arrow-back" label="Back" onPress={onBack} />}
        <Text accessibilityRole="header" style={styles.brand}>{reviewing ? 'Your ride' : 'Solo ride'}</Text>
        {ride && !reviewing && (
          <RecordingStatus ride={ride} status={recorder.status} />
        )}
      </View>
      <ScrollView
        key={reviewing ? 'review' : ride ? 'recording' : 'home'}
        keyboardShouldPersistTaps="handled"
        style={styles.scroll}
        contentContainerStyle={styles.content}
      >
        {upcoming && !reviewing && (
          <Row icon="event" title={upcoming.name} detail={upcoming.detail} onPress={upcoming.onOpen} />
        )}
        {recorder.loading && <ActivityIndicator color={color.blue} accessibilityLabel="Loading rides" />}
        {recorder.message && (
          <Text accessibilityLiveRegion="polite" style={styles.message}>{recorder.message}</Text>
        )}
        {recorder.review ? (
          <RideReview key={recorder.review.id} ride={recorder.review} recorder={recorder} />
        ) : recorder.current && (
          <>
            <View style={styles.heading}>
              <Text accessibilityRole="header" style={styles.title}>{recorder.current.name ?? 'Your ride'}</Text>
              <Text style={styles.muted}>{rideDate.format(recorder.current.startedAt)}</Text>
            </View>
            <RideMap key={recorder.current.id} points={recorder.current.points} here={here} recording />
            {recorder.tracking && recorder.current.points.length === 0 && (
              <Text style={styles.muted}>Your route starts once GPS is accurate. Under open sky that is usually quick; indoors it may not happen.</Text>
            )}
            <RecordingMetrics ride={recorder.current} />
            <Text style={styles.muted}>
              {recorder.tracking
                ? 'You can lock your phone. Recording continues until you finish the ride.'
                : 'Your route is not being recorded.'}
            </Text>
          </>
        )}
        {!ride && recorder.ready && (
          <>
            <RideMap here={here} recording />
            <View style={styles.intro}>
              <Text style={styles.description}>Record your route, distance, and time. Rides are saved on this phone.</Text>
              <Action label="Start ride" disabled={recorder.busy} onPress={recorder.recordRide} />
            </View>
            {recorder.savedRides.length > 0 && (
              <View style={styles.history}>
                <Text accessibilityRole="header" style={styles.sectionTitle}>Saved rides</Text>
                {recorder.savedRides.map((saved) => (
                  <Pressable
                    key={saved.id}
                    accessibilityRole="button"
                    disabled={recorder.busy}
                    onPress={() => void recorder.reviewRide(saved.id)}
                    style={({ pressed }) => [styles.savedRide, pressed && styles.pressed]}
                  >
                    <Text style={styles.savedName}>{saved.name ?? rideDate.format(saved.startedAt)}</Text>
                    <Text style={styles.muted}>
                      {saved.name && `${rideDate.format(saved.startedAt)} · `}
                      {formatDistance(saved.distanceMeters)} · {formatElapsed(saved.startedAt, saved.endedAt ?? saved.startedAt)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
          </>
        )}
        {!recorder.ready && !recorder.loading && <Action label="Try again" onPress={recorder.loadLocalRides} />}
      </ScrollView>
      {ride && (
        <View style={styles.footer}>
          {reviewing ? (
            <Action label="Done" onPress={recorder.closeReview} />
          ) : (
            <>
              {!recorder.tracking && (
                <Action label="Resume recording" disabled={recorder.busy} onPress={recorder.recordRide} />
              )}
              <Action
                label={recorder.busy ? 'Please wait' : 'Finish ride'}
                secondary={!recorder.tracking}
                disabled={recorder.busy}
                onPress={recorder.endRide}
              />
            </>
          )}
        </View>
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

function RecordingStatus({ ride, status }: { ride: Ride; status: string }) {
  const now = useClock();
  const paused = status === 'Recording' && isStandingStill(ride.points, now);
  return (
    <Text accessibilityLiveRegion="polite" style={[styles.status, paused && styles.paused]}>{paused ? 'Paused' : status}</Text>
  );
}

function RecordingMetrics({ ride }: { ride: Ride }) {
  const now = useClock();
  const { movingMs } = useMemo(() => rideStats(ride), [ride]);
  return (
    <View style={styles.metrics}>
      <Metric label="Distance" value={formatDistance(ride.distanceMeters)} />
      <Metric label="Moving time" value={formatElapsed(0, movingMs)} />
      <Metric label="Elapsed time" value={formatElapsed(ride.startedAt, now)} />
    </View>
  );
}

function RideReview({ ride, recorder }: { ride: Ride; recorder: ReturnType<typeof useRideRecorder> }) {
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
        <RoundButton icon="delete-outline" label="Delete ride" tint={color.red} onPress={confirmRemove} />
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
  return <View style={styles.mapPlaceholder}><Text style={styles.placeholderText}>{text}</Text></View>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.metric}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={styles.metricValue}>{value}</Text>
    </View>
  );
}

function Action({
  label,
  disabled = false,
  secondary = false,
  onPress,
}: {
  label: string;
  disabled?: boolean;
  secondary?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        secondary && styles.secondaryAction,
        (pressed || disabled) && styles.pressed,
      ]}
    >
      <Text style={[styles.actionLabel, secondary && styles.secondaryLabel]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  app: { flex: 1, backgroundColor: color.background, alignSelf: 'center', width: '100%', maxWidth: 560 },
  header: {
    paddingHorizontal: 22,
    paddingVertical: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: color.border,
  },
  brand: { color: color.text, fontSize: 19, fontWeight: '700' },
  status: { marginLeft: 'auto', color: color.green, fontSize: 14, fontWeight: '700' },
  paused: { color: color.statusText },
  scroll: { flex: 1 },
  content: { padding: 22, gap: 18 },
  intro: {
    gap: 16,
    backgroundColor: color.field,
    borderColor: color.border,
    borderWidth: 1,
    padding: 22,
    borderRadius: 20,
  },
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
  description: { color: color.muted, fontSize: 16, lineHeight: 24 },
  muted: { color: color.muted, fontSize: 14, lineHeight: 20 },
  message: { color: color.warning, lineHeight: 21 },
  history: { gap: 11 },
  sectionTitle: { color: color.text, fontSize: 19, fontWeight: '700' },
  savedRide: {
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 13,
    backgroundColor: color.field,
    gap: 4,
  },
  savedName: { color: color.text, fontSize: 15, fontWeight: '700' },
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
  metric: {
    flex: 1,
    minWidth: 125,
    padding: 14,
    borderRadius: 14,
    gap: 7,
    backgroundColor: color.field,
  },
  metricValue: { color: color.text, fontSize: 26, fontWeight: '800', fontVariant: ['tabular-nums'] },
  footer: { paddingHorizontal: 22, paddingTop: 10, paddingBottom: 12, gap: 8 },
  action: {
    backgroundColor: color.blue,
    borderRadius: 26,
    minHeight: 52,
    padding: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  actionLabel: { color: color.white, fontSize: 16, fontWeight: '500', textAlign: 'center' },
  secondaryAction: { backgroundColor: color.field, borderColor: color.border, borderWidth: 1 },
  secondaryLabel: { color: color.text },
  pressed: { opacity: 0.65 },
});
