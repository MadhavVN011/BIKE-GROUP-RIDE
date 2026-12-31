import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** On a phone held sideways, sheets and banners go into a column on the left, so the map keeps its height. */
export function useLayout() {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const wide = width > height;
  const columnWidth = Math.round(Math.min(420, (width - insets.left - insets.right) * 0.46));
  const columnLeft = insets.left + 8;
  return {
    wide,
    insets,
    width,
    columnWidth,
    columnLeft,
    /** For something that spans the screen when it is upright. */
    column: wide ? { left: columnLeft, right: undefined, width: columnWidth } : null,
    /** For what floats on the map: the part of it that the column covers. */
    mapLeft: wide ? columnLeft + columnWidth : 0,
  };
}
