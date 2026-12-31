import { StyleSheet, View } from 'react-native';

/**
 * An invisible layer that belongs on top of every map. Android leaves out of the picture whatever nothing was drawn over
 * when it last looked, which is when the phone is turned or the keyboard opens. Sheets that move in there later
 * would be cut off. This covers all of it, always.
 */
export function MapGlass() {
  return <View pointerEvents="none" style={styles.glass} />;
}

// Just enough color to count as something drawn.
const styles = StyleSheet.create({ glass: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0, 0, 0, 0.004)' } });
