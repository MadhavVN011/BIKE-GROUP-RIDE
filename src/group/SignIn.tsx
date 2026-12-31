import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { account } from '../live/account';
import { themed, useColors } from '../theme';
import { Field, Icon, Pill, Problem, useText, type IconName } from './ui';

/** Shows the app only to people the captain lets in. Nothing behind it runs otherwise, so it loads no maps either. */
export function Gate({ children }: { children: ReactNode }) {
  const styles = useStyles();
  const color = useColors();
  const state = useSyncExternalStore(account.subscribe, account.getState);
  switch (state.phase) {
    case 'open':
      return children;
    case 'loading':
      return <View style={styles.screen}><ActivityIndicator color={color.link} accessibilityLabel="Loading" /></View>;
    case 'signed-out':
      return <SignIn notice={state.notice} />;
    case 'cut-off':
      return (
        <Closed
          icon="lock-outline"
          title="The captain has closed your access"
          detail="Your recorded rides are still on this phone. They come back when the captain lets you in for the next ride."
        />
      );
    case 'stale':
      return <Closed icon="wifi-off" title="Connect to the internet" detail="The app needs to check in once a week. Then it works without signal again." />;
  }
}

function SignIn({ notice }: { notice: string | null }) {
  const styles = useStyles();
  const text = useText();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function signIn() {
    setBusy(true);
    setProblem(null);
    try {
      await account.signIn(code);
    } catch (error) {
      setProblem((error as Error).message);
      setBusy(false);
    }
  }

  return (
    <Screen icon="two-wheeler" title="Bike Ride Group" detail={notice ?? 'Sign in with the code your captain sent you.'}>
      <Field
        label="Sign-in code"
        value={code}
        onChangeText={setCode}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={40}
        onSubmitEditing={() => code.trim() && !busy && void signIn()}
        style={styles.code}
      />
      <Problem>{problem}</Problem>
      <View style={styles.action}>
        <Pill primary grow label={busy ? 'Signing in…' : 'Sign in'} disabled={!code.trim() || busy} onPress={() => void signIn()} />
      </View>
      <Text style={[text.body, styles.center]}>Each code works on one phone at a time.</Text>
    </Screen>
  );
}

function Closed({ icon, title, detail }: { icon: IconName; title: string; detail: string }) {
  const styles = useStyles();
  const [busy, setBusy] = useState(false);
  return (
    <Screen icon={icon} title={title} detail={detail}>
      <View style={styles.action}>
        <Pill
          primary
          grow
          icon="refresh"
          label={busy ? 'Checking…' : 'Check again'}
          disabled={busy}
          onPress={() => {
            setBusy(true);
            void account.check().finally(() => setBusy(false));
          }}
        />
      </View>
    </Screen>
  );
}

function Screen({ icon, title, detail, children }: { icon: IconName; title: string; detail: string; children: ReactNode }) {
  const styles = useStyles();
  const text = useText();
  const color = useColors();
  const { top, bottom } = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView behavior="padding" style={[styles.screen, { paddingTop: top, paddingBottom: bottom }]}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.badge}><Icon name={icon} size={36} tint={color.link} /></View>
        <Text accessibilityRole="header" style={[text.title, styles.center]}>{title}</Text>
        <Text style={[text.body, styles.center]}>{detail}</Text>
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const useStyles = themed((color) => ({
  screen: { flex: 1, justifyContent: 'center', backgroundColor: color.background },
  // Scrolls on a phone held sideways, where it does not fit.
  content: { flexGrow: 1, justifyContent: 'center', width: '100%', maxWidth: 520, alignSelf: 'center', padding: 28, gap: 14 },
  badge: { alignSelf: 'center', padding: 18, borderRadius: 40, backgroundColor: color.paleBlue },
  center: { textAlign: 'center' },
  code: { fontSize: 22, letterSpacing: 2, textAlign: 'center' },
  action: { flexDirection: 'row' },
}));
