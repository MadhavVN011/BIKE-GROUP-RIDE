import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftOf, emptyDraft, placesOf, routeChoices } from '../src/plan/draft.ts';

const place = (id, name) => ({ id, name, detail: '', latitude: 18.5, longitude: 73.8 });
const route = { id: 'planned-1', name: 'Lonavala', region: '', start: 'Pune', meters: 64_000, coordinates: [[18.5, 73.8], [18.7, 73.4]], roads: [], turns: [] };
const plan = { name: 'Sunday ride', meetAt: 5, meetPlace: 'Pune', route, stops: [{ id: 'tea', label: 'Tea', kind: 'food', distance: 10 }] };
const draft = {
  ...emptyDraft, start: place('here', 'Pune'), destination: place('N1', 'Lonavala'), vias: [{ place: place('tea', 'Tea'), kind: 'food' }],
  avoidTolls: true, route, routedFor: 'choices', stops: plan.stops,
};

test('a ride planned on this phone can be changed as freely as before, without asking for the route again', () => {
  const choices = JSON.parse(JSON.stringify(routeChoices(draft, route.id)));
  const change = draftOf(plan, choices);
  assert.equal(change.step, 'create');
  assert.deepEqual(change.vias, draft.vias);
  assert.equal(change.avoidTolls, true);
  assert.equal(change.routedFor, 'choices');
  assert.equal('routeId' in change, false);
  assert.deepEqual([change.name, change.meetAt, change.stops], ['Sunday ride', 5, plan.stops]);
});

test('a fixed route can be replaced by one with the same ends and stops', () => {
  const { start, destination, vias } = placesOf(route, [{ id: 'tea', label: 'Tea', kind: 'food', distance: 0 }]);
  assert.deepEqual([start.name, start.latitude, start.longitude], ['Pune', 18.5, 73.8]);
  assert.deepEqual([destination.name, destination.latitude, destination.longitude], ['Lonavala', 18.7, 73.4]);
  assert.deepEqual([vias[0].place.id, vias[0].place.name, vias[0].kind, vias[0].place.latitude], ['tea', 'Tea', 'food', 18.5]);
});

test('choices for another route are not used', () => {
  const change = draftOf(plan, routeChoices(draft, 'planned-0'));
  assert.equal(change.destination, null);
  assert.equal(change.routedFor, null);
  assert.deepEqual(change.route, route);
  assert.equal(routeChoices({ ...draft, destination: null }, route.id), null, 'imported routes have none');
});

test('a meeting place follows the start only when it was the start', () => {
  assert.equal(draftOf(plan, null).meetPlace, null);
  assert.equal(draftOf({ ...plan, meetPlace: 'Fuel station' }, null).meetPlace, 'Fuel station');
  assert.equal(draftOf({ ...plan, meetPlace: 'Pu' }, null).meetPlace, 'Pu', 'typed, and only looks like the start');
  assert.equal(draftOf({ ...plan, meetPlace: '' }, null).meetPlace, '', 'none stays none');
});
