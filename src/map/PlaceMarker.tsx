import { StyleSheet, View } from 'react-native';
import { Marker } from 'react-native-maps';
import type { Coordinate } from '../group/groupRide';
import { Icon, type IconName } from '../group/ui';
import { color } from '../theme';
import { useRedraw } from './useRedraw';

/** A round icon on the map. Tapping it shows its name. */
export function PlaceMarker({ coordinate, label, icon, fill = color.yellow, tint = color.text }: {
  coordinate: Coordinate;
  label: string;
  icon: IconName;
  fill?: string;
  tint?: string;
}) {
  const redraw = useRedraw(`${icon} ${fill} ${tint}`);
  return (
    <Marker coordinate={coordinate} anchor={{ x: 0.5, y: 0.5 }} title={label} tracksViewChanges={redraw}>
      <View style={[styles.icon, { backgroundColor: fill }]}><Icon name={icon} size={16} tint={tint} /></View>
    </Marker>
  );
}

const size = 30;

const styles = StyleSheet.create({
  icon: {
    width: size,
    height: size,
    borderRadius: size / 2,
    borderWidth: 2,
    borderColor: color.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
