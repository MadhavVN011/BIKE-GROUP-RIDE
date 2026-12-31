import { memo } from 'react';
import { Polyline } from 'react-native-maps';
import type { Coordinate } from '../group/groupRide';

const round = { lineCap: 'round', lineJoin: 'round' } as const;

/** Sending a long line to the map takes time, so pass the same array until the line changes. */
export const MapLine = memo(function MapLine({ lines, edged = false }: { lines: Coordinate[][]; edged?: boolean }) {
  return lines.flatMap((line, index) => [
    edged && <Polyline key={`edge ${index}`} coordinates={line} strokeColor="#1557B0" strokeWidth={8} zIndex={1} {...round} />,
    <Polyline key={`line ${index}`} coordinates={line} strokeColor="#4285F4" strokeWidth={5} zIndex={2} {...round} />,
  ]);
});
