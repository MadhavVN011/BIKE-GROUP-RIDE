import assert from 'node:assert/strict';
import { setImmediate as immediate } from 'node:timers/promises';
import { test } from 'node:test';
import { errorStatus } from '../src/live/protocol.ts';
import { createAccess } from '../src/live/access.ts';

const day = 24 * 60 * 60 * 1000;

function phone() {
  const world = { now: 1_800_000_000_000, up: true, answer: null, asked: [], storage: new Map(), secrets: new Map() };
  const store = (map) => ({
    get: async (key) => map.get(key) ?? null,
    set: async (key, value) => void map.set(key, value),
    remove: async (key) => void map.delete(key),
  });
  const open = (serverUrl = 'https://ride.example/') => createAccess({
    serverUrl, storage: store(world.storage), secrets: store(world.secrets), now: () => world.now,
    fetch: async (url, { headers, body }) => {
      if (!world.up) throw new TypeError('Network request failed');
      world.asked.push({ path: new URL(url).pathname, key: headers.Authorization, body: body && JSON.parse(body) });
      if (world.answer) return Response.json({ error: world.answer }, { status: errorStatus[world.answer] });
      if (url.endsWith('/login')) return Response.json({ token: 'joels-token', name: 'Joel', role: 'partner' }, { status: 201 });
      return Response.json({ name: 'Joel', role: 'partner' });
    },
  });
  return { world, open };
}

async function signedIn() {
  const { world, open } = phone();
  const access = open();
  await access.load();
  await access.signIn('ABCD-2345');
  return { world, open, access };
}

const joel = { phase: 'open', access: { name: 'Joel', role: 'partner' } };

test('a copy of the app without a server needs no sign-in', async () => {
  const { world, open } = phone();
  const access = open(null);
  await access.load();
  await access.check();
  assert.deepEqual([access.getState(), world.asked], [{ phase: 'open', access: null }, []]);
});

test('a partner signs in once and stays signed in', async () => {
  const { world, open, access } = await signedIn();
  assert.deepEqual(world.asked[0], { path: '/login', key: undefined, body: { code: 'ABCD-2345' } });
  assert.deepEqual(access.getState(), joel);
  const later = open();
  assert.equal(later.getState().phase, 'loading');
  await later.load();
  assert.deepEqual(later.getState(), joel);
  assert.equal(later.headers().Authorization, 'Bearer joels-token');
});

test('a wrong code says so and keeps the app closed', async () => {
  const { world, open } = phone();
  world.answer = 'wrong-code';
  const access = open();
  await access.load();
  await assert.rejects(access.signIn('NOPE'), /does not work/);
  assert.equal(access.getState().phase, 'signed-out');
});

test('cutting off closes the app, also after a restart without signal, until the captain lets them in', async () => {
  const { world, open, access } = await signedIn();
  world.answer = 'cut-off';
  await access.check();
  assert.equal(access.getState().phase, 'cut-off');
  world.up = false;
  const restarted = open();
  await restarted.load();
  assert.equal(restarted.getState().phase, 'cut-off');
  await restarted.check();
  assert.equal(restarted.getState().phase, 'cut-off');
  world.up = true;
  world.answer = null;
  await restarted.check();
  assert.deepEqual(restarted.getState(), joel);
});

test('the app works for a week without signal, and not after that', async () => {
  const { world, open } = await signedIn();
  world.up = false;
  world.now += 6 * day;
  const access = open();
  await access.load();
  await access.check();
  assert.deepEqual(access.getState(), joel);
  world.now += 2 * day;
  await access.check();
  assert.equal(access.getState().phase, 'stale');
  world.up = true;
  await access.check();
  assert.deepEqual(access.getState(), joel);
});

test('a broken server does not close the app, but being signed out does', async () => {
  const { world, access } = await signedIn();
  world.answer = 'server-error';
  await access.check();
  assert.deepEqual(access.getState(), joel);
  world.answer = 'signed-out';
  await access.check();
  assert.equal(access.getState().phase, 'signed-out');
  assert.deepEqual([world.secrets.size, world.storage.size], [0, 0]);
});

test('it checks in every five minutes at most', async () => {
  const { world, access } = await signedIn();
  await access.check();
  const before = world.asked.length;
  access.tick();
  world.now += 6 * 60 * 1000;
  access.tick();
  access.tick();
  await immediate();
  assert.equal(world.asked.length, before + 1);
});

test('a sign-in that could not be read is found again on the next try', async () => {
  const { world, open } = await signedIn();
  const { get } = world.secrets;
  world.secrets.get = () => {
    throw new Error('busy');
  };
  const access = open();
  await access.load();
  assert.equal(access.getState().phase, 'signed-out');
  assert.equal(world.secrets.size, 1);
  world.secrets.get = get;
  await access.load();
  assert.deepEqual(access.getState(), joel);
});
