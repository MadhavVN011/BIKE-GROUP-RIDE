import { useEffect, useState } from 'react';
import { ActivityIndicator, BackHandler, KeyboardAvoidingView, ScrollView, Text, View } from 'react-native';
import { CameraView } from 'expo-camera';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { parseInvite, type RidePreview } from '../live/protocol';
import { meetingTime } from '../plan/planText';
import { themed, useColors } from '../theme';
import { Field, Pill, Problem, RoundButton, Row, useText } from './ui';

export function JoinRide({ invite, busy, problem, preview, onJoin, onBack }: {
  /** A code from an invite link, or empty. */
  invite: string;
  busy: boolean;
  problem: string | null;
  preview: (code: string) => Promise<RidePreview>;
  onJoin: (code: string) => void;
  onBack: () => void;
}) {
  const styles = useStyles();
  const text = useText();
  const color = useColors();
  const insets = useSafeAreaInsets();
  const [entry, setEntry] = useState(invite);
  const [ride, setRide] = useState<RidePreview | null>(null);
  const [looking, setLooking] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const code = parseInvite(entry);

  useEffect(() => setEntry(invite), [invite]);

  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => listener.remove();
  }, []);

  useEffect(() => {
    const scanned = CameraView.onModernBarcodeScanned(({ data }) => {
      if (parseInvite(data)) setEntry(data);
      else setTrouble('That QR code is not a ride invite.');
    });
    return () => scanned.remove();
  }, []);

  useEffect(() => {
    setRide(null);
    setTrouble(null);
    setLooking(code !== null);
    if (!code) return;
    let current = true;
    preview(code).then((found) => {
      if (!current) return;
      setRide(found);
      setLooking(false);
    }, (error: Error) => {
      if (!current) return;
      setTrouble(error.message);
      setLooking(false);
    });
    return () => {
      current = false;
    };
  }, [code, attempt]);

  const ended = ride?.phase === 'ended';

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.screen}>
      <View style={[styles.fill, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 12, paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View style={styles.head}>
        <RoundButton icon="arrow-back" label="Back" style={styles.plain} onPress={onBack} />
        <Text accessibilityRole="header" style={text.title}>Join a ride</Text>
      </View>
      <ScrollView style={styles.fill} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Field
          label="Ride code or link"
          value={entry}
          onChangeText={setEntry}
          autoCapitalize="characters"
          autoCorrect={false}
          style={styles.code}
        />
        {CameraView.isModernBarcodeScannerAvailable && (
          <Row
            icon="qr-code-scanner"
            title="Scan a QR code"
            detail="From the captain’s phone"
            onPress={() => {
              setTrouble(null);
              CameraView.launchScanner({ barcodeTypes: ['qr'] })
                .catch(() => setTrouble('The scanner could not open. Type the code instead.'));
            }}
          />
        )}
        {looking && <ActivityIndicator color={color.link} style={styles.waiting} accessibilityLabel="Looking for the ride" />}
        {ride && (
          <View style={styles.ride}>
            <Text style={text.title}>{ride.name || `Ride to ${ride.destination}`}</Text>
            <Text style={text.body}>
              {ride.start} → {ride.destination} · {Math.round(ride.meters / 1000)} km
            </Text>
            <Text style={text.body}>
              Captain {ride.captain} · {ride.riders === 1 ? '1 rider' : `${ride.riders} riders`}
            </Text>
            {(ride.meetAt || ride.meetPlace) && (
              <Text style={text.strong}>
                Meet {[ride.meetAt && meetingTime(ride.meetAt), ride.meetPlace && `at ${ride.meetPlace}`].filter(Boolean).join(' ')}
              </Text>
            )}
            {ride.phase === 'live' && <Text style={styles.live}>Riding now</Text>}
            {ended && <Text style={text.body}>This ride has ended.</Text>}
          </View>
        )}
        <Problem>{problem ?? trouble}</Problem>
        {code && !ride && !looking && <Pill icon="refresh" label="Try again" onPress={() => setAttempt(attempt + 1)} />}
      </ScrollView>
      <View style={styles.footer}>
        <Pill
          primary
          grow
          label={busy ? 'Joining…' : 'Join ride'}
          disabled={!code || !ride || ended || busy}
          onPress={() => code && onJoin(code)}
        />
      </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const useStyles = themed((color) => ({
  screen: { flex: 1, backgroundColor: color.background },
  fill: { flex: 1 },
  plain: { borderWidth: 0, backgroundColor: 'transparent' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 6 },
  body: { padding: 18, gap: 10 },
  code: { fontSize: 22, letterSpacing: 2 },
  waiting: { marginVertical: 12 },
  ride: { padding: 18, gap: 6, borderRadius: 16, backgroundColor: color.field },
  live: { color: color.goText, fontSize: 16, fontWeight: '600' },
  footer: { flexDirection: 'row', paddingHorizontal: 18 },
}));
