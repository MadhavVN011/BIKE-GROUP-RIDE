import { useEffect, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Pressable, Switch, Text, View } from 'react-native';
import { chooseLook, chosenLook, type Look } from '../appearance';
import { limits } from '../live/protocol';
import { riderColors, saveProfile, type Profile } from '../profile';
import { themed, useColors } from '../theme';
import { Avatar, Chip, Field, Pill, Problem, Sheet, SheetTitle, useText } from './ui';

const looks: { look: Look; label: string }[] = [
  { look: 'auto', label: 'Automatic' },
  { look: 'light', label: 'Light' },
  { look: 'dark', label: 'Dark' },
];

export function ProfileSheet({ profile, action = 'Save', onDone, onBack }: {
  profile: Profile;
  action?: string;
  onDone: (profile: Profile) => void;
  onBack: () => void;
}) {
  const styles = useStyles();
  const text = useText();
  const color = useColors();
  const [draft, setDraft] = useState(profile);
  const [look, setLook] = useState(chosenLook);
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
    <Sheet style={styles.sheet} footer={<Pill primary grow label={action} disabled={!name} onPress={finish} />}>
      <SheetTitle title="About you" onBack={onBack} />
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
      <View style={styles.setting}>
        <View style={styles.fill}>
          <Text style={text.strong}>Speak turns and alerts</Text>
          <Text style={text.body}>Useful with a helmet headset.</Text>
        </View>
        <Switch
          accessibilityLabel="Speak turns and alerts"
          value={draft.spoken}
          onValueChange={(spoken) => setDraft({ ...draft, spoken })}
          trackColor={{ true: color.blue, false: color.switchOff }}
          thumbColor={color.white}
        />
      </View>
      <View style={styles.looks}>
        <Text style={text.strong}>Look</Text>
        <Text style={text.body}>Automatic follows your phone’s dark mode.</Text>
        <View style={styles.colors}>
          {looks.map((option) => (
            <Chip
              key={option.look}
              label={option.label}
              chosen={option.look === look}
              onPress={() => {
                setLook(option.look);
                chooseLook(option.look);
              }}
            />
          ))}
        </View>
      </View>
      <Problem>{problem}</Problem>
    </Sheet>
    </View>
    </KeyboardAvoidingView>
  );
}

const useStyles = themed((color) => ({
  fill: { flex: 1 },
  sheet: { maxHeight: '96%' },
  fields: { gap: 12 },
  colors: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 14 },
  color: { padding: 4, borderRadius: 28, borderWidth: 2, borderColor: 'transparent' },
  chosen: { borderColor: color.text },
  looks: { marginTop: 18 },
  setting: { flexDirection: 'row', alignItems: 'center', gap: 12 },
}));
