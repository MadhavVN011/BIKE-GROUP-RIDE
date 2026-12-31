import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as Linking from 'expo-linking';
import Storage from 'expo-sqlite/kv-store';
import { StatusBar } from 'expo-status-bar';
import { measureRoute, type Route } from './src/group/groupRide';
import { JoinRide } from './src/group/JoinRide';
import { LiveRide } from './src/group/LiveRide';
import { Lobby } from './src/group/Lobby';
import { mapStop, PlanRide, type Upcoming } from './src/group/PlanRide';
import { Partners } from './src/group/Partners';
import { ProfileSheet } from './src/group/ProfileSheet';
import { Gate } from './src/group/SignIn';
import { Pill, useText } from './src/group/ui';
import { useDemoRide } from './src/group/useDemoRide';
import { applyChosenLook } from './src/appearance';
import { account } from './src/live/account';
import { announceFailure, serverUrl, session } from './src/live/liveSession';
import { parseInvite, type NewRider, type RidePlan, type RideSnapshot } from './src/live/protocol';
import type { ActiveSession } from './src/live/session';
import { useLiveView, useSession } from './src/live/useGroupRide';
import type { LiveAlert, RecentUpdate } from './src/live/liveView';
import { cancelTalking, startTalking, stopTalking } from './src/live/voice';
import { draftOf, emptyDraft, routeChoices, type Draft } from './src/plan/draft';
import { meetingTime } from './src/plan/planText';
import { addStopToRide } from './src/plan/addStop';
import { loadProfile, type Profile } from './src/profile';
import { SoloRide } from './src/SoloRide';
import { themed, useColors } from './src/theme';
import { useRideRecorder } from './src/useRideRecorder';

export default function App() {
  useState(applyChosenLook);
  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      <Gate><Home /></Gate>
    </SafeAreaProvider>
  );
}

/** The invite that opened the app. Android repeats it when it brings the app back later, even after the ride. */
async function openedWith() {
  const url = await Linking.getInitialURL();
  const code = url && parseInvite(url);
  if (!code || await Storage.getItem(joinedKey) !== code) return url;
  const over = await session.preview(code).then(({ phase }) => phase === 'ended', () => true);
  return over ? null : url;
}

function accessNow() {
  const state = account.getState();
  return state.phase === 'open' ? state.access : null;
}

/** The partners go first: they check in when the ride ends, and have to be cut off by then. */
async function endAndCutOff() {
  const problem = await account.setCutOff(null, true).then(() => null, (error: Error) => error.message);
  session.end();
  if (problem) Alert.alert('The ride is over, but partners were not cut off', `${problem} You can do it under About you, Partners.`);
  else Alert.alert('Ride ended', 'Your partners are cut off. Let them back in under About you, Partners.');
}

const joinedKey = 'joined-ride';
/** How the captain's phone made the route of the ride, so its stops can be changed later. */
const choicesKey = 'ride-route-choices';

function keepChoices(draft: Draft, plan: RidePlan) {
  const choices = routeChoices(draft, plan.route.id);
  // Without them the ride can still be changed, only less freely.
  void (choices ? Storage.setItem(choicesKey, JSON.stringify(choices)) : Storage.removeItem(choicesKey)).catch(() => {});
}

const named = (plan: RidePlan) => ({ ...plan, name: plan.name || `Ride to ${plan.route.name}`.slice(0, 40) });

type Recorder = ReturnType<typeof useRideRecorder>;

