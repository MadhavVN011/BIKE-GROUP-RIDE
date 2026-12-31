import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { limits, type ChatMessage } from '../live/protocol';
import { useLayout } from '../layout';
import { themed, useColors } from '../theme';
import { Avatar, Chip, Field, RoundButton, useText } from './ui';

const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

/** Everything said in this ride. For pillions, and for riders who have stopped. */
export function Chat({ messages, you, tints, quick, note, onSend, onClose }: {
  messages: ChatMessage[];
  you: string;
  tints: Record<string, string>;
  quick: string[];
  /** Why sending does not work now. */
  note: string | null;
  /** False when it was not sent, so what was typed stays. */
  onSend: (text: string) => boolean;
  onClose: () => void;
}) {
  const styles = useStyles();
  const text = useText();
  const color = useColors();
  const { column, insets, wide } = useLayout();
  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  const [entry, setEntry] = useState('');
  const ready = entry.trim().length > 0;
  const newest = messages.at(-1)?.id;
  // Opens at the end, without gliding past everything that was said.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) list.current?.scrollToEnd({ animated: true });
  }, [newest]);

  function send() {
    if (ready && onSend(entry.trim())) setEntry('');
  }

  return (
    <View style={[styles.sheet, column, wide && styles.wide]}>
      <View style={styles.head}>
        <Text accessibilityRole="header" style={[text.title, styles.fill]}>Group chat</Text>
        <RoundButton icon="close" label="Close the chat" onPress={onClose} />
      </View>
      <ScrollView
        ref={list}
        style={styles.list}
        contentContainerStyle={styles.messages}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => {
          if (!opened.current) list.current?.scrollToEnd({ animated: false });
          opened.current = true;
        }}
        onLayout={() => list.current?.scrollToEnd({ animated: false })}
      >
        {messages.length === 0 && <Text style={text.body}>No messages yet. Everyone in the ride can read and write here, until the ride ends.</Text>}
        {messages.map(({ id, riderId, riderName, text: said, at }, index) => {
          const mine = riderId === you;
          const goesOn = messages[index - 1]?.riderId === riderId;
          return (
            <View
              key={id}
              accessible
              accessibilityLabel={`${mine ? 'You' : riderName}: ${said}, ${time.format(at)}`}
              style={[styles.line, mine && styles.mine, goesOn && styles.goesOn]}
            >
              {!mine && (goesOn ? <View style={styles.gap} /> : <Avatar name={riderName} tint={tints[riderId] ?? color.muted} size={32} />)}
              <View style={[styles.bubble, mine && styles.myBubble]}>
                {!mine && !goesOn && <Text style={styles.name}>{riderName}</Text>}
                <Text style={[styles.said, mine && styles.mySaid]}>{said}</Text>
                <Text style={[styles.time, mine && styles.myTime]}>{time.format(at)}</Text>
              </View>
            </View>
          );
        })}
      </ScrollView>
      {note && <Text accessibilityLiveRegion="polite" style={styles.note}>{note}</Text>}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.quick} contentContainerStyle={styles.quickRow}>
        {quick.map((message) => <Chip key={message} label={message} chosen={false} onPress={() => onSend(message)} />)}
      </ScrollView>
      <View style={[styles.entry, { paddingBottom: insets.bottom + 10 }]}>
        <Field
          label="Message to the group"
          value={entry}
          onChangeText={setEntry}
          maxLength={limits.message}
          returnKeyType="send"
          submitBehavior="submit"
          onSubmitEditing={send}
          style={styles.fill}
        />
        <RoundButton icon="send" size={54} label="Send" tint={ready ? color.white : color.muted} style={ready && styles.ready} onPress={send} />
      </View>
    </View>
  );
}

const useStyles = themed((color) => ({
  fill: { flex: 1 },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '80%',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    backgroundColor: color.background,
    boxShadow: '0 -2px 12px rgba(0, 0, 0, 0.18)',
  },
  wide: { height: '96%' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 12, paddingBottom: 8, paddingHorizontal: 18 },
  list: { flex: 1 },
  messages: { flexGrow: 1, justifyContent: 'flex-end', paddingHorizontal: 14, paddingVertical: 8 },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 12, paddingRight: 40 },
  mine: { justifyContent: 'flex-end', paddingRight: 0, paddingLeft: 40 },
  goesOn: { marginTop: 4 },
  gap: { width: 32 },
  bubble: { flexShrink: 1, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, backgroundColor: color.tile },
  myBubble: { backgroundColor: color.blue },
  name: { color: color.link, fontSize: 13, fontWeight: '600' },
  said: { color: color.text, fontSize: 17, lineHeight: 23 },
  mySaid: { color: color.white },
  time: { alignSelf: 'flex-end', color: color.muted, fontSize: 11 },
  myTime: { color: 'rgba(255, 255, 255, 0.8)' },
  note: { color: color.warning, fontSize: 14, paddingHorizontal: 18, paddingTop: 6 },
  quick: { flexGrow: 0 },
  quickRow: { gap: 8, paddingHorizontal: 14, paddingVertical: 8 },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14 },
  ready: { backgroundColor: color.blue },
}));
