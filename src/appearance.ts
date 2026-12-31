import Storage from 'expo-sqlite/kv-store';
import { Appearance } from 'react-native';

/** Automatic follows the phone. */
export type Look = 'auto' | 'light' | 'dark';

const key = 'appearance';

export function chosenLook(): Look {
  const saved = Storage.getItemSync(key);
  return saved === 'light' || saved === 'dark' ? saved : 'auto';
}

export function chooseLook(look: Look) {
  Storage.setItemSync(key, look);
  Appearance.setColorScheme(look);
}

/** Once, before the first screen, so that it does not flash in the other look. */
export function applyChosenLook() {
  const look = chosenLook();
  if (look !== 'auto') Appearance.setColorScheme(look);
}
