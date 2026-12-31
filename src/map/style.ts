const day = [
  { featureType: 'landscape.natural', elementType: 'geometry', stylers: [{ color: '#d8f1dc' }] },
  { featureType: 'landscape.man_made', elementType: 'geometry', stylers: [{ color: '#eef0f3' }] },
  { featureType: 'poi', elementType: 'geometry', stylers: [{ color: '#cdeed3' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#a8d4e8' }] },
  { featureType: 'road.highway', elementType: 'geometry.fill', stylers: [{ color: '#b4c0d6' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#9fadc6' }] },
  { featureType: 'road.arterial', elementType: 'geometry.fill', stylers: [{ color: '#d3dae6' }] },
  { featureType: 'road.local', elementType: 'geometry.fill', stylers: [{ color: '#ffffff' }] },
];

const night = [
  { elementType: 'geometry', stylers: [{ color: '#252b32' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#b3bcc6' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#1a1f25' }] },
  { featureType: 'landscape.natural', elementType: 'geometry', stylers: [{ color: '#1f2d29' }] },
  { featureType: 'landscape.man_made', elementType: 'geometry', stylers: [{ color: '#252b32' }] },
  { featureType: 'poi', elementType: 'geometry', stylers: [{ color: '#22382f' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#12303f' }] },
  { featureType: 'road.highway', elementType: 'geometry.fill', stylers: [{ color: '#56637a' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#2f3947' }] },
  { featureType: 'road.arterial', elementType: 'geometry.fill', stylers: [{ color: '#414c5c' }] },
  { featureType: 'road.local', elementType: 'geometry.fill', stylers: [{ color: '#353e4a' }] },
];

/** Shops, sights and small street names only distract on the road. */
const calm = [
  { featureType: 'poi', elementType: 'labels', stylers: [{ visibility: 'off' }] },
  { featureType: 'road.local', elementType: 'labels', stylers: [{ visibility: 'off' }] },
];

const styles = { day, night, dayRide: [...day, ...calm], nightRide: [...night, ...calm] };

/** Google's map in soft colors, so that the route and the riders stand out. */
export function mapStyle(dark: boolean, riding: boolean) {
  return dark ? riding ? styles.nightRide : styles.night : riding ? styles.dayRide : styles.day;
}
