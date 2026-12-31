import { useEffect, useState } from 'react';
import {
  Alert, BackHandler, KeyboardAvoidingView, Pressable, Share, StyleSheet, Switch, Text, View, type LayoutChangeEvent,
} from 'react-native';
import { useKeepAwake } from 'expo-keep-awake';
import { useLayout } from '../layout';
import { stopKindOf, type FoundPlace } from '../plan/nearby';
import type { Place } from '../plan/places';
import type { PlanStop } from '../live/protocol';
import { themed, useColors } from '../theme';
import {
  formatAge, formatDuration, formatGap, gapPhrase, guidanceAt, hasLostSignal, inRoadOrder, nextTurn, positionAt,
  type Coordinate, type RiderState, type Route, type StatusKind,
} from './groupRide';
import { Compass } from './Compass';
import { GroupMap, type Camera, type Stop } from './GroupMap';
import { Chat } from './Chat';
import { nearbyPlaces, type NearbyChoice } from './nearby';
import { NearbyList, whereIs } from './NearbyList';
import { MusicBar, MusicPanel } from './Music';
import { openUrl } from './openUrl';
import { loadMapOptions, saveMapOptions } from '../map/options';
import { Directions, Handle, RideMenu, RideSettings, useSwipe } from './RideMenu';
import { turnIcons } from './turnIcons';
import {
  Avatar, Chip, Icon, Pill, Problem, RoundButton, Row, Sheet, StatusTile, statuses, type IconName, useText,
} from './ui';
import { alertIcons, type AlertKind, type LiveView } from '../live/liveView';

const arrivalTime = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const typicalSpeed = 13;
const quickMessages = ['Slow down', 'Go ahead, I’ll catch up', 'Wait for me', 'All good', 'Traffic ahead', 'Bad road ahead'];
/** The emergency number across India. */
const emergencyNumber = '112';

export type Talk = {
  /** False when it did not start recording. */ start: () => Promise<boolean>;
  stop: () => Promise<void>;
  /** Throws away what was said. */
  cancel: () => void;
};

