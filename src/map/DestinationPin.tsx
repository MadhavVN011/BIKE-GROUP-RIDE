import { View } from 'react-native';
import { Marker } from 'react-native-maps';
import type { Coordinate } from '../group/groupRide';
import { Icon } from '../group/ui';
import { themed, useColors } from '../theme';
import { useRedraw } from './useRedraw';

/** The icon has this much empty space under its tip. */
const gap = 4;
const size = 44;

/** Google's red pin. Tapping it shows the name, when it has one. */
export function DestinationPin({ coordinate: { latitude, longitude }, label }: { coordinate: Coordinate; label?: string }) {
  const styles = useStyles();
  const color = useColors();
  const redraw = useRedraw('');
  return (
    <Marker
      coordinate={{ latitude, longitude }}
      anchor={{ x: 0.5, y: 1 - gap / size }}
      title={label}
      tappable={label !== undefined}
      tracksViewChanges={redraw}
    >
      <View style={styles.pin}>
        <View style={styles.hole} />
        <Icon name="place" size={size} tint={color.pin} />
      </View>
    </Marker>
  );
}

const useStyles = themed((color) => ({
  pin: { width: size, height: size },
  // Seen through the opening of the icon.
  hole: { position: 'absolute', left: 15, top: 10, width: 14, height: 14, borderRadius: 7, backgroundColor: '#8C1007' },
}));
