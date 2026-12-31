import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { setImmediate as immediate } from 'node:timers/promises';
import { addAlert, eventAlert, jamAlert, newStatusAlerts, openAlerts, planChange, regroupAlert } from '../src/live/alerts.ts';
import { createSoundQueue } from '../src/live/soundQueue.ts';

const rider = (id, kind, since = 1000) => ({ id, name: id, status: kind && { kind, since } });

test('statuses are announced once, help first, and never your own', () => {
  const riders = [rider('you', 'fuel'), rider('Joel', 'food'), rider('Asha', 'help'), rider('Dev', null)];
  const first = newStatusAlerts(riders, {}, 'you');
  assert.deepEqual(first.alerts.map(({ title, urgent }) => [title, urgent]), [
    ['Asha needs help', true], ['Joel is stopping for food', false],
  ]);
  assert.deepEqual(newStatusAlerts(riders, first.seen, 'you').alerts, []);
  const again = newStatusAlerts([rider('Asha', 'help', 9000)], first.seen, 'you');
  assert.equal(again.alerts.length, 1);
});

test('a routine alert replaces another one but never a call for help', () => {
  const [help] = newStatusAlerts([rider('Asha', 'help')], {}, 'you').alerts;
  const [food] = newStatusAlerts([rider('Joel', 'food')], {}, 'you').alerts;
  const [fuel] = newStatusAlerts([rider('Dev', 'fuel')], {}, 'you').alerts;
  assert.deepEqual(addAlert(addAlert([], food), fuel), [fuel]);
  assert.equal(addAlert([help], food)[0], help);
  assert.equal(addAlert([food], help)[0], help);
  const second = { ...help, id: 'other', riderId: 'Dev' };
  assert.equal(addAlert([help], second).length, 2);
});

test('a call for help goes away once that rider is fine or gone', () => {
  const [help] = newStatusAlerts([rider('Asha', 'help')], {}, 'you').alerts;
  const alerts = [help];
  assert.equal(openAlerts(alerts, [rider('Asha', 'help')]), alerts);
  assert.deepEqual(openAlerts(alerts, [rider('Asha', null)]), []);
  assert.deepEqual(openAlerts(alerts, []), []);
});

test('events read naturally and skip what this rider did', () => {
  const event = (more) => ({ id: 'e', at: 0, riderId: 'asha', riderName: 'Asha', ...more });
  const read = (more) => eventAlert(event(more), 'you');
  assert.equal(read({ kind: 'joined' }).title, 'Asha joined the ride');
  assert.equal(read({ kind: 'message', text: 'Slow down' }).detail, 'Slow down');
  assert.equal(read({ kind: 'status', status: 'help' }), null);
  assert.equal(eventAlert(event({ kind: 'joined' }), 'asha'), null);
});

test('a request to regroup is announced once, late if need be, and not to the captain', () => {
  const ride = {
    plan: { stops: [{ id: 's', label: 'HP pump' }] },
    riders: [{ id: 'asha', name: 'Asha', captain: true }, { id: 'you', name: 'You', captain: false }],
    regroup: { stopId: 's', place: null, since: 5 },
  };
  assert.equal(regroupAlert(ride, null, 'you').detail, 'Meet at HP pump');
  assert.equal(regroupAlert({ ...ride, regroup: { ...ride.regroup, stopId: null } }, 4, 'you').detail, 'Meet where Asha is');
  assert.equal(regroupAlert(ride, 5, 'you'), null);
  assert.equal(regroupAlert(ride, null, 'asha'), null);
  assert.equal(regroupAlert({ ...ride, regroup: null }, null, 'you'), null);
  assert.equal(regroupAlert({ ...ride, regroup: undefined }, null, 'you'), null, 'a ride saved by an older version');
});

