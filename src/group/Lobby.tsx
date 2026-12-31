import { useEffect, useState } from 'react';
import {
  Alert, BackHandler, Linking, Platform, Pressable, Share, Switch, Text, View,
} from 'react-native';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useKeepAwake } from 'expo-keep-awake';
import { useLayout } from '../layout';
import type { LiveAlert, RecentUpdate } from '../live/liveView';
import type { RideSnapshot } from '../live/protocol';
import { meetingTime, planMessage } from '../plan/planText';
import { themed, useColors } from '../theme';
import { formatAge, type Route } from './groupRide';
import { GroupMap } from './GroupMap';
import { openUrl } from './openUrl';
import { mapStop } from './PlanRide';
import { QrCode } from './QrCode';
import { Icon, Person, Pill, Problem, RoundButton, Row, Sheet, SheetTitle, useText } from './ui';

export function Lobby({
  ride, route, you, inviteLink, online, sharing, justCreated, alert, changed, onSharing, onStart, onChange, onRemove, onBack, onLeave,
}: {
  ride: RideSnapshot;
  route: Route;
  you: string;
  inviteLink: string;
  online: boolean;
  sharing: boolean;
  justCreated: boolean;
  /** Something that just happened. */
  alert: LiveAlert | null;
  /** The last thing the captain changed. */
  changed: RecentUpdate | null;
  onSharing: (on: boolean) => void;
  onStart: () => void;
  onChange: () => void;
  onRemove: (riderId: string) => void;
  /** Keeps the ride, and shows the rest of the app. */
  onBack: () => void;
  onLeave: () => void;
}) {
  const styles = useStyles();
  const text = useText();
  const color = useColors();
  // There is no push service, so a sleeping phone would miss the start.
  useKeepAwake();
  const { wide, mapLeft, insets: { top, left, right } } = useLayout();
  const [inviting, setInviting] = useState(justCreated);
  const [sheetHeight, setSheetHeight] = useState(300);
  const { plan } = ride;
  const captain = ride.riders.some(({ id, captain: leads }) => leads && id === you);
  const message = planMessage(plan, inviteLink);

  function confirmLeave() {
    Alert.alert('Leave this ride?', captain && ride.riders.length > 1
      ? 'The rider who joined first after you becomes captain.'
      : 'Your name is removed from the ride.', [
      { text: 'Stay', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: onLeave },
    ]);
  }

  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (inviting) setInviting(false);
      else onBack();
      return true;
    });
    return () => listener.remove();
  }, [inviting]);

  function confirmStart() {
    const missing = ride.riders.filter((rider) => !rider.online).length;
    if (!missing) {
      onStart();
      return;
    }
    Alert.alert('Start now?', `${missing === 1 ? '1 rider does' : `${missing} riders do`} not have the app open. They join in when they open it.`, [
      { text: 'Wait', style: 'cancel' },
      { text: 'Start', onPress: onStart },
    ]);
  }

  return (
    <View style={styles.screen}>
      <GroupMap
        route={route}
        camera="route"
        stops={plan.stops.map(mapStop)}
        padding={wide ? { top: top + 60, right, bottom: 0, left: mapLeft } : { top: top + 60, right: 0, bottom: sheetHeight, left: 0 }}
      />
      <View style={[styles.titleBar, { paddingTop: top + 6, paddingLeft: left + 6, paddingRight: right + 6 }]}>
        <RoundButton icon="arrow-back" label="Back" style={styles.plain}
          onPress={inviting ? () => setInviting(false) : onBack} />
        <Text accessibilityRole="header" numberOfLines={1} style={[text.title, styles.fill]}>{plan.name || 'Ride Together'}</Text>
      </View>

      {inviting ? (
        <Sheet
          style={styles.inviteSheet}
          onHeight={setSheetHeight}
          footer={<Pill primary grow label="Go to ride" onPress={() => setInviting(false)} />}
        >
          {justCreated && <View style={styles.check}><Icon name="check" size={28} tint={color.white} /></View>}
          <Text accessibilityRole="header" style={[text.title, styles.centered]}>{justCreated ? 'Ride created' : 'Invite riders'}</Text>
          <Text style={[text.body, styles.centered]}>Friends can join with this code, the link, or by scanning the QR code.</Text>
          <Text selectable accessibilityLabel={`Ride code ${[...ride.code].join(' ')}`} style={styles.code}>{ride.code}</Text>
          <View style={styles.apps}>
            <ShareApp label="WhatsApp" tint="#25D366" onPress={() => send(`https://wa.me/?text=${encodeURIComponent(message)}`, message)}>
              <MaterialCommunityIcons name="whatsapp" size={30} color={color.white} />
            </ShareApp>
            <ShareApp
              label="Messages"
              tint={color.blue}
              onPress={() => send(`sms:${Platform.OS === 'ios' ? '&' : '?'}body=${encodeURIComponent(message)}`, message)}
            >
              <Icon name="sms" size={26} tint={color.white} />
            </ShareApp>
            <ShareApp
              label="Telegram"
              tint="#229ED9"
              onPress={() => send(`https://t.me/share/url?url=${encodeURIComponent(inviteLink)}&text=${encodeURIComponent(message)}`, message)}
            >
              <FontAwesome name="telegram" size={30} color={color.white} />
            </ShareApp>
            <ShareApp label="More" tint={color.field} onPress={() => share(message)}><Icon name="more-horiz" size={26} /></ShareApp>
          </View>
          <QrCode value={inviteLink} label={`QR code to join ride ${ride.code}`} />
        </Sheet>
      ) : (
        <Sheet
          style={styles.lobbySheet}
          onHeight={setSheetHeight}
          footer={(
            <>
              {captain && <Pill primary icon="navigation" label="Start" disabled={!online} onPress={confirmStart} />}
              <Pill icon="person-add-alt" label="Invite" onPress={() => setInviting(true)} />
              {captain && <Pill icon="edit" label="Change" onPress={onChange} />}
            </>
          )}
        >
          <SheetTitle title={plan.route.name} />
          <Text style={text.body}>From {plan.route.start} · {Math.round(plan.route.meters / 1000)} km</Text>
          {(plan.meetAt || plan.meetPlace !== '') && (
            <Text style={text.strong}>
              Meet {[plan.meetAt && meetingTime(plan.meetAt), plan.meetPlace && `at ${plan.meetPlace}`].filter(Boolean).join(' ')}
            </Text>
          )}
          {plan.stops.length > 0 && <Text style={text.body}>Stops: {plan.stops.map(({ label }) => label).join(', ')}</Text>}
          {changed && !captain && (
            <Text style={[text.body, styles.wait]}>
              {changed.title} {formatAge((Date.now() - changed.at) / 1000).toLowerCase()}. {changed.detail}
            </Text>
          )}
          {!captain && (
            <Text style={[text.body, styles.wait]}>On the day, keep the app open at the meeting place. The ride appears when the captain starts it.</Text>
          )}
          {!online && <Problem>No connection to the ride. Trying again…</Problem>}
          {alert?.kind === 'no-signal' && <Problem>{`${alert.title}. ${alert.detail}`}</Problem>}
          {(alert?.kind === 'joined' || alert?.kind === 'left') && (
            <Text accessibilityLiveRegion="polite" style={[text.body, styles.wait]}>{alert.title}</Text>
          )}
          <View style={styles.consent}>
            <View style={styles.fill}>
              <Text style={text.strong}>Share my live location</Text>
              <Text style={text.body}>Only with the riders below, from the start until the ride ends. You can stop at any time.</Text>
            </View>
            <Switch
              accessibilityLabel="Share my live location"
              value={sharing}
              onValueChange={onSharing}
              trackColor={{ true: color.blue, false: color.switchOff }}
              thumbColor={color.white}
            />
          </View>
          <Row
            icon="directions"
            title="Directions to the start"
            onPress={() => {
              const [latitude, longitude] = plan.route.coordinates[0];
              openUrl(`https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}&travelmode=two-wheeler`);
            }}
          />
          <Text style={[text.body, styles.participants]}>
            {ride.riders.length === 1 ? 'Only you so far' : `${ride.riders.length} riders`}
          </Text>
          {ride.riders.map((rider) => (
            <Person
              key={rider.id}
              name={rider.id === you ? `${rider.name} (you)` : rider.name}
              detail={[
                rider.captain ? 'Captain' : 'Partner',
                rider.online ? 'Ready' : 'App closed',
                rider.sharing && 'Will share location',
              ].filter(Boolean).join(' · ')}
              tint={rider.color}
              trailing={captain && rider.id !== you && (
                <RoundButton
                  icon="person-remove"
                  label={`Remove ${rider.name}`}
                  tint={color.muted}
                  style={styles.plain}
                  onPress={() => Alert.alert(`Remove ${rider.name}?`, 'They would need the code to join again.', [
                    { text: 'Keep', style: 'cancel' },
                    { text: 'Remove', style: 'destructive', onPress: () => onRemove(rider.id) },
                  ])}
                />
              )}
            />
          ))}
          <View style={styles.leave}><Pill icon="logout" label="Leave ride" onPress={confirmLeave} /></View>
        </Sheet>
      )}
    </View>
  );
}

