/** Google's map in soft colors, so that the route and the riders stand out. */
export const mapStyle = [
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

/** Without shops, sights and small street names, which only distract on the road. */
export const ridingStyle = [
  ...mapStyle,
  { featureType: 'poi', elementType: 'labels', stylers: [{ visibility: 'off' }] },
  { featureType: 'road.local', elementType: 'labels', stylers: [{ visibility: 'off' }] },
];
