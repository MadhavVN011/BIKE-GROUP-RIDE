import Storage from 'expo-sqlite/kv-store';

export type MapAvatar = 'navigation' | 'two-wheeler' | 'sports-motorsports';
export type MapOptions = { traffic: boolean; satellite: boolean; /** How this rider sees themselves on the map. */ avatar: MapAvatar };

const key = 'map-options';

export function loadMapOptions(): MapOptions {
  const saved = Storage.getItemSync(key);
  return { traffic: true, satellite: false, avatar: 'navigation', ...saved && JSON.parse(saved) };
}

export function saveMapOptions(options: MapOptions) {
  Storage.setItemSync(key, JSON.stringify(options));
}
