import { memo } from 'react';
import { Polyline } from 'react-native-maps';
import type { Coordinate } from '../group/groupRide';

const round = { lineCap: 'round', lineJoin: 'round' } as const;

/** Sending a long line to the map takes time, so pass the same array until the line changes. */
export const MapLine = memo(function MapLine({ lines, edged = false }: { lines: Coordinate[][]; edged?: boolean }) {
  return lines.flatMap((line, index) => [
    edged && <Polyline key={`edge ${index}`} coordinates={line} strokeColor="#2F6BD8" strokeWidth={12} zIndex={1} {...round} />,
    <Polyline key={`line ${index}`} coordinates={line} strokeColor="#4C8CF7" strokeWidth={edged ? 8 : 7} zIndex={2} {...round} />,
  ]);
});
