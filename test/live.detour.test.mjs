import assert from 'node:assert/strict';
import { setImmediate as immediate } from 'node:timers/promises';
import { test } from 'node:test';
import { measureRoute } from '../src/group/groupRide.ts';
import { createDetours } from '../src/live/detour.ts';

const at = (north, east) => ({
  latitude: 18.5 + north / 111_195,
  longitude: 73.8 + east / 111_195 / Math.cos(18.5 * Math.PI / 180),
});
const line = (points, turns) => ({
  id: 'r', name: '', region: '', start: '', meters: 0, roads: [], turns,
  coordinates: points.map(([north, east]) => Object.values(at(north, east))),
});
const group = measureRoute(line([[0, 0], [10_000, 0]]));

function rider(answer, saved) {
  const clock = { now: 1_800_000_000_000 };
  const asked = [];
  const said = [];
  const detours = createDetours({
    now: () => clock.now,
    onFound: (text) => said.push(text),
    find: async (from, to) => {
      asked.push({ from, north: Math.round((to.latitude - 18.5) * 111_195), at: clock.now });
      const data = answer(asked.length);
      if (!data) throw new Error('no signal');
      return data;
    },
  }, saved);
  const go = async (north, east, { offRoute = true, stops = [], seconds = 2, route = group } = {}) => {
    clock.now += seconds * 1000;
    const fix = { ...at(north, east), accuracy: 5, speed: 10, heading: 90, timestamp: clock.now };
    said.push(...detours.follow({ fix, route, progress: north, offRoute, stops }));
    await immediate();
  };
  return { asked, said, detours, go, clock };
}

const back = () => line([[2000, 100], [2000, 600], [2500, 600], [2500, 0]], [
  { at: 500, kind: 'left', text: 'Turn left onto Link Road' }, { at: 1000, kind: 'left', text: 'Turn left' },
]);

test('a rider off the route gets directions to a point further on, and hears the turns', async () => {
  const { asked, said, detours, go } = rider(back);
  await go(2000, 0, { offRoute: false });
  assert.equal(asked.length, 0);
  await go(2000, 100);
  assert.deepEqual(asked.map(({ north }) => north), [2400]);
  assert.deepEqual(said, ['New directions. In 500 meters, turn left onto Link Road']);
  for (let east = 120; east <= 600; east += 20) await go(2000, east);
  assert.deepEqual(said.slice(1), ['Turn left onto Link Road']);
  assert.equal(asked.length, 1);
  await go(2500, 10, { offRoute: false });
  assert.equal(detours.current, null);
});

test('the way back never skips a planned stop', async () => {
  const { asked, go } = rider(back);
  await go(2000, 100, { stops: [{ distance: 1500 }, { distance: 2150 }] });
  assert.equal(asked[0].north, 2150);
});

test('another wrong turn asks again, but the free service is never asked often', async () => {
  const { asked, go } = rider(back);
  for (let count = 0; count < 60; count += 1) await go(2000 - count * 10, 100 + count * 10);
  assert.ok(asked.length >= 2 && asked.length <= 8, `asked ${asked.length} times`);
  asked.slice(1).forEach(({ at: time }, index) => assert.ok(time - asked[index].at >= 15_000));
});

test('without signal it tries less and less often, and then still finds the way', async () => {
  let signal = false;
  const { asked, said, go } = rider(() => signal && back());
  for (let count = 0; count < 300; count += 1) await go(2000, 100);
  assert.ok(asked.length >= 4 && asked.length <= 7, `asked ${asked.length} times`);
  signal = true;
  await go(2000, 100, { seconds: 300 });
  assert.equal(said.length, 1);
});

test('an answer that comes after the rider is back is ignored', async () => {
  const { said, detours, go, clock } = rider(back);
  clock.now += 1;
  const fix = { ...at(2000, 100), accuracy: 5, speed: 10, heading: null, timestamp: clock.now };
  detours.follow({ fix, route: group, progress: 2000, offRoute: true, stops: [] });
  detours.follow({ fix, route: group, progress: 2000, offRoute: false, stops: [] });
  await immediate();
  assert.deepEqual([said, detours.current], [[], null]);
  void go;
});

test('a restart of the app keeps the directions instead of asking again', async () => {
  const first = rider(back);
  await first.go(2000, 100);
  const second = rider(back, JSON.parse(JSON.stringify(first.detours.memory())));
  await second.go(2000, 200);
  assert.equal(second.asked.length, 0);
  assert.ok(Math.abs(second.detours.current.distance - 100) < 2);
  const never = rider(back, JSON.parse(JSON.stringify(rider(back).detours.memory())));
  await never.go(2000, 100);
  assert.equal(never.asked.length, 1);
});

test('riding home after arriving brings no directions back to the destination', async () => {
  const { asked, go } = rider(back);
  await go(9900, 0, { offRoute: false });
  for (let east = 100; east < 2000; east += 100) await go(9950, east);
  assert.equal(asked.length, 0);
});
