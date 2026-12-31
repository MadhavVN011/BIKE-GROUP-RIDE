import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, KeyboardAvoidingView, Pressable, Share, Switch, Text, View } from 'react-native';
import { account } from '../live/account';
import { limits, type Partner } from '../live/protocol';
import { riderColors } from '../profile';
import { themed, useColors } from '../theme';
import { formatAge } from './groupRide';
import { Avatar, Field, Pill, Problem, Sheet, SheetTitle, useText } from './ui';

/** Where the captain decides who may use the app. */
export function Partners({ onBack }: { onBack: () => void }) {
  const styles = useStyles();
  const text = useText();
  const color = useColors();
  const [partners, setPartners] = useState<Partner[] | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function run(work: () => Promise<Partner[]>) {
    setBusy(true);
    setProblem(null);
    try {
      setPartners(await work());
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void run(account.partners);
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => listener.remove();
  }, []);

  const add = () => run(async () => {
    const { code } = await account.addPartner(name.trim());
    setName('');
    giveCode(name.trim(), code);
    return account.partners();
  });

  function open({ id, name: partner }: Partner) {
    Alert.alert(partner, 'A new code signs out the phone they use now.', [
      { text: 'Close', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => void run(() => account.removePartner(id)),
      },
      {
        text: 'New code',
        onPress: () => void run(async () => {
          giveCode(partner, (await account.newCode(id)).code);
          return account.partners();
        }),
      },
    ]);
  }

  function cutOffAll() {
    Alert.alert('Cut off every partner?', 'The app closes on their phones, and anyone in a ride is disconnected. You can let them back in at any time.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Cut off everyone', style: 'destructive', onPress: () => void run(() => account.setCutOff(null, true)) },
    ]);
  }

  const someIn = partners?.some(({ cutOff }) => !cutOff) ?? false;
  const someOut = partners?.some(({ cutOff }) => cutOff) ?? false;
  return (
    <KeyboardAvoidingView behavior="padding" style={styles.fill}>
      <View style={styles.fill}>
        <Sheet page
          style={styles.sheet}
          footer={someIn || someOut ? (
            <>
              {someOut && <Pill grow label="Let everyone in" disabled={busy} onPress={() => void run(() => account.setCutOff(null, false))} />}
              {someIn && <Pill grow icon="lock-outline" label="Cut off everyone" disabled={busy} onPress={cutOffAll} />}
            </>
          ) : undefined}
        >
          <SheetTitle title="Partners" onBack={onBack} />
          <Text style={text.body}>Only you and the partners you add can use the app. Turn someone off, and the app closes on their phone.</Text>
          <View style={styles.add}>
            <View style={styles.fill}>
              <Field label="Partner’s name" value={name} maxLength={limits.name} onChangeText={setName} />
            </View>
            <Pill primary icon="person-add-alt" label="Add" disabled={!name.trim() || busy} onPress={() => void add()} />
          </View>
          <Problem>{problem}</Problem>
          {!partners && busy && <ActivityIndicator color={color.link} accessibilityLabel="Loading" />}
          {!partners && !busy && <Pill icon="refresh" label="Try again" onPress={() => void run(account.partners)} />}
          {partners?.length === 0 && <Text style={text.body}>No partners yet. Add a friend, then send them their code.</Text>}
          {partners?.map((partner, index) => (
            <View key={partner.id} style={styles.partner}>
              <Pressable accessibilityRole="button" accessibilityHint="New code or remove" onPress={() => open(partner)} style={styles.who}>
                <Avatar name={partner.name} tint={riderColors[index % riderColors.length]} />
                <View style={styles.fill}>
                  <Text style={text.strong}>{partner.name}</Text>
                  <Text style={text.body}>{summary(partner)}</Text>
                </View>
              </Pressable>
              <Switch
                accessibilityLabel={`${partner.name} can use the app`}
                value={!partner.cutOff}
                disabled={busy}
                onValueChange={(allowed) => void run(() => account.setCutOff(partner.id, !allowed))}
                trackColor={{ true: color.blue, false: color.switchOff }}
                thumbColor={color.white}
              />
            </View>
          ))}
        </Sheet>
      </View>
    </KeyboardAvoidingView>
  );
}

function summary({ cutOff, seenAt }: Partner) {
  if (cutOff) return 'Cut off';
  // The server only notes it every ten minutes.
  return seenAt ? `Used the app ${formatAge((Date.now() - seenAt) / 1000).toLowerCase()}` : 'Has not signed in yet';
}

/** The code is shown once, because the server only keeps a fingerprint of it. */
function giveCode(name: string, code: string) {
  Alert.alert(`Code for ${name}`, `${code}\n\nSend it now. It is not shown again, but you can always make a new one.`, [
    { text: 'Done', style: 'cancel' },
    {
      text: 'Send',
      onPress: () => void Share.share({
        message: `Hi ${name}! Open the Bike Ride Group app and sign in with this code: ${code}\nIt is only for you and works on one phone.`,
      }).catch(() => Alert.alert('Could not open sharing', `Their code is ${code}`)),
    },
  ]);
}

const useStyles = themed(() => ({
  fill: { flex: 1 },
  sheet: { maxHeight: '96%' },
  add: { flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 14 },
  partner: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 },
  who: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 8 },
}));