export function LiveRide({ route, stops, ride, talk, onAddStop, onChange, onEnd, onEndAndCutOff }: {
  route: Route;
  stops: (Stop & { id: string })[];
  ride: LiveView;
  /** Push-to-talk. Missing in the demo. */
  talk?: Talk;
  /** Changes the route for everyone. Only for the captain. */
  onAddStop?: (place: Place, kind: PlanStop['kind'], distance: number) => Promise<void>;
  /** Opens the plan for the captain to change. */
  onChange?: () => void;
  /** Ends the ride for everyone when you are captain, and leaves it otherwise. */
  onEnd: () => void;
  /** Also closes the app for every partner. Only for the captain of the app. */
  onEndAndCutOff?: () => void;
}) {
  const styles = useStyles();
  const text = useText();
  const color = useColors();
  useKeepAwake();
  const { wide, column, columnLeft, columnWidth, mapLeft, insets: { top, bottom, right } } = useLayout();
  const [camera, setCamera] = useState<Camera>('follow');
  const [headingUp, setHeadingUp] = useState(false);
  const [panel, setPanel] = useState<'menu' | 'update' | 'chat' | 'riders' | 'nearby' | 'directions' | 'music' | 'settings' | null>(null);
  const [options, setOptions] = useState(loadMapOptions);
  const openMenu = useSwipe('up', () => setPanel('menu'));
  const [looking, setLooking] = useState<NearbyChoice | null>(null);
  const [place, setPlace] = useState<FoundPlace | null>(null);
  const [adding, setAdding] = useState(false);
  const [stopProblem, setStopProblem] = useState<string | null>(null);
  const [barHeight, setBarHeight] = useState(96);
  const [bannerHeight, setBannerHeight] = useState(84);
  const [note, setNote] = useState<string | null>(null);
  const [talking, setTalking] = useState(false);
  const belowBanner = top + bannerHeight + 24;
  /** For the buttons over the map, which has nothing above it when the phone is held sideways. */
  const mapTop = wide ? top + 12 : belowBanner;
  const selectedId = typeof camera === 'object' ? camera.riderId : null;
  const selected = ride.riders.find(({ id, hidden }) => id === selectedId && !hidden);
  const selectedLost = selected !== undefined && hasLostSignal(selected, ride.now);
  const selectedStatus = selectedLost && selected?.status?.kind !== 'help' ? null : selected?.status;
  const tints: Record<string, string> = Object.fromEntries(
    [ride.you, ...ride.riders].map(({ id, color: tint }) => [id, tint ?? color.blue]),
  );
  const guidance = guidanceAt(route, ride.you.distance);
  const { detour } = ride;
  const turn = detour ? nextTurn(detour.route, detour.distance) : nextTurn(route, ride.you.distance);
  /** There are directions to show, on the route or back to it. */
  const guided = !ride.offRoute || detour !== null;
  const metersLeft = route.meters - ride.you.distance;
  const arrived = ride.located && !ride.offRoute && metersLeft < 60;
  const secondsLeft = metersLeft / (route.seconds ? route.meters / route.seconds : typicalSpeed);

  // Alerts can take two lines or large text, and must not cover what is below them.
  const measureBanner = ({ nativeEvent }: LayoutChangeEvent) => setBannerHeight(nativeEvent.layout.height);

  function confirmEnd() {
    const [title, detail, action] = ride.demo
      ? ['End this ride?', 'The demo riders will be cleared.', 'End ride']
      : ride.captain
        ? ['End the ride for everyone?', `Everyone is disconnected, and keeps their own recording.${onEndAndCutOff ? ' You can also close the app for your partners until you let them back in.' : ''}`, 'End ride']
        : ['Leave this ride?', 'The others stop seeing you. Your own recording is saved.', 'Leave'];
    Alert.alert(title, detail, [
      { text: 'Keep riding', style: 'cancel' },
      ...ride.captain && onEndAndCutOff ? [{
        text: 'End and cut off partners',
        onPress: () => {
          setNote('Ending the ride…');
          onEndAndCutOff();
        },
      }] : [],
      { text: action, style: 'destructive', onPress: onEnd },
    ]);
  }

  /** To anyone, also people without the app. It says where the rider is now and does not keep updating. */
  async function shareProgress() {
    const { position } = ride.you;
    const message = [
      arrived ? `I have reached ${route.name}.`
        : `I am riding to ${route.name}. ${Math.round(metersLeft / 1000)} km left, arriving around ${arrivalTime.format(Date.now() + secondsLeft * 1000)}.`,
      position && `I am here now: https://www.google.com/maps/search/?api=1&query=${position.latitude.toFixed(5)},${position.longitude.toFixed(5)}`,
    ].filter(Boolean).join('\n');
    setPanel(null);
    await Share.share({ message }).catch(() => setNote('Could not open sharing.'));
  }

  function openNearby() {
    setLooking(null);
    setPlace(null);
    setStopProblem(null);
    setPanel('nearby');
  }

  async function addStop(found: FoundPlace) {
    if (!onAddStop || !looking) return;
    setAdding(true);
    setStopProblem(null);
    try {
      await onAddStop(found, stopKindOf(looking.kind), ride.you.distance);
      setPanel(null);
      setNote(ride.demo ? `Added ${found.name}` : `Added ${found.name}. Everyone has the new route.`);
    } catch (error) {
      setStopProblem(error instanceof Error ? error.message : 'Try again.');
    } finally {
      setAdding(false);
    }
  }

  function closePanels() {
    setPanel(null);
    if (selectedId) setCamera('follow');
  }

  function selectRider(riderId: string) {
    setPanel(null);
    setCamera({ riderId });
  }

  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (ride.alert) ride.dismissAlert();
      else if (panel === 'nearby' && place) setPlace(null);
      else if (panel === 'nearby' && looking) setLooking(null);
      else if (panel || selectedId) closePanels();
      else confirmEnd();
      return true;
    });
    return () => listener.remove();
  }, [panel, looking, place, ride.alert?.id, selectedId]);

  const newestMessage = ride.chat.at(-1)?.id;
  useEffect(() => {
    if (panel === 'chat') ride.readChat();
  }, [panel, newestMessage]);

  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(null), 4000);
    return () => clearTimeout(timer);
  }, [note]);

  function share(kind: StatusKind) {
    ride.shareStatus(kind);
    setPanel(null);
  }

  function sendMessage(message: string) {
    if (!ride.demo && ride.connection !== 'online') {
      setNote('No connection. Your message was not sent.');
      return false;
    }
    ride.sendMessage(message);
    return true;
  }

  function sendQuick(message: string) {
    setPanel(null);
    if (sendMessage(message)) setNote(ride.demo ? 'Demo only, not sent' : `Sent: ${message}`);
  }

  function regroup(stopId: string | null, place: string) {
    setPanel(null);
    if (stopId === null && !ride.demo && !ride.sharing) {
      setNote('Share your location first, so they can find you.');
      return;
    }
    if (!ride.demo && ride.connection !== 'online') {
      setNote('No connection. The group was not told.');
      return;
    }
    ride.regroup(stopId);
    setNote(ride.demo ? 'Demo only, not sent' : `Asked everyone to regroup ${place}`);
  }

  function shareJam(url: string | null) {
    setPanel(null);
    if (!ride.demo && ride.connection !== 'online') {
      setNote('No connection. The group was not told.');
      return;
    }
    ride.shareJam(url);
    setNote(ride.demo ? 'Demo only, not sent' : url ? 'Your group can join the Jam now' : 'The Jam is no longer shared');
  }

  function regrouped() {
    if (ride.connection === 'online') ride.regrouped();
    else setNote('No connection. Try again when you have signal.');
  }

  useEffect(() => {
    // They stopped sharing or left, so there is nothing to show any more.
    if (selectedId && !selected) setCamera('follow');
  }, [selectedId, selected === undefined]);

  const alert = ride.alert;
  const urgent = alert?.urgent ?? false;
  const about = ride.riders.find(({ id }) => id === alert?.riderId);
  const { regrouping } = ride;
  // For these two it is the place that matters, not how far away the captain is.
  const gap = alert?.kind === 'regroup' ? regrouping?.gap : alert?.kind !== 'plan' && alert?.kind !== 'jam' && about && !about.hidden && !about.offRoute && !ride.offRoute && gapPhrase(about.distance - ride.you.distance);
  // The detail of a real status is how far away they were then, which the live gap replaces.
  const detail = gap && alert && (alert.kind in statuses || alert.kind === 'stopped') ? null : alert?.detail || null;
  const upcoming = stops.filter(({ distance }) => distance > ride.you.distance);
  const needsPlace = !ride.demo && !ride.sharing && ride.you.status?.kind === 'help';
  const strip = (talking ? 'Talking… let go to send' : null)
    ?? note
    ?? (!ride.demo && ride.connection !== 'online' ? 'No connection. Showing where riders were last seen.' : null)
    ?? (!ride.located ? 'Waiting for GPS…' : null)
    ?? (ride.demo ? 'Demo: these riders are not real' : !ride.sharing ? 'Your location is not shared' : null);

  const barRow = (
    <View style={styles.barRow}>
      <RoundButton icon="close" size={52} label={ride.captain ? 'End ride' : 'Leave ride'} onPress={confirmEnd} />
      {ride.you.status ? (
        <Pill primary grow label="Ride on" onPress={ride.clearStatus} />
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${arrived ? 'Arrived' : `${formatDuration(secondsLeft)} left`}. ${panel === 'menu' ? 'Close the menu' : 'Open the menu'}`}
          onPress={() => setPanel(panel === 'menu' ? null : 'menu')}
          style={styles.barTime}
        >
          <Text style={styles.barTitle}>{arrived ? 'Arrived' : formatDuration(secondsLeft)}</Text>
          <Text style={text.body}>
            {arrived
              ? ride.captain ? 'End the ride when you’re ready' : 'The captain ends the ride'
              : `${Math.round(metersLeft / 1000)} km · ${arrivalTime.format(Date.now() + secondsLeft * 1000)}`}
          </Text>
        </Pressable>
      )}
      {ride.you.status?.kind === 'help' && (
        <RoundButton
          icon="call"
          size={52}
          label={`Call ${emergencyNumber}`}
          tint={color.danger}
          onPress={() => openUrl(`tel:${emergencyNumber}`)}
        />
      )}
      <RoundButton icon="groups" size={52} label="Riders" onPress={() => setPanel('riders')} />
    </View>
  );

  return (
    <View style={styles.screen}>
      <GroupMap
        route={route}
        detour={detour?.route}
        camera={camera}
        padding={wide ? { top, right, bottom: 0, left: mapLeft } : { top: belowBanner - 12, right: 0, bottom: selected ? 300 : barHeight, left: 0 }}
        stops={stops}
        riders={ride.riders}
        you={ride.located ? ride.you : undefined}
        now={ride.now}
        riding
        options={options}
        headingUp={headingUp}
        tints={tints}
        regroupAt={regrouping?.isStop ? null : regrouping?.place}
        onSelectRider={selectRider}
        onPan={() => setCamera((current) => typeof current === 'object' ? current : 'free')}
      />

      {alert && !urgent && alert.kind in statuses && <View pointerEvents="none" style={styles.scrim} />}

      <View style={[styles.side, { top: mapTop, right: right + 14 }]}>
        <RoundButton raised size={46} icon="search" label="Find a place nearby" onPress={openNearby} />
        <Compass
          rotation={headingUp && camera === 'follow' ? -(ride.you.position?.heading ?? positionAt(route, ride.you.distance).heading) : 0}
          label={headingUp ? 'Point the map north' : 'Turn the map with you'}
          onPress={() => {
            setHeadingUp(!headingUp);
            setCamera('follow');
          }}
        />
        <View>
          <RoundButton
            raised
            size={46}
            icon="chat-bubble-outline"
            label={ride.unread ? `Group chat, ${ride.unread} new` : 'Group chat'}
            onPress={() => setPanel('chat')}
          />
          {ride.unread > 0 && (
            <View pointerEvents="none" style={styles.unread}>
              <Text allowFontScaling={false} style={styles.unreadCount}>{ride.unread > 9 ? '9+' : ride.unread}</Text>
            </View>
          )}
        </View>
      </View>

      {!panel && !selected && (
        <>
          <View style={[styles.lower, wide ? { bottom: bottom + 16, left: mapLeft + 14, right: right + 14 } : { bottom: barHeight + 28 }]}>
            {camera !== 'follow' ? (
              <Pill icon="navigation" label="Re-center" onPress={() => setCamera('follow')} />
            ) : <View />}
            <RoundButton
              raised
              size={64}
              icon="record-voice-over"
              label="Share an update"
              tint={color.white}
              style={styles.updateButton}
              onPress={() => setPanel('update')}
            />
          </View>
          <View
            {...openMenu}
            style={[styles.bar, column, { paddingBottom: bottom + 12 }]}
            onLayout={({ nativeEvent }) => setBarHeight(nativeEvent.layout.height)}
          >
            <Handle label="Open the menu" onPress={() => setPanel('menu')} />
            {ride.you.status && (
              <View style={styles.barStatus}>
                <Text style={[styles.barTitle, ride.you.status.kind === 'help' && styles.urgentText]}>
                  {statuses[ride.you.status.kind].label}
                </Text>
                <Text style={text.body}>
                  {ride.demo ? 'Demo only, not sent'
                    : ride.statusSent ? 'Your group knows'
                      : ride.connection === 'online' ? 'Sending…' : 'Will be sent when you have a signal'}
                  {' · '}{formatAge(ride.now - ride.you.status.since).toLowerCase()}
                </Text>
              </View>
            )}
            <MusicBar />
            {barRow}
          </View>
        </>
      )}

      {panel && <Pressable accessibilityLabel="Close" style={styles.scrim} onPress={() => setPanel(null)} />}

      {!panel && !selected && (needsPlace ? (
        <View style={[styles.sharePrompt, { top: belowBanner }, column]}>
          <Text accessibilityLiveRegion="polite" style={styles.stripText}>The group cannot see where you are</Text>
          <Pill primary icon="my-location" label="Share my location" onPress={() => ride.setSharing(true)} />
        </View>
      ) : (
        <View pointerEvents="box-none" style={[styles.notes, { top: belowBanner }, column]}>
          {strip && (
            <View pointerEvents="none" style={styles.strip}>
              <Text accessibilityLiveRegion="polite" style={styles.stripText}>{strip}</Text>
            </View>
          )}
          {regrouping && (
            <View style={styles.regroup}>
              <View style={styles.regroupLine}>
                <Icon name="groups" size={26} tint={color.link} />
                <View style={styles.fill}>
                  <Text numberOfLines={2} style={text.strong}>{regrouping.title}</Text>
                  {regrouping.gap !== '' && <Text style={text.body}>{regrouping.gap}</Text>}
                </View>
                {regrouping.place && !ride.captain && (
                  <RoundButton
                    icon="directions"
                    label="Directions to the place to regroup"
                    style={styles.plain}
                    onPress={() => directionsTo(regrouping.place!)}
                  />
                )}
              </View>
              {ride.captain && <Pill label="Everyone is here" onPress={regrouped} />}
            </View>
          )}
        </View>
      ))}

      {alert ? (
        <View
          accessibilityLiveRegion="assertive"
          onLayout={measureBanner}
          style={[styles.banner, styles.besideMic, styles.alert, urgent && styles.urgent, { top: top + 8 }, column]}
        >
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              ride.dismissAlert();
              if (about && !about.hidden) selectRider(about.id);
            }}
            style={styles.alertBody}
          >
            <View style={styles.fill}>
              <View style={styles.bannerLine}>
                <Icon name={alertIcon(alert.kind)} size={24} tint={urgent ? color.white : color.onYellow} />
                <Text style={[styles.bannerTitle, !urgent && styles.dark]}>{alert.title}</Text>
              </View>
              <View style={styles.bannerLine}>
                {detail && (
                  <Text numberOfLines={2} style={[styles.bannerText, styles.shrink, !urgent && styles.dark]}>{detail}</Text>
                )}
                {gap && <Text style={[styles.tag, !urgent && styles.darkTag]}>{gap}</Text>}
              </View>
            </View>
            {about && <Avatar name={about.name} tint={tints[about.id]} size={36} />}
          </Pressable>
          <RoundButton
            icon="close"
            label="Dismiss alert"
            size={44}
            tint={urgent ? color.white : color.onYellow}
            style={styles.plain}
            onPress={ride.dismissAlert}
          />
        </View>
      ) : (
        <View onLayout={measureBanner} style={[styles.banner, styles.besideMic, { top: top + 8 }, column]}>
          {turn && !arrived && guided && <Icon name={turn.meters < 1000 ? turnIcons[turn.kind] : 'straight'} size={40} tint={color.white} />}
          <View style={styles.fill}>
            <Text numberOfLines={2} style={styles.bannerTitle}>
              {arrived ? `You’ve reached ${route.name}`
                : !guided || (ride.offRoute && !(turn && turn.meters < 1000)) ? 'You are off the route'
                  : turn && turn.meters < 1000 ? turn.text
                    : guidance.road ? `Stay on ${guidance.road}` : 'Follow the route'}
            </Text>
            {ride.offRoute && !arrived && !(detour && turn) && (
              <Text style={styles.bannerText}>{detour ? 'Follow the green line' : 'Head back to the blue line'}</Text>
            )}
            {!arrived && guided && turn && (
              <Text style={styles.bannerText}>{turn.meters < 1000 ? 'In' : 'Next turn in'} {formatGap(turn.meters)}</Text>
            )}
            {!arrived && !ride.offRoute && !turn && (
              <View style={styles.bannerLine}>
                <Text style={styles.bannerText}>{formatGap(guidance.metersToNext)} to</Text>
                <Text numberOfLines={1} style={[styles.tag, styles.shrink]}>{guidance.next}</Text>
              </View>
            )}
          </View>
        </View>
      )}

      {/* One button for both kinds of banner, so an alert that comes in does not cut off what is being said. */}
      <View style={[styles.mic, { top: top + 8 + (bannerHeight - micSize) / 2 }, wide && { left: columnLeft + columnWidth - micSize - 12, right: undefined }]}>
        {talk ? <TalkButton talk={talk} talking={talking} onTalking={setTalking} onProblem={setNote} /> : (
          <RoundButton
            size={micSize}
            icon="mic"
            label="Hold to talk"
            tint={color.blue}
            style={styles.plainWhite}
            onPress={() => setNote('In a real ride, hold this to talk to everyone')}
          />
        )}
      </View>

      {panel === 'menu' && (
        <RideMenu
          header={barRow}
          options={options}
          onOptions={(next) => {
            setOptions(next);
            saveMapOptions(next);
          }}
          onClose={() => setPanel(null)}
          items={[
            { icon: 'add-alert', title: 'Share an update', onPress: () => setPanel('update') },
            { icon: 'share', title: 'Share ride progress', onPress: () => void shareProgress() },
            { icon: 'chat-bubble-outline', title: ride.unread ? `Group chat · ${ride.unread} new` : 'Group chat', onPress: () => setPanel('chat') },
            { icon: 'add-location-alt', title: onAddStop ? 'Add a stop' : 'Find a place nearby', onPress: openNearby },
            { icon: 'queue-music', title: ride.jam ? `Music · ${ride.jam.host === 'You' ? 'your' : `${ride.jam.host}’s`} Jam` : 'Music', onPress: () => setPanel('music') },
            { icon: 'list', title: 'Directions', onPress: () => setPanel('directions') },
            {
              icon: 'alt-route',
              title: 'Show the whole route',
              onPress: () => {
                setPanel(null);
                setCamera('route');
              },
            },
            { icon: 'settings', title: 'Settings', onPress: () => setPanel('settings') },
          ]}
        />
      )}

      {panel === 'directions' && (
        <Sheet>
          <PanelTitle title="Directions" onClose={closePanels} />
          <Directions route={detour?.route ?? route} distance={detour?.distance ?? ride.you.distance} />
        </Sheet>
      )}

      {panel === 'music' && (
        <KeyboardAvoidingView pointerEvents="box-none" behavior="padding" style={StyleSheet.absoluteFill}>
          <View pointerEvents="box-none" style={styles.fill}>
            <Sheet>
              <PanelTitle title="Music" onClose={closePanels} />
              <MusicPanel jam={ride.jam} onShareJam={shareJam} />
            </Sheet>
          </View>
        </KeyboardAvoidingView>
      )}

      {panel === 'settings' && (
        <Sheet>
          <PanelTitle title="Settings" onClose={closePanels} />
          <RideSettings />
        </Sheet>
      )}

      {panel === 'chat' && (
        <KeyboardAvoidingView pointerEvents="box-none" behavior="padding" style={StyleSheet.absoluteFill}>
          <View pointerEvents="box-none" style={styles.fill}>
            <Chat
              messages={ride.chat}
              you={ride.you.id}
              tints={tints}
              quick={quickMessages}
              note={ride.demo ? 'Demo: nothing is sent' : ride.connection === 'online' ? null : 'No connection. Messages cannot be sent now.'}
              onSend={sendMessage}
              onClose={closePanels}
            />
          </View>
        </KeyboardAvoidingView>
      )}

      {panel === 'nearby' && (
        <Sheet
          footer={place && (
            <>
              {onAddStop
                ? <Pill primary grow icon="add-location-alt" label={adding ? 'Finding the way…' : 'Add as a stop'} disabled={adding} onPress={() => void addStop(place)} />
                : <Pill primary grow icon="chat" label="Ask the group to stop here" onPress={() => sendQuick(`Can we stop at ${place.name}? ${whereIs(place)}`.slice(0, 300))} />}
              <Pill icon="directions" label="Google Maps" onPress={() => directionsTo(place)} />
            </>
          )}
        >
          <PanelTitle
            title={place?.name ?? looking?.title ?? (onAddStop ? 'Add a stop' : 'Find nearby')}
            onBack={place ? () => setPlace(null) : looking ? () => setLooking(null) : undefined}
            onClose={closePanels}
          />
          {place ? (
            <>
              <Text style={text.strong}>{whereIs(place)}</Text>
              {place.detail !== '' && <Text style={text.body}>{place.detail}</Text>}
              <Text style={[text.body, styles.label]}>
                {onAddStop ? 'The route changes to go there, then carries on as before. Everyone in the ride is told.'
                  : 'Only the captain can change the route. Your question goes to the group chat.'}
              </Text>
              <Problem>{stopProblem}</Problem>
            </>
          ) : looking ? (
            <NearbyList
              choice={looking}
              around={ride.offRoute && ride.you.position ? { near: ride.you.position } : { route, distance: ride.you.distance, riding: true }}
              onChoose={(found) => {
                setStopProblem(null);
                setPlace(found);
              }}
            />
          ) : nearbyPlaces.map((choice) => (
            <Row key={choice.kind} icon={choice.icon} title={choice.title} onPress={() => setLooking(choice)} />
          ))}
        </Sheet>
      )}

      {panel === 'update' && (
        <Sheet>
          <PanelTitle title="Share an update" onClose={closePanels} />
          <View style={styles.tiles}>
            <StatusTile kind="restroom" onPress={() => share('restroom')} />
            <StatusTile kind="fuel" onPress={() => share('fuel')} />
            <StatusTile kind="food" onPress={() => share('food')} />
            <StatusTile kind="break" onPress={() => share('break')} />
            <StatusTile wide kind="help" onPress={() => share('help')} />
          </View>
          <Text style={[text.body, styles.label]}>Quick message</Text>
          <View style={styles.chips}>
            {quickMessages.map((message) => (
              <Chip key={message} label={message} chosen={false} onPress={() => sendQuick(message)} />
            ))}
          </View>
          {ride.captain && (
            <>
              <Text style={[text.body, styles.label]}>Regroup</Text>
              <View style={styles.chips}>
                <Chip label="Here, where I am" chosen={false} onPress={() => regroup(null, 'where you are')} />
                {upcoming.map((stop) => (
                  <Chip key={stop.id} label={stop.label} chosen={false} onPress={() => regroup(stop.id, `at ${stop.label}`)} />
                ))}
              </View>
              {onChange && (
                <Row icon="alt-route" title="Change the ride" detail="Stops, route or name. Best done while standing still." onPress={onChange} />
              )}
            </>
          )}
        </Sheet>
      )}

      {panel === 'riders' && (
        <Sheet>
          <PanelTitle title="Ride Together" onClose={closePanels} />
          <Row
            icon="zoom-out-map"
            title="See everyone on the map"
            onPress={() => {
              setPanel(null);
              setCamera('group');
            }}
          />
          {inRoadOrder([ride.you, ...ride.riders]).map((rider, index, all) => (
            <View key={rider.id} style={styles.rider}>
              <View style={styles.chain}>
                {index > 0 && <View style={[styles.link, styles.linkUp]} />}
                {index < all.length - 1 && <View style={[styles.link, styles.linkDown]} />}
                <Avatar name={rider.name} tint={tints[rider.id]} size={44} />
              </View>
              <View style={[styles.riderRow, index < all.length - 1 && styles.divided]}>
                <Pressable
                  accessibilityRole="button"
                  disabled={rider.id === ride.you.id || rider.hidden}
                  onPress={() => selectRider(rider.id)}
                  style={styles.riderText}
                >
                  <Text style={text.strong}>
                    {rider.id === ride.you.id && !ride.demo ? `${rider.name} (you)` : rider.name}{ride.demo ? '' : rider.captain ? ' · Captain' : ' · Partner'}
                  </Text>
                  <Text style={text.body}>
                    {rider.id === ride.you.id
                      ? ride.demo ? 'Nothing is sent in the demo' : ride.sharing ? 'Sharing your location' : 'Not sharing your location'
                      : riderSummary(rider, ride.you, ride.now)}
                  </Text>
                </Pressable>
                {rider.id !== ride.you.id && (
                  <>
                    {(ride.demo || rider.phone) && (
                      <RoundButton icon="call" label={`Call ${rider.name}`} style={styles.plain} onPress={() => call(rider)} />
                    )}
                    {!rider.hidden && (
                      <RoundButton
                        icon="directions"
                        label={`Directions to ${rider.name}`}
                        style={styles.plain}
                        onPress={() => openDirections(route, rider)}
                      />
                    )}
                  </>
                )}
                {rider.id === ride.you.id && !ride.demo && (
                  <Switch
                    accessibilityLabel="Share my live location"
                    value={ride.sharing}
                    onValueChange={ride.setSharing}
                    trackColor={{ true: color.blue, false: color.switchOff }}
                    thumbColor={color.white}
                  />
                )}
              </View>
            </View>
          ))}
          {ride.recent.length > 0 && <Text accessibilityRole="header" style={[text.strong, styles.label]}>Recent updates</Text>}
          {ride.recent.map(({ id, kind, title, detail: more, at }) => (
            <View key={id} style={styles.update}>
              <Icon name={alertIcon(kind)} tint={kind === 'help' ? color.danger : color.muted} />
              <View style={styles.fill}>
                <Text style={text.strong}>{title}</Text>
                <Text style={text.body}>{[more, formatAge((Date.now() - at) / 1000)].filter(Boolean).join(' · ')}</Text>
              </View>
            </View>
          ))}
        </Sheet>
      )}

      {selected && !panel && (
        <Sheet
          footer={(
            <>
              <Pill primary grow icon="directions" label="Directions" onPress={() => openDirections(route, selected)} />
              {(ride.demo || selected.phone) && <Pill primary grow icon="call" label="Call" onPress={() => call(selected)} />}
            </>
          )}
        >
          <PanelTitle
            title={selected.name}
            avatar={<Avatar name={selected.name} tint={tints[selected.id]} size={44} />}
            onClose={closePanels}
          />
          <Detail
            icon={selectedStatus ? statuses[selectedStatus.kind].icon : selectedLost ? 'signal-wifi-off' : selected.stoppedSince ? 'pause-circle-outline' : 'two-wheeler'}
            title={selectedStatus ? statuses[selectedStatus.kind].label : selectedLost ? 'No signal' : selected.stoppedSince ? `Stopped for ${formatDuration(ride.now - selected.stoppedSince)}` : 'Riding'}
            detail={`Updated ${formatAge(ride.now - (selectedStatus?.since ?? selected.seenAt)).toLowerCase()}`}
          />
          <Detail
            icon="place"
            title={selected.offRoute
              ? selectedLost ? 'Last seen off the route' : 'Off the route'
              : `${selectedLost ? 'Last seen on' : 'On'} ${guidanceAt(route, selected.distance).road || 'the route'}`}
            detail={selected.offRoute ? 'Tap Directions to find them' : [
              // An old position says nothing about the gap now.
              !selectedLost && gapPhrase(selected.distance - ride.you.distance),
              `${formatGap(selected.distance)} from the start`,
            ].filter(Boolean).join(' · ')}
          />
        </Sheet>
      )}
    </View>
  );
}

function riderSummary(rider: RiderState, you: RiderState, now: number) {
  if (rider.hidden) return rider.status ? `${statuses[rider.status.kind].label} · location not shared` : 'Location not shared';
  const gap = rider.offRoute ? 'Off the route' : gapPhrase(rider.distance - you.distance);
  if (hasLostSignal(rider, now)) {
    const lost = `No signal · last seen ${formatAge(now - rider.seenAt).toLowerCase()}`;
    return rider.status?.kind === 'help' ? `Need help · ${lost}` : lost;
  }
  if (rider.status) return `${gap} · ${statuses[rider.status.kind].label}`;
  return rider.stoppedSince ? `${gap} · Stopped for ${formatDuration(now - rider.stoppedSince)}` : gap;
}

function openDirections(route: Route, rider: RiderState) {
  directionsTo(rider.position ?? positionAt(route, rider.distance));
}

function directionsTo({ latitude, longitude }: Coordinate) {
  openUrl(`https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}&travelmode=two-wheeler`);
}

function call({ name, phone }: RiderState) {
  if (phone) openUrl(`tel:${phone.replace(/[^\d+]/g, '')}`);
  else Alert.alert(`${name} is a demo rider`, 'You can call friends who add their number.');
}

function alertIcon(kind: AlertKind): IconName {
  return kind in statuses ? statuses[kind as StatusKind].icon : alertIcons[kind as keyof typeof alertIcons];
}

/** Hold to talk. Holding works better than two taps with gloves on, because letting go always stops it. */
function TalkButton({ talk, talking, onTalking, onProblem }: {
  talk: Talk;
  talking: boolean;
  onTalking: (talking: boolean) => void;
  onProblem: (message: string) => void;
}) {
  const styles = useStyles();
  const color = useColors();
  // The ride can end, or an alert can open, while the button is held. Then nothing reports the release.
  useEffect(() => talk.cancel, []);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={talking ? 'Talking. Let go to send' : 'Hold to talk'}
      onPressIn={() => {
        onTalking(true);
        talk.start().then((started) => onTalking(started), (error: Error) => {
          onTalking(false);
          onProblem(error.message);
        });
      }}
      onPressOut={() => {
        onTalking(false);
        talk.stop().catch((error: Error) => onProblem(error.message));
      }}
      hitSlop={10}
      style={[styles.talk, talking && styles.talking]}
    >
      <Icon name="mic" size={28} tint={talking ? color.white : color.blue} />
    </Pressable>
  );
}

function PanelTitle({ title, avatar, onBack, onClose }: { title: string; avatar?: React.ReactNode; onBack?: () => void; onClose: () => void }) {
  const styles = useStyles();
  const text = useText();
  return (
    <View style={styles.panelTitle}>
      {onBack && <RoundButton icon="arrow-back" label="Back" style={styles.plain} onPress={onBack} />}
      {avatar}
      <Text accessibilityRole="header" numberOfLines={1} style={[text.title, styles.fill]}>{title}</Text>
      <RoundButton icon="close" label="Close" onPress={onClose} />
    </View>
  );
}

function Detail({ icon, title, detail }: { icon: Parameters<typeof Icon>[0]['name']; title: string; detail: string }) {
  const styles = useStyles();
  const text = useText();
  return (
    <View style={styles.detail}>
      <Icon name={icon} size={26} />
      <View style={styles.fill}>
        <Text style={text.strong}>{title}</Text>
        <Text style={text.body}>{detail}</Text>
      </View>
    </View>
  );
}

const micSize = 52;

const useStyles = themed((color) => ({
  screen: { flex: 1, backgroundColor: color.tile },
  fill: { flex: 1 },
  shrink: { flexShrink: 1 },
  plain: { borderWidth: 0, backgroundColor: 'transparent' },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0, 0, 0, 0.45)' },
  banner: {
    position: 'absolute',
    left: 8,
    right: 8,
    minHeight: 84,
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: color.green,
    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.25)',
  },
  besideMic: { paddingRight: micSize + 24 },
  mic: { position: 'absolute', right: 20 },
  plainWhite: { borderWidth: 0, backgroundColor: color.white },
  alert: { backgroundColor: color.yellow },
  alertBody: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  urgent: { backgroundColor: color.red },
  bannerLine: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  bannerTitle: { flexShrink: 1, color: color.white, fontSize: 22, fontWeight: '500' },
  bannerText: { color: color.white, fontSize: 17 },
  dark: { color: color.onYellow },
  tag: {
    paddingHorizontal: 8,
    paddingVertical: 1,
    borderWidth: 1,
    borderRadius: 7,
    borderColor: 'rgba(255, 255, 255, 0.55)',
    color: color.white,
    fontSize: 16,
  },
  darkTag: { color: color.onYellow, borderColor: 'rgba(31, 31, 31, 0.5)' },
  notes: { position: 'absolute', left: 14, right: 84, alignItems: 'flex-start', gap: 8 },
  regroup: {
    alignSelf: 'stretch',
    padding: 12,
    gap: 8,
    borderRadius: 18,
    backgroundColor: color.raised,
    boxShadow: '0 1px 5px rgba(0, 0, 0, 0.28)',
  },
  regroupLine: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  update: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 8 },
  strip: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 18,
    backgroundColor: 'rgba(31, 31, 31, 0.88)',
  },
  sharePrompt: { position: 'absolute', left: 14, right: 84, padding: 14, gap: 10, borderRadius: 18, backgroundColor: 'rgba(31, 31, 31, 0.88)' },
  stripText: { color: color.white, fontSize: 14 },
  talk: {
    width: micSize,
    height: micSize,
    borderRadius: micSize / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.white,
  },
  talking: { backgroundColor: color.red },
  label: { marginTop: 16, marginBottom: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  side: { position: 'absolute', gap: 12 },
  unread: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 5,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.red,
  },
  unreadCount: { color: color.white, fontSize: 12, fontWeight: '700' },
  lower: {
    position: 'absolute',
    left: 14,
    right: 14,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
  },
  updateButton: { backgroundColor: color.blue },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    gap: 6,
    backgroundColor: color.background,
    boxShadow: '0 -2px 10px rgba(0, 0, 0, 0.18)',
  },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  barTime: { flex: 1, minHeight: 52, alignItems: 'center', justifyContent: 'center' },
  barStatus: { gap: 2, alignItems: 'center' },
  barTitle: { color: color.goText, fontSize: 21, fontWeight: '500' },
  urgentText: { color: color.danger },
  panelTitle: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  rider: { flexDirection: 'row', gap: 14 },
  chain: { width: 44, alignItems: 'center', justifyContent: 'center' },
  link: {
    position: 'absolute',
    left: 21,
    height: '50%',
    borderLeftWidth: 1,
    borderStyle: 'dashed',
    borderColor: color.muted,
  },
  linkUp: { top: 0 },
  linkDown: { bottom: 0 },
  riderRow: { flex: 1, minHeight: 76, flexDirection: 'row', alignItems: 'center' },
  riderText: { flex: 1, minHeight: 76, justifyContent: 'center' },
  divided: { borderBottomWidth: 1, borderBottomColor: color.border },
  detail: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 14 },
}));
