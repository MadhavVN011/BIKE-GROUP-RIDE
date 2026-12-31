import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { silentWav } from './silentWav.ts';
import { createSoundQueue } from './soundQueue.ts';

/** Speech and voice messages share this, so they never talk over each other. */
export const sounds = createSoundQueue(Date.now);

let mode: 'listen' | 'talk' | null = null;

export async function setAudioMode(next: 'listen' | 'talk') {
  if (mode === next) return;
  mode = next;
  await setAudioModeAsync({
    playsInSilentMode: true,
    shouldPlayInBackground: true,
    interruptionMode: 'duckOthers',
    allowsRecording: next === 'talk',
  });
}

/**
 * Turns down music and navigation from other apps until the returned function is called. Android only
 * does that while an app plays something, and speech and recording do not count, so this plays silence.
 */
export async function duckOthers(next: 'listen' | 'talk') {
  await setAudioMode(next);
  const file = new File(Paths.cache, 'silence.wav');
  if (!file.exists) await file.write(silentWav());
  const player = createAudioPlayer(file.uri);
  player.loop = true;
  player.play();
  return () => {
    player.pause();
    player.remove();
    player.release();
  };
}
