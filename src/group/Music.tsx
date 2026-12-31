import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { parseJam } from '../live/protocol';
import type { LiveView } from '../live/liveView';
import { openSpotify, skip, spotify, useMusic, useMusicUpdates } from '../music/player';
import { themed, useColors } from '../theme';
import { Field, Pill, Problem, RoundButton, Row, useText } from './ui';

/** What Spotify is playing, above the bar of the ride. Takes no room without music. */
export function MusicBar() {
  const styles = useStyles();
  const text = useText();
  const color = useColors();
  useMusicUpdates();
  const { track, problem } = useMusic();
  if (!track) return null;
  return (
    <View style={styles.bar}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${track.title}, ${track.artist}. Open Spotify`}
        onPress={() => openSpotify(track.url)}
        style={styles.track}
      >
        {/* Spotify asks for its logo beside the names of songs. */}
        <MaterialCommunityIcons name="spotify" size={26} color={color.text} />
        <View style={styles.fill}>
          <Text numberOfLines={1} style={text.strong}>{track.title}</Text>
          <Text numberOfLines={1} accessibilityLiveRegion="polite" style={text.body}>{problem ?? track.artist}</Text>
        </View>
      </Pressable>
      <RoundButton icon="skip-previous" label="Previous song" style={styles.plain} onPress={() => skip('previous')} />
      <RoundButton
        icon={track.playing ? 'pause' : 'play-arrow'}
        label={track.playing ? 'Pause' : 'Play'}
        onPress={() => void spotify.toggle()}
      />
      <RoundButton icon="skip-next" label="Next song" style={styles.plain} onPress={() => skip('next')} />
    </View>
  );
}

export function MusicPanel({ jam, onShareJam }: { jam: LiveView['jam']; onShareJam: (url: string | null) => void }) {
  const styles = useStyles();
  const text = useText();
  const color = useColors();
  const { phase, track, problem } = useMusic();
  const [entry, setEntry] = useState('');
  const url = parseJam(entry);
  return (
    <>
      {phase === 'disconnected' && (
        <Row icon="link" title="Connect Spotify" detail="Play, pause and skip from the ride. Needs Premium." onPress={() => void spotify.connect()} />
      )}
      {(phase === 'loading' || phase === 'connecting') && <ActivityIndicator color={color.link} accessibilityLabel="Connecting Spotify" />}
      {phase === 'connected' && !track && !problem && <Text style={text.body}>Play something in Spotify, and it shows up here.</Text>}
      <Problem>{problem}</Problem>
      <Row icon="open-in-new" title="Open Spotify" onPress={() => openSpotify(track?.url)} />
      {phase === 'connected' && <Row icon="link-off" title="Disconnect Spotify" onPress={() => void spotify.disconnect()} />}

      <Text accessibilityRole="header" style={[text.strong, styles.heading]}>Listen together</Text>
      {jam ? (
        <>
          <Text style={text.body}>
            {jam.host === 'You' ? 'You shared a Jam with the group.' : `${jam.host} shared a Jam. You need Premium to hear it on your own phone.`}
          </Text>
          <View style={styles.actions}>
            <Pill primary icon="queue-music" label={jam.host === 'You' ? 'Open the Jam' : 'Join the Jam'} onPress={() => openSpotify(jam.url)} />
            {jam.yours && <Pill label="Stop sharing" onPress={() => onShareJam(null)} />}
          </View>
        </>
      ) : (
        <>
          <Text style={text.body}>
            Start a Jam in Spotify, tap Invite, then Share link, and copy it. Paste it here, and everyone in the ride can join. Best done while standing still.
          </Text>
          {entry.trim() !== '' && !url && <Problem>This is not a Spotify link.</Problem>}
          {/* The button is beside the link, because the keyboard would cover it below. */}
          <View style={styles.entry}>
            <Field
              label="Paste the Jam link"
              value={entry}
              onChangeText={setEntry}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="send"
              onSubmitEditing={() => url && onShareJam(url)}
              style={styles.link}
            />
            <RoundButton
              icon="send"
              size={54}
              label="Share with the group"
              tint={url ? color.white : color.muted}
              style={url && styles.ready}
              onPress={() => url && onShareJam(url)}
            />
          </View>
        </>
      )}
    </>
  );
}

const useStyles = themed((color) => ({
  fill: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: color.border },
  track: { flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10 },
  plain: { borderWidth: 0, backgroundColor: 'transparent' },
  heading: { marginTop: 20, marginBottom: 4 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 },
  link: { flex: 1 },
  ready: { backgroundColor: color.blue },
}));
