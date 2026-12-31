import { Pressable, StyleSheet, View } from 'react-native';
import { color } from '../theme';

/** Red points north. The rotation is that of the map. */
export function Compass({ rotation, label, onPress }: { rotation: number; label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <View style={{ transform: [{ rotate: `${rotation}deg` }] }}>
        <View style={[styles.needle, styles.north]} />
        <View style={[styles.needle, styles.south]} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.white,
    boxShadow: '0 1px 5px rgba(0, 0, 0, 0.28)',
  },
  pressed: { opacity: 0.65 },
  needle: { width: 0, height: 0, borderLeftWidth: 5, borderRightWidth: 5, borderLeftColor: 'transparent', borderRightColor: 'transparent' },
  north: { borderBottomWidth: 12, borderBottomColor: color.red },
  south: { borderTopWidth: 12, borderTopColor: '#BDC1C6' },
});
