import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measureRoute } from '../src/group/groupRide.ts';
import { followRegroup, regroupView } from '../src/live/regroup.ts';
import { reminderTime } from '../src/live/reminder.ts';

// About 11 km straight north.
const route = measureRoute({ id: 'r', name: 'N', region: '', start: 'S', meters: 0, coordinates: [[18.5, 73.8], [18.6, 73.8]], roads: [] });
const stops = [{ id: 's', label: 'HP pump', kind: 'fuel', distance: 5000 }];
const asha = { name: 'Asha', you: false };
const view = (regroup, distance, captain = asha, done = false) => regroupView({
  regroup: regroup && { stopId: null, place: null, since: 1, ...regroup }, stops, route, you: distance === null ? null : { distance }, captain, done,
});

test('a stop to regroup at counts down, and goes away once a rider was there and rode on', () => {
  assert.equal(view({ stopId: 's' }, 2000).title, 'Regroup at HP pump');
  assert.equal(view({ stopId: 's' }, 2000).gap, '3.0 km ahead');
  assert.equal(view({ stopId: 's' }, 4960).gap, 'You are there');
  assert.equal(view({ stopId: 's' }, null).gap, '');
  assert.equal(view({ stopId: 's' }, null, asha, true), null, 'not even off the route');
  assert.equal(view({ stopId: 's' }, 6100, { name: 'You', you: true }, true).gap, '1.1 km behind', 'the captain still has to end it');

  const request = { regroup: { stopId: 's', place: null, since: 1 }, stops, route };
  const ride = (...distances) => distances.reduce((progress, distance) => followRegroup(progress, request, distance), { since: 1, approached: false, done: false });
  assert.equal(ride(2000, 5000, 5900).done, false);
  assert.equal(ride(2000, 6100).done, true);
  assert.equal(ride(6500, 7000).done, false, 'someone already ahead still has to come back');
  assert.equal(view({ stopId: 's' }, 6500).gap, '1.5 km behind');
  assert.equal(ride(6500, 5050, 6100).done, true);
});

test('regrouping where the captain is works on and off the route, and without a location', () => {
  const onRoute = view({ place: { latitude: 18.55, longitude: 73.8 } }, 2000);
  assert.equal(onRoute.title, 'Regroup where Asha is');
  assert.equal(onRoute.gap, '3.6 km ahead');
  assert.equal(onRoute.isStop, false);
  const offRoute = view({ place: { latitude: 18.55, longitude: 73.9 } }, 2000);
  assert.equal(offRoute.gap, '');
  assert.deepEqual(offRoute.place, { latitude: 18.55, longitude: 73.9 });
  assert.equal(view({}, 2000).place, null);
});

test('nothing shows without a request, or for a stop that is gone', () => {
  assert.equal(view(null, 2000), null);
  assert.equal(view({ stopId: 'gone' }, 2000), null);
  assert.equal(regroupView({ regroup: undefined, stops, route, you: null, captain: asha, done: false }), null);
});

test('the reminder comes an hour before, or ten minutes before when joining late', () => {
  const minute = 60_000;
  const meetAt = 1_800_000_000_000;
  assert.equal(reminderTime(meetAt, meetAt - 600 * minute), meetAt - 60 * minute);
  assert.equal(reminderTime(meetAt, meetAt - 30 * minute), meetAt - 10 * minute);
  assert.equal(reminderTime(meetAt, meetAt - 5 * minute), null);
  assert.equal(reminderTime(meetAt, meetAt + 5 * minute), null);
});