function Home() {
  const styles = useStyles();
  const recorder = useRideRecorder();
  const { state, restored, alerts, recent } = useSession();
  /** A new object for every tap, because the same invite can be opened twice. */
  const [link, setLink] = useState<{ url: string } | null>(null);
  const [draft, setDraft] = useState(emptyDraft);
  const [profile, setProfile] = useState<Profile | null>(null);
  /** What to do once the rider has entered a name, or null when the details are not open. */
  const [afterProfile, setAfterProfile] = useState<{ action: string; run: (profile: Profile) => void } | null>(null);
  const [invite, setInvite] = useState<string | null>(null);
  const [demo, setDemo] = useState<RidePlan | null>(null);
  const [partnersOpen, setPartnersOpen] = useState(false);
  const [soloOpen, setSoloOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  /** Null until someone chooses. A ride can be days away, so the rest of the app stays within reach. */
  const [lobbyOpen, setLobbyOpen] = useState<boolean | null>(null);
  /** The captain's changes to the ride, kept when the screen closes for a call for help. */
  const [changes, setChanges] = useState<{ before: Draft; draft: Draft; open: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    loadProfile().then((saved) => {
      const access = accessNow();
      // The captain already typed their name.
      setProfile(!saved.name && access?.role === 'partner' ? { ...saved, name: access.name } : saved);
    }, () => setProblem('Could not open your details on this phone.'));
  }, []);

  useEffect(() => {
    openedWith().then((url) => url && setLink({ url }), () => {});
    const listener = Linking.addEventListener('url', setLink);
    return () => listener.remove();
  }, []);

  useEffect(() => {
    const code = link && parseInvite(link.url);
    if (!code || !restored) return;
    if (state.phase === 'none') {
      setProblem(null);
      setAfterProfile(null);
      setInvite(code);
    } else if (state.code !== code) {
      Alert.alert('You are already in a ride', 'Leave it first, then open the invite again.');
    } else {
      setLobbyOpen(true);
    }
  }, [link, restored]);

  useEffect(() => {
    if (state.phase === 'none' && state.notice) Alert.alert(state.notice);
  }, [state]);

  const inRide = state.phase !== 'none';
  useEffect(() => {
    if (!inRide) setChanges(null);
  }, [inRide]);

  const urgent = alerts[0]?.urgent ? alerts[0] : null;
  const changing = changes?.open ?? false;
  useEffect(() => {
    if (!urgent || !changing) return;
    Alert.alert(urgent.title, urgent.detail, [
      { text: 'Stay here', style: 'cancel' },
      { text: 'Show the ride', onPress: () => setChanges((kept) => kept && { ...kept, open: false }) },
    ], { cancelable: true });
  }, [urgent?.id, changing]);

  const lobbyShown = state.phase === 'lobby' && (lobbyOpen ?? !recorder.current);
  const changed = alerts[0]?.kind === 'plan' ? alerts[0] : null;
  useEffect(() => {
    if (!changed || state.phase !== 'lobby' || lobbyShown) return;
    Alert.alert(changed.title, changed.detail, [
      { text: 'OK', style: 'cancel' },
      { text: 'Open the ride', onPress: () => setLobbyOpen(true) },
    ], { cancelable: true });
  }, [changed?.id]);

  async function enter(work: () => Promise<void>) {
    setBusy(true);
    setProblem(null);
    try {
      await work();
      setInvite(null);
      setLobbyOpen(true);
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function withName(action: string, run: (me: NewRider) => void) {
    const start = ({ name, color: tint, phone }: Profile) => run({ name, color: tint, phone: phone || null });
    if (profile?.name) start(profile);
    else setAfterProfile({ action, run: start });
  }

  function create(plan: RidePlan) {
    if (state.phase !== 'none') {
      setProblem('You are already in a ride. Leave it first, or save this plan for later.');
      return;
    }
    withName('Create group ride', (me) => void enter(async () => {
      // The ride can appear before this is done, and opens with the invite when it is new.
      setCreating(true);
      await session.create(named(plan), me);
      keepChoices(draft, plan);
      setDraft(emptyDraft);
    }));
  }

  async function openChanges() {
    if (state.phase === 'none' || !state.ride) return;
    setProblem(null);
    setCreating(false);
    if (changes) {
      setChanges({ ...changes, open: true });
      return;
    }
    const { plan } = state.ride;
    const saved = await Storage.getItem(choicesKey).catch(() => null);
    const before = draftOf(plan, saved ? JSON.parse(saved) : null);
    setChanges({ before, draft: before, open: true });
  }

  async function saveChanges(plan: RidePlan) {
    if (!changes) return;
    setBusy(true);
    setProblem(null);
    try {
      await session.updatePlan(named(plan));
      keepChoices(changes.draft, plan);
      // Something changed while it was being saved still has to be saved.
      setChanges((kept) => kept && kept.draft !== changes.draft ? { ...kept, before: changes.draft } : null);
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!restored || !profile) return <Waiting message={problem} />;
  // A ride that starts comes first, because this phone only records and shares from its screen.
  if (partnersOpen && state.phase !== 'live') {
    return <View style={styles.screen}><Partners onBack={() => setPartnersOpen(false)} /></View>;
  }
  if (afterProfile && state.phase !== 'live') {
    return (
      <View style={styles.screen}>
        <ProfileSheet
          profile={profile}
          action={afterProfile.action}
          onPartners={accessNow()?.role === 'captain' ? () => setPartnersOpen(true) : undefined}
          onBack={() => setAfterProfile(null)}
          onDone={(next) => {
            setProfile(next);
            setAfterProfile(null);
            afterProfile.run(next);
          }}
        />
      </View>
    );
  }
  const captain = state.phase !== 'none' && state.ride?.riders.some((rider) => rider.captain && rider.id === state.riderId);
  if (changes?.open && captain) {
    return (
      <PlanRide
        key="changing"
        draft={changes.draft}
        onDraft={(next) => setChanges((kept) => kept && {
          ...kept, draft: typeof next === 'function' ? next(kept.draft) : next,
        })}
        busy={busy}
        problem={problem}
        changing={{
          before: changes.before,
          onSave: (plan) => void saveChanges(plan),
          onCancel: () => {
            setProblem(null);
            setChanges(null);
          },
        }}
      />
    );
  }
  // A recording that was going on when the app closed opens before a ride that has not started.
  if (state.phase === 'live' || lobbyShown) {
    return state.ride ? (
      <Riding
        key={state.code}
        state={state}
        ride={state.ride}
        recorder={recorder}
        justCreated={creating}
        alert={alerts[0] ?? null}
        changed={recent.find(({ kind }) => kind === 'plan') ?? null}
        onChange={() => void openChanges()}
        // Changes begun before would take the new stop out again.
        onStopAdded={() => setChanges(null)}
        onBack={() => {
          setCreating(false);
          setLobbyOpen(false);
        }}
      />
    ) : (
      <Waiting message={state.connection === 'offline' ? 'No connection. Trying again…' : 'Connecting to the ride…'} onLeave={session.leave} />
    );
  }
  const upcoming: Upcoming | null = state.phase === 'none' ? null : {
    name: state.ride?.plan.name ?? 'Your ride',
    detail: state.ride?.plan.meetAt ? `Meet ${meetingTime(state.ride.plan.meetAt)}` : 'Your group ride has not started yet',
    onOpen: () => {
      setProblem(null);
      setLobbyOpen(true);
    },
  };
  if (invite !== null) {
    return (
      <JoinRide
        invite={invite}
        busy={busy}
        problem={problem}
        preview={session.preview}
        onJoin={(code) => withName('Join ride', (me) => void enter(() => {
          setCreating(false);
          void Storage.setItem(joinedKey, code).catch(() => {});
          return session.join(code, me);
        }))}
        onBack={() => {
          setProblem(null);
          setInvite(null);
        }}
      />
    );
  }
  // A ride that is still recording always opens first, for example after the app was closed.
  if (soloOpen || recorder.current || recorder.review) {
    return <SoloRide recorder={recorder} upcoming={upcoming} onBack={() => setSoloOpen(false)} />;
  }
  if (demo) return <DemoRide plan={demo} onPlan={setDemo} onEnd={() => setDemo(null)} />;
  return (
    <PlanRide
      draft={draft}
      onDraft={setDraft}
      busy={busy}
      problem={problem}
      serverReady={serverUrl !== null}
      upcoming={upcoming}
      onCreate={create}
      onJoin={() => {
        setProblem(null);
        setInvite('');
      }}
      onSolo={() => setSoloOpen(true)}
      onDemo={setDemo}
      onProfile={() => setAfterProfile({ action: 'Save', run: () => {} })}
    />
  );
}

/** A real group ride: the lobby until the captain starts it, then the live map. */
function Riding({ state, ride, recorder, justCreated, alert, changed, onChange, onStopAdded, onBack }: {
  state: ActiveSession;
  ride: RideSnapshot;
  recorder: Recorder;
  justCreated: boolean;
  alert: LiveAlert | null;
  changed: RecentUpdate | null;
  onChange: () => void;
  onStopAdded: () => void;
  onBack: () => void;
}) {
  // The server sends the plan again with every change, so only measure a route that is really different.
  const routeKey = JSON.stringify([ride.plan.route.id, ride.plan.route.meters, ride.plan.route.coordinates.length]);
  const route = useMemo(() => measureRoute(ride.plan.route), [routeKey]);
  const live = state.phase === 'live';

  useEffect(() => {
    // Everyone keeps their own recording. A solo ride that is already recording simply continues.
    if (live && recorder.ready && !recorder.tracking) {
      void recorder.recordRide(ride.plan.name, () => session.getState().phase === 'live');
    }
  }, [live, recorder.ready]);

  function attempt(work: () => void) {
    try {
      work();
    } catch (error) {
      Alert.alert('That did not work', (error as Error).message);
    }
  }

  if (live) {
    return (
      <RealRide
        route={route}
        ride={ride}
        problem={recorder.message}
        onChange={onChange}
        onStopAdded={onStopAdded}
        onEnd={(captain) => attempt(captain ? session.end : session.leave)}
      />
    );
  }
  return (
    <Lobby
      ride={ride}
      route={route}
      you={state.riderId}
      inviteLink={`${serverUrl?.replace(/\/+$/, '')}/join/${ride.code}`}
      online={state.connection === 'online'}
      sharing={state.sharing}
      justCreated={justCreated}
      alert={alert}
      changed={changed}
      onSharing={session.setSharing}
      onStart={() => attempt(session.start)}
      onChange={onChange}
      onBack={onBack}
      onRemove={(riderId) => attempt(() => session.remove(riderId))}
      onLeave={session.leave}
    />
  );
}

function RealRide({ route, ride, problem, onChange, onStopAdded, onEnd }: {
  route: Route;
  ride: RideSnapshot;
  problem: string | null;
  onChange: () => void;
  onStopAdded: () => void;
  onEnd: (captain: boolean) => void;
}) {
  const view = useLiveView(route);
  const talk = {
    start: startTalking,
    async stop() {
      const clip = await stopTalking();
      if (clip) session.sendVoice(clip);
    },
    cancel: () => void cancelTalking(),
  };

  useEffect(() => {
    if (problem) announceFailure(problem, 'Not recording');
  }, [problem]);

  return (
    <LiveRide
      route={route}
      stops={ride.plan.stops.map((stop) => ({ id: stop.id, ...mapStop(stop) }))}
      ride={view}
      talk={talk}
      onAddStop={view.captain ? async (place, kind, distance) => {
        const before = session.getState();
        if (before.phase === 'none' || !before.ride) return;
        const { plan } = before.ride;
        const next = await addStopToRide(plan, place, kind, distance);
        const after = session.getState();
        // The way was made for the route as it was.
        if (after.phase === 'none' || JSON.stringify(after.ride?.plan) !== JSON.stringify(plan)) {
          throw new Error('The ride changed in the meantime. Try again.');
        }
        await session.updatePlan(next);
        onStopAdded();
      } : undefined}
      onChange={onChange}
      onEnd={() => onEnd(view.captain)}
      onEndAndCutOff={accessNow()?.role === 'captain' ? () => void endAndCutOff() : undefined}
    />
  );
}

function DemoRide({ plan, onPlan, onEnd }: { plan: RidePlan; onPlan: (plan: RidePlan) => void; onEnd: () => void }) {
  const route = useMemo(() => measureRoute(plan.route), [plan.route]);
  const view = useDemoRide(route);
  return <LiveRide route={route} stops={plan.stops.map((stop) => ({ id: stop.id, ...mapStop(stop) }))} ride={view} onAddStop={async (place, kind, distance) => onPlan(await addStopToRide(plan, place, kind, distance))} onEnd={onEnd} />;
}

function Waiting({ message, onLeave }: { message: string | null; onLeave?: () => void }) {
  const styles = useStyles();
  const text = useText();
  const color = useColors();
  return (
    <View style={[styles.screen, styles.waiting]}>
      <ActivityIndicator color={color.link} accessibilityLabel="Loading" />
      {message && <Text style={text.body}>{message}</Text>}
      {onLeave && <Pill label="Leave ride" onPress={onLeave} />}
    </View>
  );
}

const useStyles = themed((color) => ({
  screen: { flex: 1, backgroundColor: color.background },
  waiting: { alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
}));
