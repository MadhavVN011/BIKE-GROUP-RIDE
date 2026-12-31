import { useEffect, useState } from 'react';
import { ActivityIndicator, Text } from 'react-native';
import { findNearbyPlaces, type Around, type FoundPlace } from '../plan/nearby';
import { themed, useColors } from '../theme';
import { formatGap } from './groupRide';
import { searchGoogleMaps, type NearbyChoice } from './nearby';
import { Pill, Problem, Row, useText } from './ui';

/** Places of one kind along the route, or around a point without one. Null until it is known where to look. */
export function NearbyList({ choice, around, onChoose }: {
  choice: NearbyChoice;
  around: Around | null;
  onChoose: (place: FoundPlace) => void;
}) {
  const styles = useStyles();
  const text = useText();
  const color = useColors();
  const [found, setFound] = useState<FoundPlace[] | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Looks once. The rider moves on all the time, and the list must not change under a finger.
  const ready = around !== null;
  useEffect(() => {
    setFound(null);
    setTrouble(null);
    if (!around) return;
    const request = new AbortController();
    findNearbyPlaces(choice.kind, around, request.signal).then((places) => {
      if (!request.signal.aborted) setFound(places);
    }, (error: Error) => {
      if (!request.signal.aborted) setTrouble(error.message);
    });
    return () => request.abort();
  }, [choice.kind, ready, attempt]);

  return (
    <>
      {ready && !found && !trouble && <ActivityIndicator color={color.link} style={styles.waiting} accessibilityLabel="Searching" />}
      {!ready && <Text style={[text.body, styles.waiting]}>Waiting for your location…</Text>}
      <Problem>{trouble}</Problem>
      {trouble && <Pill icon="refresh" label="Try again" onPress={() => setAttempt(attempt + 1)} />}
      {found?.length === 0 && <Text style={[text.body, styles.waiting]}>Nothing found here. Google Maps may know more.</Text>}
      {found?.map((place) => (
        <Row key={place.id} icon={choice.icon} title={place.name} detail={whereIs(place)} onPress={() => onChoose(place)} />
      ))}
      <Row icon="open-in-new" title="Search in Google Maps" detail="Leaves this app. You cannot add places from there." onPress={() => searchGoogleMaps(choice)} />
    </>
  );
}

export function whereIs({ ahead, away }: FoundPlace) {
  if (ahead === null) return `${formatGap(away)} away`;
  return [
    Math.abs(ahead) < 50 ? 'Close by' : ahead < 0 ? `${formatGap(ahead)} behind` : `${formatGap(ahead)} ahead`,
    away < 60 ? 'on the way' : `${formatGap(away)} off the route`,
  ].join(' · ');
}

const useStyles = themed(() => ({ waiting: { marginVertical: 16 } }));
