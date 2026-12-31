import { useEffect, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Pressable, Text, View } from 'react-native';
import { limits } from '../live/protocol';
import { riderColors, saveProfile, type Profile } from '../profile';
import { themed } from '../theme';
import { Avatar, Field, Pill, Problem, Row, Sheet, SheetTitle, useText } from './ui';
import { VoiceAndLook } from './VoiceAndLook';

export function ProfileSheet({ profile, action = 'Save', onPartners, onDone, onBack }: {
  profile: Profile;
  action?: string;
  /** For the captain: opens the list of who may use the app. */
  onPartners?: () => void;
  onDone: (profile: Profile) => void;
  onBack: () => void;
}) {
  const styles = useStyles();
  const text = useText();
  const [draft, setDraft] = useState(profile);
  const [problem, setProblem] = useState<string | null>(null);
  const name = draft.name.trim();

  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => listener.remove();
  }, []);

  async function finish() {
    const next = { ...draft, name, phone: draft.phone.trim() };
    try {
      await saveProfile(next);
      onDone(next);
    } catch {
      setProblem('Could not save your details on this phone. Try again.');
    }
  }

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.fill}>
    <View style={styles.fill}>
    <Sheet page style={styles.sheet} footer={<Pill primary grow label={action} disabled={!name} onPress={finish} />}>
      <SheetTitle title="About you" onBack={onBack} />
      {onPartners && <Row icon="groups" title="Partners" detail="Who can use the app" onPress={onPartners} />}
      <View style={styles.fields}>
        <Field
          label="Your name"
          value={draft.name}
          maxLength={limits.name}
          autoComplete="name"
          onChangeText={(value) => setDraft({ ...draft, name: value })}
        />
        <Field
          label="Phone number (optional)"
          value={draft.phone}
          maxLength={limits.phone}
          keyboardType="phone-pad"
          autoComplete="tel"
          onChangeText={(value) => setDraft({ ...draft, phone: value.replace(/[^\d+\s-]/g, '') })}
        />
        <Text style={text.body}>
          People in your ride see your name, and can call you if you add a number. Both are deleted with the ride.
        </Text>
      </View>
      <View style={styles.colors}>
        {riderColors.map((tint, index) => (
          <Pressable
            key={tint}
            accessibilityRole="radio"
            accessibilityLabel={`Color ${index + 1}`}
            accessibilityState={{ selected: tint === draft.color }}
            onPress={() => setDraft({ ...draft, color: tint })}
            style={[styles.color, tint === draft.color && styles.chosen]}
          >
            <Avatar name={name || '?'} tint={tint} />
          </Pressable>
        ))}
      </View>
      <VoiceAndLook value={draft} onChange={(change) => setDraft((shown) => ({ ...shown, ...change }))} />
      <Problem>{problem}</Problem>
    </Sheet>
    </View>
    </KeyboardAvoidingView>
  );
}

const useStyles = themed((color) => ({
  fill: { flex: 1 },
  sheet: { maxHeight: '96%' },
  fields: { gap: 12, marginTop: 14 },
  colors: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 14 },
  color: { padding: 4, borderRadius: 28, borderWidth: 2, borderColor: 'transparent' },
  chosen: { borderColor: color.text },
}));
