import { Platform } from 'react-native';
import {
  AudioModule, AudioQuality, createAudioPlayer, getRecordingPermissionsAsync, IOSOutputFormat, requestRecordingPermissionsAsync,
  type AudioRecorder, type RecordingOptions,
} from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { duckOthers, setAudioMode, sounds } from './audio.ts';
import { limits } from './protocol.ts';
import type { VoiceClip } from './session.ts';

const mime = 'audio/mp4';
const shortestSeconds = 0.5;

// 32 kbit/s for 15 seconds is 60 KB, or 80,000 characters as base64: under half of limits.voice,
// which leaves room for the file's headers and for phones that record at a higher rate than asked.
const recording: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 16_000,
  numberOfChannels: 1,
  bitRate: 32_000,
  android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
  ios: { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.MEDIUM },
  web: {},
};

type Talk = { recorder: AudioRecorder; unduck: () => void };
let talk: Promise<Talk> | null = null;
let presses = 0;

/**
 * Starts recording and resolves to true. Resolves to false when the button was let go meanwhile, and after
 * asking for the microphone the first time. Throws with a message to show when it cannot record.
 */
export async function startTalking() {
  if (talk) return true;
  const press = presses += 1;
  if (!(await getRecordingPermissionsAsync()).granted) {
    if ((await requestRecordingPermissionsAsync()).granted) return false;
    throw new Error('Allow the microphone in your phone settings to talk to the group.');
  }
  if (press !== presses) return false;
  const starting = openMicrophone();
  talk = starting;
  try {
    await starting;
    // The button may have been let go while the microphone was opening.
    return press === presses;
  } catch {
    if (talk === starting) talk = null;
    throw new Error('Could not use the microphone. Try again.');
  }
}

async function openMicrophone(): Promise<Talk> {
  sounds.hold();
  let unduck = () => {};
  let recorder: AudioRecorder | undefined;
  try {
    unduck = await duckOthers('talk');
    recorder = new AudioModule.AudioRecorder({ ...recording, ...Platform.OS === 'ios' ? recording.ios : recording.android });
    await recorder.prepareToRecordAsync(recording);
    recorder.record({ forDuration: limits.voiceSeconds });
    return { recorder, unduck };
  } catch (error) {
    recorder?.release();
    unduck();
    sounds.release();
    throw error;
  }
}

/** Resolves to null when nothing worth sending was recorded, for example after a quick tap. */
export async function stopTalking(): Promise<VoiceClip | null> {
  const stopping = talk;
  talk = null;
  presses += 1;
  const open = await stopping?.catch(() => null);
  if (!open) return null;
  const { recorder, unduck } = open;
  try {
    // Reads zero once the time limit has stopped the recording.
    const seconds = Math.min(recorder.currentTime || limits.voiceSeconds, limits.voiceSeconds);
    await recorder.stop();
    if (!recorder.uri) return null;
    const file = new File(recorder.uri);
    const data = seconds >= shortestSeconds && file.exists ? await file.base64() : '';
    if (file.exists) file.delete();
    if (!data) return null;
    if (data.length > limits.voice) throw new Error('That message was too long. Try a shorter one.');
    return { mime, seconds: Math.round(seconds * 10) / 10, data };
  } finally {
    recorder.release();
    unduck();
    sounds.release();
  }
}

/** Throws the recording away, for when the button disappears while it is held. */
export async function cancelTalking() {
  await stopTalking().catch(() => {});
}

let clips = 0;

/** Plays after anything already playing, also behind a locked screen while a ride is live. */
export function playClip({ data, seconds }: VoiceClip) {
  let stop = () => {};
  const stopped = new Promise<void>((resolve) => {
    stop = resolve;
  });
  sounds.add({
    seconds: seconds + 5,
    stop: () => stop(),
    async play() {
      await setAudioMode('listen');
      const file = new File(Paths.cache, `voice-${Date.now()}-${clips += 1}.m4a`);
      try {
        await file.write(data, { encoding: 'base64' });
        const player = createAudioPlayer(file.uri);
        const finished = new Promise<void>((resolve) => {
          player.addListener('playbackStatusUpdate', ({ didJustFinish, error }) => {
            if (didJustFinish || error) resolve();
          });
        });
        player.play();
        await Promise.race([finished, stopped]);
        player.pause();
        player.remove();
        player.release();
      } finally {
        if (file.exists) file.delete();
      }
    },
  });
}
