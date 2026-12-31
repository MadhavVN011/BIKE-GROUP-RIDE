import type { ConfigContext, ExpoConfig } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: config.name!,
  slug: config.slug!,
  plugins: [
    ...(config.plugins ?? []),
    // The app closes when it opens a map without any key; with a wrong one the map only stays empty.
    ['react-native-maps', { androidGoogleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY || 'missing' }] as [string, object],
    // Android refuses plain HTTP. Allow it only for a ride server on this computer.
    ...(process.env.EXPO_PUBLIC_RIDE_SERVER?.startsWith('http://')
      ? [['expo-build-properties', { android: { usesCleartextTraffic: true } }] as [string, object]]
      : []),
  ],
});