async function share(message: string) {
  try {
    await Share.share({ message });
  } catch {
    Alert.alert('Could not open sharing', 'Try again.');
  }
}

function send(url: string, message: string) {
  Linking.openURL(url).catch(() => share(message));
}

function ShareApp({ label, tint, children, onPress }: {
  label: string;
  tint: string;
  children: React.ReactNode;
  onPress: () => void;
}) {
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.app}>
      <View style={[styles.appIcon, { backgroundColor: tint }]}>{children}</View>
      <Text style={styles.appLabel}>{label}</Text>
    </Pressable>
  );
}

const useStyles = themed((color) => ({
  screen: { flex: 1, backgroundColor: color.tile },
  fill: { flex: 1 },
  centered: { textAlign: 'center' },
  plain: { borderWidth: 0, backgroundColor: 'transparent' },
  titleBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 6,
    paddingHorizontal: 6,
    backgroundColor: color.background,
  },
  inviteSheet: { maxHeight: '86%' },
  lobbySheet: { maxHeight: '62%' },
  check: {
    width: 52,
    height: 52,
    marginBottom: 12,
    borderRadius: 26,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.success,
  },
  code: {
    marginTop: 12,
    alignSelf: 'center',
    color: color.link,
    fontSize: 38,
    fontWeight: '700',
    letterSpacing: 8,
  },
  apps: { flexDirection: 'row', justifyContent: 'space-between', marginVertical: 16 },
  app: { flex: 1, alignItems: 'center', gap: 6 },
  appIcon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  appLabel: { color: color.muted, fontSize: 13 },
  wait: { marginTop: 8 },
  leave: { marginTop: 14, alignItems: 'flex-start' },
  consent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: color.border,
  },
  participants: { marginTop: 14 },
}));
