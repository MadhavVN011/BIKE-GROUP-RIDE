import { useEffect, useMemo, useRef, useState, type ComponentRef, type Dispatch, type SetStateAction } from 'react';
import {
  ActivityIndicator, Alert, BackHandler, Image, Keyboard, KeyboardAvoidingView, Pressable, ScrollView, Text, TextInput, View,
} from 'react-native';
import * as Location from 'expo-location';
import { useLayout } from '../layout';
import { matchToRoute } from '../live/track';
import { limits, type PlanStop, type RidePlan } from '../live/protocol';
import { planToGpx } from '../plan/gpx';
import { emptyDraft, placesOf, startOf, type Draft } from '../plan/draft';
import { describePlace, searchPlaces, type Place } from '../plan/places';
import { importRouteFile, shareGpx } from '../plan/planFiles';
import { plans, type SavedPlan } from '../plan/plans';
import { googleMapsUrl, meetingTime } from '../plan/planText';
import { findRoute } from '../plan/routing';
import { themed, useColors } from '../theme';
import { formatDuration, measureRoute, positionAt, type Coordinate, type RouteData } from './groupRide';
import { GroupMap } from './GroupMap';
import { MeetTime } from './MeetTime';
import { stopKindOf } from '../plan/nearby';
import { nearbyPlaces, type NearbyChoice } from './nearby';
import { NearbyList } from './NearbyList';
import { openUrl } from './openUrl';
import { PullSheet } from './PullSheet';
import sampleRoutes from './routes.json';
import { Chip, Field, Icon, Pill, Problem, RoundButton, Row, Sheet, SheetTitle, stopKinds, useText } from './ui';

/** What the next chosen place is for. */
type Searching = 'destination' | 'start' | PlanStop['kind'];

const typicalSpeed = 13;

type Planning = {
  draft: Draft;
  onDraft: Dispatch<SetStateAction<Draft>>;
  busy: boolean;
  problem: string | null;
};

export type Upcoming = { name: string; detail: string; onOpen: () => void };

type NewRide = {
  changing?: undefined;
  serverReady: boolean;
  /** The ride this phone is in that has not started yet. */
  upcoming: Upcoming | null;
  onCreate: (plan: RidePlan) => void;
  onJoin: () => void;
  onSolo: () => void;
  onDemo: (plan: RidePlan) => void;
  onProfile: () => void;
};

type ChangedRide = {
  /** The ride as the others know it. */
  changing: { before: Draft; onSave: (plan: RidePlan) => void; onCancel: () => void };
};

