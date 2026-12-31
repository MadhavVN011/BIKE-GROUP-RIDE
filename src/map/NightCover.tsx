import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

const longestMs = 1500;

/** Google's map is bright until it has loaded, which hurts at night. Without signal it never loads, so do not wait long. */
export function NightCover({ loaded }: { loaded: boolean }) {
  const [waiting, setWaiting] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setWaiting(false), longestMs);
    return () => clearTimeout(timer);
  }, []);
  return waiting && !loaded ? <View pointerEvents="none" style={styles.cover} /> : null;
}

const styles = StyleSheet.create({ cover: { ...StyleSheet.absoluteFill, backgroundColor: '#252B32' } });
