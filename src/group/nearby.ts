import type { NearbyKind } from '../plan/nearby';
import { openUrl } from './openUrl';
import type { IconName } from './ui';

export type NearbyChoice = { kind: NearbyKind; icon: IconName; title: string; short: string; query: string };

export const nearbyPlaces: NearbyChoice[] = [
  { kind: 'fuel', icon: 'local-gas-station', title: 'Petrol pump', short: 'Petrol', query: 'petrol pump' },
  { kind: 'food', icon: 'restaurant', title: 'Food', short: 'Food', query: 'restaurant' },
  { kind: 'repair', icon: 'build', title: 'Puncture or bike repair', short: 'Repair', query: 'motorcycle puncture repair' },
  { kind: 'hotel', icon: 'hotel', title: 'Hotel', short: 'Hotels', query: 'hotel' },
  { kind: 'restroom', icon: 'wc', title: 'Restroom', short: 'Restroom', query: 'public toilet' },
  { kind: 'hospital', icon: 'local-hospital', title: 'Hospital', short: 'Hospital', query: 'hospital' },
];

/** Google Maps knows more places than this app. They cannot be brought back from there, so it comes second. */
export function searchGoogleMaps({ query }: NearbyChoice) {
  openUrl(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`);
}
