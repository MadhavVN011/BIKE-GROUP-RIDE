import { StyleSheet, useColorScheme } from 'react-native';

const light = {
  background: '#FDFDFD',
  /** Buttons and cards that float above the map. */
  raised: '#FFFFFF',
  text: '#1F1F1F',
  muted: '#5F6368',
  border: '#E3E6EA',
  field: '#EEF3F8',
  fieldBorder: '#D5DEE8',
  tile: '#E3ECEF',
  /** Blue and red text and icons. The plain colors below are for areas with white on them. */
  link: '#1A6FE3',
  danger: '#D92D20',
  goText: '#10713E',
  paleBlue: '#E8F0FE',
  statusText: '#8A5A00',
  warning: '#9A4B00',
  switchOff: '#C4C7CC',
  halo: '#FFFFFF',
  haloBox: 'rgba(255, 255, 255, 0.55)',
};

const dark: typeof light = {
  background: '#1F2023',
  raised: '#2B2D31',
  text: '#E8EAED',
  muted: '#A9AEB4',
  border: '#3C4045',
  field: '#2C2F34',
  fieldBorder: '#4A4F56',
  tile: '#2C3338',
  link: '#8AB4F8',
  danger: '#F28B82',
  goText: '#6DD58C',
  paleBlue: '#2A3A52',
  statusText: '#FDD663',
  warning: '#FDBA74',
  switchOff: '#5F6368',
  halo: '#14181C',
  haloBox: 'rgba(20, 24, 28, 0.6)',
};

/** The same by day and by night, like the signs on the road. */
const always = {
  white: '#FFFFFF',
  blue: '#1A6FE3',
  green: '#10713E',
  success: '#1E8E4E',
  yellow: '#FBBC04',
  onYellow: '#1F1F1F',
  red: '#D92D20',
  pin: '#EA2A1F',
};

const palettes = { light: { ...light, ...always }, dark: { ...dark, ...always } };
export type Palette = typeof palettes.light;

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
