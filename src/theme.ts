import { StyleSheet, useColorScheme } from 'react-native';
import { palettes, type Palette } from './palette';

export type { Palette };

export function useIsDark() {
  return useColorScheme() === 'dark';
}

export function useColors(): Palette {
  return palettes[useIsDark() ? 'dark' : 'light'];
}

type Styles = Parameters<typeof StyleSheet.create>[0];

/** Styles for both looks. Returns a hook that gives the ones for the current look. */
export function themed<const T extends Styles>(styles: (color: Palette) => T) {
  const looks = { light: StyleSheet.create(styles(palettes.light)), dark: StyleSheet.create(styles(palettes.dark)) };
  return () => looks[useIsDark() ? 'dark' : 'light'];
}
