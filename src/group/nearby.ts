import { openUrl } from './openUrl';
import type { IconName } from './ui';

type Nearby = { icon: IconName; title: string; short: string; query: string };

export const nearbyPlaces: Nearby[] = [
  { icon: 'local-gas-station', title: 'Petrol pump', short: 'Petrol', query: 'petrol pump' },
  { icon: 'restaurant', title: 'Food', short: 'Food', query: 'restaurant' },
  { icon: 'build', title: 'Puncture or bike repair', short: 'Repair', query: 'motorcycle puncture repair' },
  { icon: 'hotel', title: 'Hotel', short: 'Hotels', query: 'hotel' },
  { icon: 'wc', title: 'Restroom', short: 'Restroom', query: 'public toilet' },
  { icon: 'local-hospital', title: 'Hospital', short: 'Hospital', query: 'hospital' },
];

/** Google Maps knows far more places than this app, and looks around the phone by itself. */
export function findNearby({ query }: Nearby) {
  openUrl(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`);
}
