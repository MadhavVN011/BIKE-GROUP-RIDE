import { ScrollView, Text, View } from 'react-native';
import { meetingOn } from '../plan/planText';
import { Chip, RoundButton, useText } from './ui';
import { themed } from '../theme';

const day = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const clock = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const step = 15 * 60_000;
const hour = 60 * 60_000;
const daysAhead = 14;

/** Picks a day and a time in quarter hours. Null means no meeting time. */
export function MeetTime({ value, onChange }: { value: number | null; onChange: (value: number | null) => void }) {
  const styles = useStyles();
  const text = useText();
  const today = startOfDay(Date.now());
  const days = Array.from({ length: daysAhead }, (_, index) => addDays(today, index));

  return (
    <View style={styles.box}>
      <Text style={text.body}>Meeting time</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.days}>
        <Chip label="Not set" chosen={value === null} onPress={() => onChange(null)} />
        {days.map((start, index) => (
          <Chip
            key={start}
            label={index === 0 ? 'Today' : index === 1 ? 'Tomorrow' : day.format(start)}
            chosen={value !== null && startOfDay(value) === start}
            onPress={() => onChange(meetingOn(start, value, Date.now()))}
          />
        ))}
      </ScrollView>
      {value !== null && (
        <View style={styles.time}>
          <RoundButton icon="keyboard-double-arrow-left" label="1 hour earlier" onPress={() => onChange(value - hour)} />
          <RoundButton icon="remove" label="15 minutes earlier" onPress={() => onChange(value - step)} />
          <Text accessibilityLiveRegion="polite" style={[text.title, styles.clock]}>{clock.format(value)}</Text>
          <RoundButton icon="add" label="15 minutes later" onPress={() => onChange(value + step)} />
          <RoundButton icon="keyboard-double-arrow-right" label="1 hour later" onPress={() => onChange(value + hour)} />
        </View>
      )}
    </View>
  );
}

function startOfDay(time: number) {
  return new Date(time).setHours(0, 0, 0, 0);
}

function addDays(start: number, count: number) {
  const date = new Date(start);
  return date.setDate(date.getDate() + count);
}

const useStyles = themed((color) => ({
  box: { marginTop: 14, gap: 8 },
  days: { gap: 8, paddingRight: 12 },
  time: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  clock: { minWidth: 96, textAlign: 'center', fontVariant: ['tabular-nums'] },
}));