test('riders are told what the captain changed, and nothing when it is the same', () => {
  const route = { id: 'r', start: 'Pune', name: 'Lonavala', meters: 64_000, coordinates: [[0, 0], [1, 1]] };
  const plan = {
    name: 'Sunday ride', meetAt: new Date(2026, 11, 27, 6, 30).getTime(), meetPlace: 'Fuel station', route,
    stops: [{ id: 'a', label: 'Tea', distance: 1 }, { id: 'b', label: 'HP pump', distance: 2 }],
  };
  assert.equal(planChange(plan, structuredClone(plan)), null);
  assert.equal(planChange(plan, { ...plan, meetAt: new Date(2026, 11, 27, 7, 0).getTime() }), 'Meet Sun 27 Dec, 7:00 am at Fuel station');
  assert.equal(planChange(plan, { ...plan, meetAt: null, meetPlace: '' }), 'No meeting time or place');
  assert.equal(
    planChange(plan, { ...plan, route: { ...route, id: 'r2', meters: 66_000 }, stops: [plan.stops[1], { id: 'c', label: 'Dhaba', distance: 3 }] }),
    'The route is now 66.0 km. New stop: Dhaba. No stop at Tea',
  );
  assert.equal(planChange(plan, { ...plan, name: 'Hills', route: { ...route, id: 'r3', name: 'Mahabaleshwar', meters: 120_000 } }),
    'New route: Pune to Mahabaleshwar, 120.0 km. Now called Hills');
});

/** Records what plays; each sound ends when told to. */
function speaker() {
  const clock = { now: 0 };
  const queue = createSoundQueue(() => clock.now);
  const log = [];
  const ends = {};
  const add = (name, options) => queue.add({
    seconds: 10,
    play: () => new Promise((resolve) => {
      log.push(name);
      ends[name] = resolve;
    }),
    stop: () => log.push(`${name} stopped`),
    ...options,
  });
  const end = async (name) => {
    ends[name]();
    await immediate();
  };
  return { clock, queue, log, add, end };
}

test('sounds play one after another, and a call for help goes first', async () => {
  const { log, add, end } = speaker();
  add('voice');
  add('stop ahead');
  assert.deepEqual(log, ['voice']);
  add('help', { urgent: true });
  add('second help', { urgent: true });
  assert.deepEqual(log, ['voice', 'voice stopped', 'help']);
  await end('voice');
  assert.equal(log.length, 3, 'the end of a stopped sound changes nothing');
  await end('help');
  await end('second help');
  assert.deepEqual(log.slice(3), ['second help', 'stop ahead']);
  await end('stop ahead');
});

test('a direction whose moment has passed is not spoken', async () => {
  const { clock, log, add, end } = speaker();
  add('voice');
  add('turn left', { before: 5000 });
  clock.now = 8000;
  await end('voice');
  assert.deepEqual(log, ['voice']);
});

test('a sound that never reports its end does not silence the rest, even with frozen timers', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { clock, log, add } = speaker();
  add('broken');
  clock.now = 11_000;
  add('next');
  assert.deepEqual(log, ['broken', 'broken stopped', 'next']);
  mock.timers.reset();
});

test('nothing plays while the rider is talking', async () => {
  const { queue, log, add, end } = speaker();
  queue.hold();
  add('voice');
  assert.deepEqual(log, []);
  queue.release();
  assert.deepEqual(log, ['voice']);
  await end('voice');
});

test('a shared Jam is announced once, and not to who shared it', () => {
  const ride = { jam: { url: 'https://spotify.link/a', riderId: 'b', since: 5 }, riders: [{ id: 'a', name: 'Asha' }, { id: 'b', name: 'Binu' }] };
  assert.equal(jamAlert(ride, null, 'a').title, 'Binu shared a Jam');
  assert.equal(jamAlert(ride, 5, 'a'), null);
  assert.equal(jamAlert(ride, null, 'b'), null);
  assert.equal(jamAlert({ ...ride, jam: null }, null, 'a'), null);
  assert.equal(jamAlert({ riders: ride.riders }, null, 'a'), null);
});
