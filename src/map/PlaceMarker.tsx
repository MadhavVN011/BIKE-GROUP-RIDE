import { View } from 'react-native';
import { Marker } from 'react-native-maps';
import type { Coordinate } from '../group/groupRide';
import { Icon, type IconName } from '../group/ui';
import { themed, useColors } from '../theme';
import { useRedraw } from './useRedraw';

/** A round icon on the map. Tapping it shows its name. */
export function PlaceMarker({ coordinate, label, icon, fill, tint }: {
  coordinate: Coordinate;
  label: string;
  icon: IconName;
  fill?: string;
  tint?: string;
}) {
  const styles = useStyles();
  const color = useColors();
  const redraw = useRedraw(`${icon} ${fill} ${tint}`);
  return (
    <Marker coordinate={coordinate} anchor={{ x: 0.5, y: 0.5 }} title={label} tracksViewChanges={redraw}>
      <View style={[styles.icon, { backgroundColor: fill ?? color.yellow }]}><Icon name={icon} size={16} tint={tint ?? color.onYellow} /></View>
    </Marker>
  );
}

const size = 30;

const useStyles = themed((color) => ({
  icon: {
    width: size,
    height: size,
    borderRadius: size / 2,
    borderWidth: 2,
    borderColor: color.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
