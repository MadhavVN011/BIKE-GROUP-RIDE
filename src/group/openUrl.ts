import { Alert, Linking } from 'react-native';

export function openUrl(url: string) {
  Linking.openURL(url).catch(() => {
    Alert.alert('Could not open maps', 'Check that a maps app or browser is installed.');
  });
}
