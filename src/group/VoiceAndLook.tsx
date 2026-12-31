import { useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { getAvailableVoicesAsync } from 'expo-speech';
import { chooseLook, chosenLook, type Look } from '../appearance';
import { sounds } from '../live/audio';
import { speak } from '../live/notify';
import { voiceChoices } from '../live/spokenText';
import type { Profile } from '../profile';
import { themed, useColors } from '../theme';
import { Chip, useText } from './ui';

const speeds = [{ rate: 0.8, label: 'Slow' }, { rate: 1, label: 'Normal' }, { rate: 1.25, label: 'Fast' }];
const looks: { look: Look; label: string }[] = [
  { look: 'auto', label: 'Automatic' },
  { look: 'light', label: 'Light' },
  { look: 'dark', label: 'Dark' },
];

type Voice = Pick<Profile, 'spoken' | 'voice' | 'rate'>;

/** The settings that also matter during a ride. */
export function VoiceAndLook({ value, onChange }: { value: Voice; onChange: (change: Partial<Voice>) => void }) {
  const styles = useStyles();
  const text = useText();
  const color = useColors();
  const [voices, setVoices] = useState<{ id: string; label: string }[]>([]);
  const [look, setLook] = useState(chosenLook);

  useEffect(() => {
    getAvailableVoicesAsync().then((found) => setVoices(voiceChoices(found)), () => {});
  }, []);

  /** Lets the rider hear every choice at once. */
  function choose(change: Partial<Voice>) {
    onChange(change);
    sounds.clear();
    speak('In 500 meters, turn left onto M G Road', { ...value, ...change });
  }

  return (
    <>
      <View style={styles.setting}>
        <View style={styles.fill}>
          <Text style={text.strong}>Speak turns and alerts</Text>
          <Text style={text.body}>Useful with a helmet headset.</Text>
        </View>
        <Switch
          accessibilityLabel="Speak turns and alerts"
          value={value.spoken}
          onValueChange={(spoken) => onChange({ spoken })}
          trackColor={{ true: color.blue, false: color.switchOff }}
          thumbColor={color.white}
        />
      </View>
      {value.spoken && (
        <View style={styles.group}>
          <Text style={text.strong}>Voice</Text>
          <Text style={text.body}>Tap one to hear it.</Text>
          <View style={styles.chips}>
            {[{ id: null, label: 'Phone’s voice' }, ...voices].map(({ id, label }) => (
              <Chip key={label} label={label} chosen={value.voice === id} onPress={() => choose({ voice: id })} />
            ))}
          </View>
          <View style={styles.chips}>
            {speeds.map(({ rate, label }) => (
              <Chip key={rate} label={label} chosen={value.rate === rate} onPress={() => choose({ rate })} />
            ))}
          </View>
        </View>
      )}
      <View style={styles.group}>
        <Text style={text.strong}>Look</Text>
        <Text style={text.body}>Automatic follows your phone’s dark mode.</Text>
        <View style={styles.chips}>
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
    </>
  );
}

const useStyles = themed(() => ({
  fill: { flex: 1 },
  setting: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  group: { marginTop: 18 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 },
}));
