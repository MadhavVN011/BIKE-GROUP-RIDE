import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import Storage from 'expo-sqlite/kv-store';
import { createAccess } from './access.ts';

/** Null when the app was built without a ride server; only solo rides work then. */
export const serverUrl = process.env.EXPO_PUBLIC_RIDE_SERVER || null;

// Opens the storage before anything else can. It is read both at once and in the background while the app starts, and two
// openings at the same moment make one of them fail.
Storage.getItemSync('appearance');

/** Android sometimes refuses a read just after the app starts. Giving up at once would sign the rider out or lose the ride. */
async function patiently<T>(read: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await read();
    } catch (error) {
      console.warn(`Could not read from this phone, attempt ${attempt}:`, error);
      if (attempt === 6) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 200));
    }
  }
}

export const stores = {
  storage: {
    get: (key: string) => patiently(() => Storage.getItem(key)),
    set: (key: string, value: string) => Storage.setItem(key, value),
    remove: (key: string) => Storage.removeItem(key).then(() => {}),
  },
  secrets: {
    get: (key: string) => patiently(() => SecureStore.getItemAsync(key)),
    set: (key: string, value: string) => SecureStore.setItemAsync(key, value),
    remove: (key: string) => SecureStore.deleteItemAsync(key),
  },
};

/** Who is signed in on this phone. */
export const account = createAccess({ serverUrl, ...stores, fetch, now: Date.now });

export const mayUseApp = () => ['loading', 'open'].includes(account.getState().phase);

AppState.addEventListener('change', (state) => {
  if (state !== 'active') return;
  // Only does something when reading the sign-in failed before.
  void account.load();
  void account.check();
});
setInterval(account.tick, 60_000);
void account.load();
