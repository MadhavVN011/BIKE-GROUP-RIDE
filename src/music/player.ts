import { useEffect, useSyncExternalStore } from 'react';
import { AppState, Linking } from 'react-native';
import { CryptoDigestAlgorithm, CryptoEncoding, digestStringAsync, getRandomBytes } from 'expo-crypto';
import { serverUrl, stores } from '../live/account';
import { createSpotify, nextLook } from './spotify';

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** The Spotify account on this phone. Nobody else in the ride can see or control it. */
export const spotify = createSpotify({
  // Signing in comes back through a page on the ride server.
  clientId: serverUrl && (process.env.EXPO_PUBLIC_SPOTIFY_CLIENT_ID || null),
  redirectUri: `${serverUrl?.replace(/\/+$/, '')}/spotify`,
  secrets: stores.secrets,
  fetch,
  now: Date.now,
  // 64 letters, so every byte gives each of them the same chance.
  random: (length) => Array.from(getRandomBytes(length), (byte) => letters[byte % 64]).join(''),
  sha256: (text) => digestStringAsync(CryptoDigestAlgorithm.SHA256, text, { encoding: CryptoEncoding.BASE64 }),
  openUrl: (url) => Linking.openURL(url),
});

void spotify.load();
Linking.addEventListener('url', ({ url }) => void spotify.finish(url));
// When Android closed the app during the sign-in.
Linking.getInitialURL().then((url) => { if (url) void spotify.finish(url); }, () => {});

export const useMusic = () => useSyncExternalStore(spotify.subscribe, spotify.getState);

/** Keeps the song up to date, only while the app is on the screen. */
export function useMusicUpdates() {
  const { phase } = useMusic();
  useEffect(() => {
    if (phase !== 'connected') return;
    let timer: ReturnType<typeof setTimeout>;
    let over = false;
    async function look() {
      clearTimeout(timer);
      if (AppState.currentState === 'active') await spotify.refresh();
      clearTimeout(timer);
      if (!over) timer = setTimeout(look, nextLook(spotify.getState()));
    }
    void look();
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') void look();
    });
    return () => {
      over = true;
      clearTimeout(timer);
      listener.remove();
    };
  }, [phase]);
}

/** Spotify needs a moment before it tells about the new song. */
export function skip(direction: 'next' | 'previous') {
  void spotify[direction]().then(() => setTimeout(spotify.refresh, 700));
}

export function openSpotify(url?: string | null) {
  const web = 'https://open.spotify.com';
  Linking.openURL(url ?? 'spotify:').catch(() => Linking.openURL(web)).catch(() => {});
}
