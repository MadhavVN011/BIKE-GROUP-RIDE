import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boundsOf, regionOf, roadAheadPadding } from '../src/map/camera.ts';
import { distanceBetween } from '../src/ride.ts';

test('fitting riders who stand together does not zoom all the way in', () => {
  const place = { latitude: 18.75, longitude: 73.4 };
  const [west, south, east, north] = boundsOf([place, place]);
  const width = distanceBetween({ latitude: 18.75, longitude: west }, { latitude: 18.75, longitude: east });
  const height = distanceBetween({ latitude: south, longitude: 73.4 }, { latitude: north, longitude: 73.4 });
  for (const size of [width, height]) assert.ok(Math.abs(size - 600) < 5);
  const wide = [place, { latitude: 18.8, longitude: 73.9 }];
  boundsOf(wide).forEach((edge, index) => assert.ok(Math.abs(edge - [73.4, 18.75, 73.9, 18.8][index]) < 1e-9));
});

test('the road ahead gets most of the visible map', () => {
  const padding = { top: 100, right: 0, bottom: 200, left: 0 };
  const { top, bottom } = roadAheadPadding(padding, 800);
  const place = (top + 800 - bottom) / 2;
  assert.ok(place > 100 + 500 * 2 / 3 && place < 600);
  assert.equal(roadAheadPadding(padding, 0).top, 100);
});

test('the first view shows the whole route with room around it', () => {
  const region = regionOf([73.4, 18.5, 73.9, 18.8], 1.2);
  for (const [name, expected] of Object.entries({ latitude: 18.65, longitude: 73.65, latitudeDelta: 0.36, longitudeDelta: 0.6 })) {
    assert.ok(Math.abs(region[name] - expected) < 1e-9, name);
  }
});
