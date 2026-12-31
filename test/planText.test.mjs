import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseInvite } from '../src/live/protocol.ts';
import { googleMapsUrl, gpxFileName, meetingTime, planMessage, meetingOn } from '../src/plan/planText.ts';

const route = {
  id: 'r', name: 'Lonavala', region: 'Maharashtra', start: 'Pune', meters: 11_119.5, seconds: 5400,
  coordinates: [[18.5, 73.8], [18.55, 73.8], [18.6, 73.8]], roads: [],
};
const stop = (label, distance) => ({ id: label, label, kind: 'stop', distance });
const plan = {
  name: 'Sunday ride',
  meetAt: new Date(2027, 0, 3, 6, 5).getTime(),
  meetPlace: 'Shell, Baner',
  route,
  stops: [stop('Food', 8000), stop('Fuel', 2000)],
};

test('meeting times read naturally around midnight and noon', () => {
  assert.equal(meetingTime(new Date(2026, 11, 27, 0, 0).getTime()), 'Sun 27 Dec, 12:00 am');
  assert.equal(meetingTime(new Date(2026, 11, 27, 12, 30).getTime()), 'Sun 27 Dec, 12:30 pm');
  assert.equal(meetingTime(new Date(2026, 11, 28, 18, 5).getTime()), 'Mon 28 Dec, 6:05 pm');
});

test('the shared message has the plan in order, and the app can read the invite from it', () => {
  const message = planMessage(plan, 'https://ride.example/join/ABC234');
  assert.deepEqual(message.split('\n').slice(0, 6), [
    'Let’s ride together!',
    'Sunday ride',
    'Pune → Lonavala, 11.1 km, about 1 hr 30 min',
    'Meet: Sun 3 Jan, 6:05 am at Shell, Baner',
    'Stops: Fuel (2.0 km), Food (8.0 km)',
    'Join the ride: https://ride.example/join/ABC234',
  ]);
  assert.equal(parseInvite(message), 'ABC234');
});

test('missing details leave no empty lines or labels', () => {
  const message = planMessage({
    ...plan, name: '', meetAt: null, meetPlace: '', stops: [], route: { ...route, seconds: undefined },
  }, null);
  assert.match(message, /^Let’s ride together!\nPune → Lonavala, 11\.1 km\nDirections: https:\S+$/);
  assert.match(planMessage({ ...plan, meetAt: null }, null), /\nMeet: Shell, Baner\n/);
});

test('Google Maps gets the start, the stops in riding order and the destination for a two-wheeler', () => {
  const url = new URL(googleMapsUrl(route, plan.stops));
  assert.equal(url.searchParams.get('origin'), '18.50000,73.80000');
  assert.equal(url.searchParams.get('destination'), '18.60000,73.80000');
  assert.equal(url.searchParams.get('travelmode'), 'two-wheeler');
  assert.match(url.searchParams.get('waypoints'), /^18\.51\d*,73\.80000\|18\.57\d*,73\.80000$/);
  const many = Array.from({ length: 20 }, (_, index) => stop(String(index), index * 500));
  const waypoints = new URL(googleMapsUrl(route, many)).searchParams.get('waypoints').split('|');
  assert.equal(waypoints.length, 9);
  assert.equal(new URL(googleMapsUrl({ ...route, turns: [] }, [])).searchParams.get('waypoints'), null);
});

test('Google Maps is led around a loop, and along a track from another app', () => {
  const waypoints = (changes) => new URL(googleMapsUrl({ ...route, ...changes }, [])).searchParams.get('waypoints')?.split('|');
  assert.equal(waypoints({ turns: [], coordinates: [[18.5, 73.8], [18.6, 73.8], [18.6, 73.9], [18.5, 73.8]] }).length, 3);
  assert.equal(waypoints({}).length, 3);
});

test('file names are safe whatever the ride is called', () => {
  assert.equal(gpxFileName('Pune / Goa: day #1?'), 'Pune-Goa-day-1.gpx');
  assert.equal(gpxFileName('../..'), 'ride.gpx');
  assert.equal(gpxFileName('सिंहगड ride'), 'सिंहगड-ride.gpx');
});

test('choosing a day keeps the time, but never offers one that has passed', () => {
  const day = new Date(2026, 11, 25).getTime();
  const at = (hours, minutes, date = 25) => new Date(2026, 11, date, hours, minutes).getTime();
  assert.equal(meetingOn(day, null, at(5, 0)), at(7, 0));
  assert.equal(meetingOn(day, at(9, 30, 27), at(5, 0)), at(9, 30));
  assert.equal(meetingOn(day, null, at(17, 53)), at(18, 15));
  assert.equal(meetingOn(new Date(2026, 11, 26).getTime(), null, at(17, 53)), at(7, 0, 26));
});