/** Plans a new ride, or changes the one this captain has already shared. */
export function PlanRide({ draft, onDraft, busy, problem, ...mode }: Planning & (NewRide | ChangedRide)) {
  const styles = useStyles();
  const text = useText();
  const color = useColors();
  const { changing } = mode;
  const { wide, column, mapLeft, insets: { top, bottom, right } } = useLayout();
  const { step, start, destination, vias, avoidHighways, avoidTolls, route, savedId } = draft;
  const [searching, setSearching] = useState<Searching | null>(null);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<NearbyChoice | null>(null);
  const here = useHere();
  const [routing, setRouting] = useState(false);
  const [locating, setLocating] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedPlan[]>([]);
  const [sheetHeight, setSheetHeight] = useState(300);
  const [recenter, setRecenter] = useState(0);
  /** The list on the first screen. It starts closed, so the map shows. */
  const [listOpen, setListOpen] = useState(false);
  const measured = useMemo(() => route && measureRoute(route), [route]);
  // A fuel or food stop is wanted along the way, not near where the ride is being planned.
  const middle = useMemo(() => measured && positionAt(measured, measured.meters / 2), [measured]);
  const search = usePlaceSearch(query, searching && searching !== 'destination' && searching !== 'start' ? middle : null);
  const searchInput = useRef<ComponentRef<typeof TextInput>>(null);
  const latestStart = useRef(0);
  const latestPress = useRef(0);
  const typing = query.trim().length > 0;
  /** The kind of place to list: chosen at the top, or because a stop of that kind is wanted. */
  const looking = typing ? null : picked ?? nearbyPlaces.find(({ kind }) => kind === searching) ?? null;
  const busyFinding = typing || searching !== null || looking !== null;
  const plan: RidePlan | null = route && {
    name: draft.name, meetAt: draft.meetAt, meetPlace: draft.meetPlace ?? route.start.slice(0, limits.name), route, stops: draft.stops,
  };

  const change = (changes: Partial<Draft>) => onDraft((current) => ({ ...current, ...changes }));

  function refreshSaved() {
    plans.list().then(setSaved, () => setTrouble('Could not open saved plans on this phone.'));
  }
  useEffect(refreshSaved, []);

  const wanted = start && destination && JSON.stringify([
    [start, ...vias.map(({ place }) => place), destination].map(({ latitude, longitude }) => [latitude, longitude]),
    avoidHighways, avoidTolls, start.name, destination.name,
  ]);

  useEffect(() => {
    if (!wanted || !start || !destination || wanted === draft.routedFor) return;
    const request = new AbortController();
    setRouting(true);
    setTrouble(null);
    findRoute({
      places: [start, ...vias.map(({ place }) => place), destination],
      avoidHighways,
      avoidTolls,
      signal: request.signal,
    }).then((found) => {
      if (request.signal.aborted) return;
      change({
        route: found.route,
        routedFor: wanted,
        stops: vias.map(({ place, kind }, index) => ({
          id: place.id, label: place.name, kind, distance: found.viaDistances[index],
        })),
      });
      setRouting(false);
    }, (error: Error) => {
      if (request.signal.aborted) return;
      // The old route no longer matches the choices. They all stay, so each can be changed or tried again.
      change({ route: null, routedFor: null, step: 'place' });
      setTrouble(error.message);
      setRouting(false);
    });
    return () => {
      request.abort();
      setRouting(false);
    };
  }, [wanted, attempt]);

  useEffect(() => {
    // The list of places comes first where there is one, and the keyboard would hide it.
    if (searching && searching !== 'fuel' && searching !== 'food') searchInput.current?.focus();
  }, [searching]);

  /** Forgets the plan, or for a ride that exists, goes back to its route. */
  function reset() {
    latestStart.current += 1;
    onDraft(({ name, meetAt, meetPlace }) => changing ? { ...changing.before, name, meetAt, meetPlace } : emptyDraft);
    setSearching(null);
    setPicked(null);
    setQuery('');
    setLocating(false);
    setTrouble(null);
    setNotice(null);
    refreshSaved();
  }

  function goBack() {
    if (searching || picked) stopSearching();
    else if (changing) {
      if (step === 'create') confirmCancel(changing);
      else if (plan) change({ step: 'create' });
      else reset();
    } else if (step === 'create') change({ step: 'place' });
    else reset();
  }

  function confirmCancel({ before, onCancel }: ChangedRide['changing']) {
    const choices = (from: Draft) => JSON.stringify({ ...from, step: null });
    if (choices(draft) === choices(before)) {
      onCancel();
      return;
    }
    Alert.alert('Discard your changes?', 'The ride stays as it was.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: onCancel },
    ]);
  }

  useEffect(() => {
    const exploring = step === 'explore' && !busyFinding;
    if (exploring && !listOpen) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (exploring) setListOpen(false);
      else goBack();
      return true;
    });
    return () => listener.remove();
  });

  function stopSearching() {
    Keyboard.dismiss();
    setPicked(null);
    setSearching(null);
    setQuery('');
  }

  async function choose(place: Place, purpose: Searching = searching ?? 'destination') {
    stopSearching();
    setNotice(null);
    setTrouble(null);
    if (purpose === 'start') {
      // Wins over a location that is still being looked up.
      latestStart.current += 1;
      setLocating(false);
      change({ start: place });
    } else if (purpose !== 'destination') {
      addStop(place, purpose);
    } else {
      const pick = ++latestStart.current;
      // A shared ride keeps its start, name and meeting time when only the destination changes.
      const from = start ?? (changing && route ? startOf(route) : null);
      const { name, meetAt, meetPlace } = changing ? draft : emptyDraft;
      onDraft({ ...emptyDraft, step: 'place', name, meetAt, meetPlace, destination: place, start: from, avoidHighways, avoidTolls });
      if (from) return;
      setLocating(true);
      const found = await here.locate();
      if (pick !== latestStart.current) return;
      setLocating(false);
      if (found) change({ start: found });
      else setTrouble('Your location is not available. Choose where the ride starts.');
    }
  }

  /** The same place can be a stop twice, for example on the way out and back. */
  function unusedId(id: string) {
    const used = new Set([...vias.map(({ place }) => place.id), ...draft.stops.map((stop) => stop.id)]);
    let unused = id;
    for (let copy = 2; used.has(unused); copy += 1) unused = `${id}-${copy}`;
    return unused;
  }

  function addStop(place: Place, kind: PlanStop['kind']) {
    if ((destination ? vias : draft.stops).length >= limits.stops) {
      setTrouble(`A ride can have up to ${limits.stops} stops.`);
      return;
    }
    if (destination) {
      // Put it where it adds least: after the stops that come earlier on the current route.
      const via = { place: { ...place, id: unusedId(place.id) }, kind };
      const along = (other: Place) => measured ? matchToRoute(measured, other, null).distance : 0;
      const at = along(place);
      const next = vias.findIndex((other) => along(other.place) > at);
      const index = next === -1 ? vias.length : next;
      change({ vias: [...vias.slice(0, index), via, ...vias.slice(index)] });
      return;
    }
    if (!measured) return;
    // This route is fixed, so a stop has to be close to it.
    const { distance, away } = matchToRoute(measured, place, null);
    const stop = { id: unusedId(place.id), label: place.name, kind, distance };
    if (away > 1000 && route) {
      Alert.alert(`${place.name} is ${(away / 1000).toFixed(1)} km away from this route`, 'A new route can go there. It may use other roads than this one.', [
        { text: 'Keep this route', style: 'cancel' },
        {
          text: 'Find a new route',
          onPress: () => {
            const places = placesOf(route, draft.stops);
            const next = draft.stops.findIndex((other) => other.distance > distance);
            const vias = [...places.vias];
            vias.splice(next === -1 ? vias.length : next, 0, { place: { ...place, id: stop.id }, kind });
            change({ ...places, vias });
          },
        },
      ]);
      return;
    }
    change({ stops: [...draft.stops, stop].sort((a, b) => a.distance - b.distance) });
  }

  function removeStop(id: string) {
    if (destination) change({ vias: vias.filter(({ place }) => place.id !== id) });
    else change({ stops: draft.stops.filter((stop) => stop.id !== id) });
  }

  function openPlan({ name, meetAt, meetPlace, route: opened, stops }: RidePlan, id: string | null = null) {
    latestStart.current += 1;
    Keyboard.dismiss();
    setSearching(null);
    setQuery('');
    setLocating(false);
    setTrouble(null);
    setNotice(null);
    onDraft({
      ...emptyDraft,
      step: 'place',
      name,
      // Last month's ride can be planned again, but not for last month.
      meetAt: meetAt && meetAt > Date.now() ? meetAt : null,
      meetPlace: meetPlace || null,
      route: opened,
      stops,
      savedId: id,
    });
  }

  async function openFile() {
    setTrouble(null);
    try {
      const imported = await importRouteFile();
      if (imported) openPlan(imported);
    } catch (error) {
      setTrouble((error as Error).message);
    }
  }

  async function save() {
    if (!plan) return;
    try {
      change({ savedId: await plans.save({ ...plan, name: plan.name.trim() }, savedId) });
      setNotice('Saved on this phone. You can open it without a signal.');
    } catch {
      setTrouble('Could not save the plan on this phone. Try again.');
    }
  }

  function confirmDelete(id: string, name: string) {
    Alert.alert('Delete this plan?', name, [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => plans.remove(id).then(refreshSaved, () => setTrouble('Could not delete the plan. Try again.')),
      },
    ]);
  }

  async function longPress(coordinate: Coordinate) {
    const pick = ++latestPress.current;
    const found = await describePlace(coordinate).catch(() => null);
    if (pick !== latestPress.current) return;
    const place = found ?? {
      id: `${coordinate.latitude},${coordinate.longitude}`, name: 'Point on the map', detail: '', ...coordinate,
    };
    if (step === 'explore' || searching) {
      void choose(place);
      return;
    }
    Alert.alert(place.name, place.detail, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Start here', onPress: () => void choose(place, 'start') },
      { text: 'Add a stop', onPress: () => addStop(place, 'stop') },
    ].filter(({ text: action }) => action !== 'Start here' || destination) as Parameters<typeof Alert.alert>[2]);
  }

  const waiting = routing || locating;
  const mapStops = useMemo(() => measured ? draft.stops.map(mapStop) : [], [measured, draft.stops]);
  // While a route is missing, the stops must still be there to remove.
  const stopRows = destination
    ? vias.map(({ place, kind }) => ({
      id: place.id, label: place.name, kind, distance: draft.stops.find(({ id }) => id === place.id)?.distance ?? null,
    }))
    : draft.stops;

  const results = busyFinding && (
    <Sheet style={styles.results} onHeight={setSheetHeight}>
      <Text accessibilityRole="header" style={text.title}>{searching ? searchTitles[searching] : looking?.title ?? 'Places'}</Text>
      {searching === 'start' && (
        <Row
          icon="my-location"
          title="Your location"
          onPress={async () => {
            const found = await here.locate();
            if (found) void choose(found, 'start');
            else setTrouble('Your location is not available. Allow location, or search for a place.');
          }}
        />
      )}
      {looking && (
        <NearbyList
          choice={looking}
          around={measured ? { route: measured, distance: 0, riding: false } : here.place && { near: here.place }}
          onChoose={(place) => void choose(place, measured || destination ? stopKindOf(looking.kind) : 'destination')}
        />
      )}
      {search.places.map((place) => (
        <Row key={place.id} icon="place" title={place.name} detail={place.detail} onPress={() => void choose(place)} />
      ))}
      {search.searching && <ActivityIndicator color={color.link} style={styles.waiting} accessibilityLabel="Searching" />}
      {searching && !typing && !looking && <Text style={[text.body, styles.waiting]}>Type a name, or hold a point on the map.</Text>}
      {!search.searching && search.message && <Text style={[text.body, styles.waiting]}>{search.message}</Text>}
      <Problem>{trouble}</Problem>
    </Sheet>
  );

  return (
    <KeyboardAvoidingView style={styles.screen} behavior="padding">
      {/* The sheets are pinned to this view, so they rise with it above the keyboard. */}
      <View style={styles.fill}>
        <GroupMap
          route={measured}
          camera="route"
          stops={mapStops}
          padding={wide ? { top: top + 60, right, bottom: 0, left: mapLeft } : { top: top + 120, right: 0, bottom: sheetHeight, left: 0 }}
          here={here.place}
          initialCenter={here.place ?? undefined}
          recenter={recenter}
          pick={measured ? null : destination}
          onLongPress={(coordinate) => void longPress(coordinate)}
        />

        {!measured && !busyFinding && (
          <View style={[styles.locate, { bottom: (wide ? bottom : sheetHeight) + 16, right: right + 14 }]}>
            <RoundButton
              raised
              size={54}
              icon="my-location"
              label="Show where you are"
              tint={color.link}
              onPress={async () => {
                if (await here.locate()) setRecenter((count) => count + 1);
                else setTrouble('Your location is not available. Allow location in your phone settings.');
              }}
            />
          </View>
        )}
        {step !== 'create' && (
          <View pointerEvents="box-none" style={[styles.search, { top: top + 10, right: right + 14 }, wide && [styles.searchBeside, { left: column!.left }]]}>
            <View style={[styles.searchBox, wide && { width: column!.width }]}>
              <Field
                ref={searchInput}
                label={searching ? searchTitles[searching] : 'Where are you riding?'}
                value={query}
                onChangeText={(value) => {
                  setQuery(value);
                  setTrouble(null);
                }}
                autoCorrect={false}
                returnKeyType="search"
                style={styles.searchInput}
              />
              {busyFinding || step !== 'explore' ? (
                <RoundButton
                  icon="close"
                  label={busyFinding ? 'Stop searching' : changing ? 'Undo the route changes' : 'Close this plan'}
                  style={styles.plain}
                  onPress={() => busyFinding ? stopSearching() : reset()}
                />
              ) : (
                <RoundButton icon="account-circle" label="About you" style={styles.plain} onPress={() => mode.changing || mode.onProfile()} />
              )}
            </View>
            {!busyFinding && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={wide ? styles.nearbyBeside : styles.nearby}
                contentContainerStyle={styles.nearbyChips}
              >
                {nearbyPlaces.map((place) => (
                  <Pressable
                    key={place.query}
                    accessibilityRole="button"
                    accessibilityLabel={`${place.title} ${measured ? 'along the route' : 'nearby'}`}
                    onPress={() => {
                      setTrouble(null);
                      setPicked(place);
                      if (!measured && !here.place) {
                        void here.locate().then((found) => found || setTrouble('Your location is not available. Allow location in your phone settings.'));
                      }
                    }}
                    style={({ pressed }) => [styles.nearbyChip, pressed && styles.pressed]}
                  >
                    <Icon name={place.icon} size={18} />
                    <Text style={styles.nearbyLabel}>{place.short}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            )}
          </View>
        )}

        {results || (
          <>
            {step === 'explore' && !mode.changing && (
              <PullSheet
                title="Ride Together"
                detail={mode.upcoming ? `Next: ${mode.upcoming.name}` : 'Join a ride, open a route or ride solo'}
                problem={trouble}
                open={listOpen}
                onOpen={setListOpen}
                onHeight={setSheetHeight}
              >
                {mode.upcoming && (
                  <Row icon="event" title={mode.upcoming.name} detail={mode.upcoming.detail} onPress={mode.upcoming.onOpen} />
                )}
                <Row icon="group-add" title="Join a ride" detail="With a code, link or QR code" onPress={mode.onJoin} />
                {saved.map((item) => (
                  <Row
                    key={item.id}
                    icon="bookmark"
                    title={item.name || `${item.route.start} → ${item.route.name}`}
                    detail={[routeSize(item.route), item.meetAt && meetingTime(item.meetAt)].filter(Boolean).join(' · ')}
                    trailing={(
                      <RoundButton
                        icon="delete-outline"
                        label={`Delete ${item.name || item.route.name}`}
                        tint={color.muted}
                        style={styles.plain}
                        onPress={() => confirmDelete(item.id, item.name || item.route.name)}
                      />
                    )}
                    onPress={() => openPlan(item, item.id)}
                  />
                ))}
                {saved.length === 0 && (sampleRoutes as RouteData[]).map((route) => (
                  <Row
                    key={route.id}
                    icon="place"
                    title={`${route.start} → ${route.name}`}
                    detail={routeSize(route)}
                    onPress={() => openPlan({ name: '', meetAt: null, meetPlace: route.start, route, stops: [] })}
                  />
                ))}
                <Row icon="file-open" title="Open a GPX file" detail="A route from another app or a friend" onPress={openFile} />
                <Row icon="two-wheeler" title="Solo ride" detail="Record your own route, and see past rides" onPress={mode.onSolo} />
              </PullSheet>
            )}

            {step === 'place' && (
              <Sheet
                onHeight={setSheetHeight}
                footer={plan && !waiting && (changing ? (
                  <Pill primary grow label="Use this route" onPress={() => change({ step: 'create' })} />
                ) : (
                  <>
                    <Pill primary icon="groups" label="Ride Together" onPress={() => change({ step: 'create' })} />
                    <Pill icon="bookmark-border" label="Save" onPress={save} />
                    <Pill icon="ios-share" label="GPX" onPress={() => {
                      shareGpx(planToGpx(plan), plan.name || plan.route.name).catch((error: Error) => setTrouble(error.message));
                    }} />
                  </>
                ))}
              >
                <Text accessibilityRole="header" style={text.title}>
                  {destination?.name ?? (draft.name || route?.name)}
                </Text>
                <Text style={text.body}>{destination?.detail ?? route?.region}</Text>
                {route && !waiting && <Text style={text.strong}>{routeSize(route)}</Text>}
                {waiting && <ActivityIndicator color={color.link} style={styles.waiting} accessibilityLabel="Finding a route" />}
                <Problem>{trouble}</Problem>
                {wanted && !route && !waiting && (
                  <Pill icon="refresh" label="Try again" onPress={() => setAttempt(attempt + 1)} />
                )}
                {notice && <Text accessibilityLiveRegion="polite" style={text.body}>{notice}</Text>}
                {destination && (
                  <Row
                    icon="trip-origin"
                    title={start ? `From ${start.name}` : 'Choose the start'}
                    detail={start?.detail}
                    onPress={() => setSearching('start')}
                  />
                )}
                {stopRows.map((stop) => (
                  <Row
                    key={stop.id}
                    icon={stopKinds[stop.kind].icon}
                    title={stop.label}
                    detail={[
                      stopKinds[stop.kind].label,
                      stop.distance !== null && `${Math.round(stop.distance / 1000)} km from the start`,
                    ].filter(Boolean).join(' · ')}
                    trailing={(
                      <RoundButton
                        icon="close"
                        label={`Remove ${stop.label}`}
                        tint={color.muted}
                        style={styles.plain}
                        onPress={() => removeStop(stop.id)}
                      />
                    )}
                    onPress={() => {
                      if (!measured || stop.distance === null) return;
                      const { latitude, longitude } = positionAt(measured, stop.distance);
                      openUrl(`https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`);
                    }}
                  />
                ))}
                {(route || destination) && (
                  <>
                    <Text style={[text.body, styles.label]}>Add a stop</Text>
                    <View style={styles.chips}>
                      {(Object.keys(stopKinds) as PlanStop['kind'][]).map((kind) => (
                        <Chip key={kind} label={stopKinds[kind].label} chosen={false} onPress={() => setSearching(kind)} />
                      ))}
                    </View>
                  </>
                )}
                {destination && (
                  <>
                    <Text style={[text.body, styles.label]}>Route</Text>
                    <View style={styles.chips}>
                      <Chip label="Avoid highways" chosen={avoidHighways} onPress={() => change({ avoidHighways: !avoidHighways })} />
                      <Chip label="Avoid tolls" chosen={avoidTolls} onPress={() => change({ avoidTolls: !avoidTolls })} />
                    </View>
                  </>
                )}
                {plan && measured && (
                  <Row
                    icon="directions"
                    title="Open in Google Maps"
                    detail="It may choose slightly different roads"
                    onPress={() => openUrl(googleMapsUrl(plan.route, plan.stops))}
                  />
                )}
                <Text style={styles.credit}>
                  Routes by Valhalla, search by Photon. Map data © OpenStreetMap contributors.
                </Text>
              </Sheet>
            )}

            {step === 'create' && plan && (
              <Sheet
                style={styles.tallSheet}
                onHeight={setSheetHeight}
                footer={(
                  <Pill
                    primary
                    grow
                    disabled={busy || waiting}
                    label={mode.changing ? busy ? 'Saving…' : 'Save changes'
                      : busy ? 'Creating…' : mode.serverReady ? 'Create group ride' : 'Try it with demo riders'}
                    onPress={() => {
                      const ready = { ...plan, name: plan.name.trim(), meetPlace: plan.meetPlace.trim() };
                      if (mode.changing) mode.changing.onSave(ready);
                      else if (mode.serverReady) mode.onCreate(ready);
                      else mode.onDemo(ready);
                    }}
                  />
                )}
              >
                <SheetTitle title={changing ? 'Change the ride' : 'Ride Together'} onBack={goBack} />
                {changing ? (
                  <Text style={text.body}>Everyone in the ride is told what changed.</Text>
                ) : (
                  <>
                    <View style={styles.picture}>
                      <Image source={require('../../assets/ride-together.png')} style={styles.pictureImage} accessibilityIgnoresInvertColors />
                    </View>
                    <Text style={[text.body, styles.centered]}>
                      Travel a common route, see each other on the map, and signal your group easily.
                    </Text>
                  </>
                )}
                <View style={styles.fields}>
                  <Field
                    label="Name this ride"
                    value={plan.name}
                    maxLength={limits.name}
                    onChangeText={(name) => change({ name })}
                  />
                  <Text style={[text.body, styles.fieldLabel]}>Meeting place</Text>
                  <Field
                    label="Meeting place"
                    value={plan.meetPlace}
                    maxLength={limits.name}
                    onChangeText={(meetPlace) => change({ meetPlace })}
                  />
                </View>
                <MeetTime value={plan.meetAt} onChange={(meetAt) => change({ meetAt })} />
                <View style={styles.destination}>
                  <Text style={text.body}>Destination</Text>
                  <Text style={text.strong}>{plan.route.name} · {routeSize(plan.route)}</Text>
                </View>
                {mode.changing ? (
                  <Row
                    icon="alt-route"
                    title="Change the stops or the route"
                    detail={plan.stops.map(({ label }) => label).join(', ') || 'No stops yet'}
                    onPress={() => change({ step: 'place' })}
                  />
                ) : mode.serverReady ? (
                  <Row
                    icon="smart-toy"
                    title="Try it with demo riders"
                    detail="Simulated, nothing is sent"
                    onPress={() => mode.onDemo(plan)}
                  />
                ) : (
                  <Text style={[text.body, styles.waiting]}>
                    This copy of the app is not connected to a ride server yet, so friends cannot join.
                  </Text>
                )}
                <Problem>{problem ?? trouble}</Problem>
              </Sheet>
            )}
          </>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const searchTitles: Record<Searching, string> = {
  destination: 'Where are you riding?',
  start: 'Where does the ride start?',
  fuel: 'Find a fuel stop',
  food: 'Find a food stop',
  regroup: 'Find a place to regroup',
  stop: 'Find a stop',
};

export function mapStop({ kind, label, distance }: PlanStop) {
  return { icon: stopKinds[kind].icon, label, distance };
}

function routeSize(route: RouteData) {
  return `${Math.round(route.meters / 1000)} km · about ${formatDuration(route.seconds ?? route.meters / typicalSpeed)}`;
}

/** Looks near the given place, or near the rider. */
function usePlaceSearch(query: string, near: Coordinate | null) {
  const [places, setPlaces] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const wanted = query.trim();
    setMessage(null);
    if (wanted.length < 3) {
      setPlaces([]);
      setSearching(false);
      if (wanted) setMessage('Type at least 3 letters, or hold a point on the map.');
      return;
    }
    const request = new AbortController();
    setSearching(true);
    // Wait for a pause in typing, so the free search service is not asked for every letter.
    const timer = setTimeout(() => {
      searchPlaces(wanted, near ?? lastHere, request.signal).then((found) => {
        if (request.signal.aborted) return;
        setPlaces(found);
        setMessage(found.length ? null : 'No place found. Try another spelling, or hold a point on the map.');
        setSearching(false);
      }, (error: Error) => {
        if (request.signal.aborted) return;
        setPlaces([]);
        setMessage(error.message);
        setSearching(false);
      });
    }, 450);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [query, near]);

  return { places, searching, message };
}

/** Kept between screens so searches and the map start near the rider. */
let lastHere: Coordinate | null = null;

function useHere() {
  const [place, setPlace] = useState<Coordinate | null>(lastHere);

  function remember({ coords }: Location.LocationObject) {
    lastHere = { latitude: coords.latitude, longitude: coords.longitude };
    setPlace(lastHere);
    return lastHere;
  }

  useEffect(() => {
    // Only when already allowed. The question itself waits until someone needs a route from here.
    Location.getForegroundPermissionsAsync().then(async ({ granted }) => {
      const last = granted ? await Location.getLastKnownPositionAsync({ maxAge: 30 * 60_000 }) : null;
      if (last) remember(last);
    }).catch(() => {});
  }, []);

  async function locate(): Promise<Place | null> {
    try {
      const { granted } = await Location.requestForegroundPermissionsAsync();
      if (!granted) return null;
      const position = await Location.getLastKnownPositionAsync({ maxAge: 60_000, requiredAccuracy: 100 })
        ?? await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), 12_000);
      const coordinate = remember(position);
      const nearby = await describePlace(coordinate).catch(() => null);
      return { id: 'here', name: nearby?.name ?? 'Your location', detail: nearby?.detail ?? '', ...coordinate };
    } catch {
      return null;
    }
  }

  return { place, locate };
}

function withTimeout<T>(work: Promise<T>, milliseconds: number) {
  return Promise.race([
    work,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Timed out')), milliseconds)),
  ]);
}

const useStyles = themed((color) => ({
  screen: { flex: 1, backgroundColor: color.tile },
  locate: { position: 'absolute', right: 14 },
  fill: { flex: 1 },
  centered: { textAlign: 'center' },
  plain: { borderWidth: 0, backgroundColor: 'transparent' },
  search: { position: 'absolute', left: 14, right: 14 },
  searchBeside: { flexDirection: 'row', alignItems: 'center' },
  searchBox: {
    minHeight: 54,
    paddingRight: 4,
    borderRadius: 27,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: color.raised,
    boxShadow: '0 1px 6px rgba(0, 0, 0, 0.25)',
  },
  searchInput: { flex: 1, borderWidth: 0, backgroundColor: 'transparent', paddingLeft: 20, fontSize: 18 },
  // Scrolls under the edges of the screen, like in Google Maps.
  nearby: { marginHorizontal: -14, marginTop: 4 },
  nearbyBeside: { flexGrow: 0, flexShrink: 1 },
  nearbyChips: { paddingHorizontal: 14, paddingVertical: 6, gap: 8 },
  nearbyChip: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 19,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: color.raised,
    boxShadow: '0 1px 4px rgba(0, 0, 0, 0.22)',
  },
  nearbyLabel: { color: color.text, fontSize: 14, fontWeight: '500' },
  pressed: { opacity: 0.65 },
  results: { maxHeight: '80%' },
  waiting: { marginVertical: 16 },
  tallSheet: { maxHeight: '88%' },
  picture: { width: '100%', maxWidth: 380, alignSelf: 'center', aspectRatio: 1080 / 560, marginTop: 4, marginBottom: 14 },
  pictureImage: { width: '100%', height: '100%' },
  fields: { gap: 12, marginTop: 18 },
  fieldLabel: { marginBottom: -6 },
  label: { marginTop: 14, marginBottom: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  destination: { paddingVertical: 14, gap: 2, borderBottomWidth: 1, borderBottomColor: color.border },
  credit: { color: color.muted, fontSize: 12, marginTop: 14 },
}));
