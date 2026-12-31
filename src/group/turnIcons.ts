import type { Turn } from './groupRide';
import type { IconName } from './ui';

export const turnIcons: Record<Turn['kind'], IconName> = {
  left: 'turn-left',
  right: 'turn-right',
  'slight-left': 'turn-slight-left',
  'slight-right': 'turn-slight-right',
  straight: 'straight',
  uturn: 'u-turn-left',
  roundabout: 'roundabout-left',
  arrive: 'place',
};
