import { env } from 'cloudflare:workers';
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { afterEach, expect, test, vi } from 'vitest';
import { closeCodes, limits } from '../../src/live/protocol.ts';
import {
  addPartner, connect, create, day, here, join, liveRide, signIn, newAddress, newPlan, newRider, post, request, rideObject, settle,
} from './helpers.mjs';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function travelTo(time) {
  vi.useFakeTimers({ toFake: ['Date'], now: time });
}

const stored = (code) => runInDurableObject(rideObject(code), async (_, state) => ({
  text: JSON.stringify([...await state.storage.list()]),
  alarm: await state.storage.getAlarm(),
}));

test('friends create, join, start, share, signal, talk, regroup and end a ride', async () => {
  const asha = await create();
  expect(asha.code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
  expect(asha.token).toMatch(/^[\w-]{43}$/);
  const captain = await connect(asha);
  await captain.until(() => captain.ride());
  expect(captain.last('ride').you).toBe(asha.riderId);
  expect(captain.ride()).toMatchObject({ code: asha.code, phase: 'lobby', startedAt: null, endedAt: null });
  expect(captain.ride().riders).toMatchObject([{ captain: true, online: true, sharing: false, status: null, position: null, phone: '+91 98765 43210' }]);

  const binu = await join(asha.code, 'Binu');
  await captain.until(() => captain.last('event')?.event.kind === 'joined');
  expect(captain.ride().riders[1]).toMatchObject({ name: 'Binu', captain: false, online: false, sharing: false });
  const rider = await connect(binu);
  await captain.until(() => captain.rider(binu.riderId).online);

  captain.send({ type: 'plan', plan: newPlan({ name: 'Longer ride' }) });
  await rider.until(() => rider.ride()?.plan.name === 'Longer ride');
  await captain.until(() => captain.last('planned'));
  expect(rider.of('planned')).toEqual([]);
  captain.send({ type: 'start' });
  await rider.until(() => rider.ride().phase === 'live');
  expect(rider.ride().riders.every(({ sharing }) => !sharing)).toBe(true);

  rider.send({ type: 'sharing', on: true });
  await captain.until(() => captain.rider(binu.riderId).sharing);
  rider.send({ type: 'position', position: here, ageMs: 2000 });
  const { position, now, riderId } = await captain.until(() => captain.last('position'));
  expect(riderId).toBe(binu.riderId);
  expect(position).toMatchObject(here);
  expect(now - position.at).toBeGreaterThanOrEqual(2000);
  expect(now - position.at).toBeLessThan(3000);

  rider.send({ type: 'status', status: 'fuel' });
  await captain.until(() => captain.last('event')?.event.status === 'fuel');
  expect(captain.rider(binu.riderId).status.kind).toBe('fuel');
  await rider.until(() => rider.rider(binu.riderId).status?.kind === 'fuel');
  rider.send({ type: 'status', status: null });
  await captain.until(() => captain.rider(binu.riderId).status === null);

  rider.send({ type: 'message', text: '  Wait for me  ' });
  await captain.until(() => captain.last('event')?.event.text === 'Wait for me');
  expect(captain.last('event').event).toMatchObject({ riderId: binu.riderId, riderName: 'Binu' });

  rider.send({ type: 'voice', mime: 'audio/mp4', seconds: 3, data: 'AAAA' });
  await captain.until(() => captain.last('voice'));
  expect(captain.last('voice')).toMatchObject({ riderId: binu.riderId, riderName: 'Binu', mime: 'audio/mp4', seconds: 3, data: 'AAAA' });
  expect((await stored(asha.code)).text).not.toContain('AAAA');

  captain.send({ type: 'regroup', stopId: 's1' });
  await rider.until(() => rider.last('regroup')?.regroup.stopId === 's1');
  // Nobody is told about what they did themselves.
  expect(rider.of('event').every(({ event }) => event.riderId !== binu.riderId)).toBe(true);
  expect(rider.of('voice')).toEqual([]);

  captain.send({ type: 'end' });
  await rider.until(() => rider.closed === closeCodes.ended);
  await captain.until(() => captain.closed === closeCodes.ended);
  expect(rider.ride().phase).toBe('ended');
  expect(rider.ride().riders).toMatchObject([{ sharing: false, position: null, status: null }, { sharing: false, position: null, status: null }]);

  const again = await connect(binu);
  await again.until(() => again.closed === closeCodes.ended);
  expect(again.ride().phase).toBe('ended');
  expect((await post(`/rides/${asha.code}/riders`, { rider: newRider('Late') }, { headers: await signIn() })).status).toBe(410);
});

test('positions reach riders only while the ride is live and the sender is sharing', async () => {
  const asha = await create();
  const binu = await join(asha.code, 'Binu');
  const captain = await connect(asha);
  const rider = await connect(binu);
  const report = { type: 'position', position: here, ageMs: 0 };

  rider.send({ type: 'sharing', on: true });
  rider.send(report);
  await captain.until(() => captain.rider(binu.riderId)?.sharing);
  captain.send({ type: 'start' });
  await rider.until(() => rider.ride().phase === 'live');
  captain.send(report);
  await settle();
  expect(captain.of('position')).toEqual([]);
  expect(rider.of('position')).toEqual([]);
  expect((await stored(asha.code)).text).not.toContain('18.5204');

  rider.send(report);
  await captain.until(() => captain.last('position'));
  expect((await stored(asha.code)).text).toContain('18.5204');
  rider.send({ type: 'sharing', on: false });
  await captain.until(() => !captain.rider(binu.riderId).sharing);
  expect(captain.rider(binu.riderId).position).toBeNull();
  expect((await stored(asha.code)).text).not.toContain('18.5204');
  await evictDurableObject(rideObject(asha.code));
  rider.send(report);
  await settle();
  expect(captain.of('position')).toHaveLength(1);

  rider.send({ type: 'sharing', on: true });
  await captain.until(() => captain.rider(binu.riderId).sharing);
  expect(captain.rider(binu.riderId).position).toBeNull();
  rider.send(report);
  await captain.until(() => captain.of('position').length === 2);
  captain.send({ type: 'end' });
  await rider.until(() => rider.closed);
  expect((await stored(asha.code)).text).not.toContain('18.5204');
});

test('an older position never replaces a newer one', async () => {
  const { phones: [captain, rider] } = await liveRide('Binu');
  rider.send({ type: 'position', position: here, ageMs: 0 });
  rider.send({ type: 'position', position: { ...here, latitude: 10 }, ageMs: 5000 });
  await captain.until(() => captain.last('position'));
  await settle();
  expect(captain.of('position')).toHaveLength(1);
});

test('only the captain can start, end, regroup, change the plan or remove riders', async () => {
  const asha = await create();
  const binu = await join(asha.code, 'Binu');
  const captain = await connect(asha);
  const rider = await connect(binu);
  const actions = [
    { type: 'start' }, { type: 'end' }, { type: 'plan', plan: newPlan() }, { type: 'regroup', stopId: null },
    { type: 'regrouped' }, { type: 'remove', riderId: asha.riderId },
  ];
  actions.forEach((action) => rider.send(action));
  await rider.until(() => rider.of('error').length === actions.length);
  expect(rider.of('error').every(({ error }) => error === 'not-allowed')).toBe(true);
  expect(captain.ride().phase).toBe('lobby');
  expect(captain.closed).toBeNull();
});

test('a removed rider is disconnected and cannot come back', async () => {
  const { members: [, binu], phones: [captain, rider, third] } = await liveRide('Binu', 'Chitra');
  captain.send({ type: 'remove', riderId: binu.riderId });
  await rider.until(() => rider.closed === closeCodes.removed);
  await third.until(() => third.last('event')?.event.kind === 'left');
  expect(third.ride().riders.map(({ name }) => name)).toEqual(['Asha', 'Chitra']);
  const refused = await connect(binu);
  await refused.until(() => refused.closed === closeCodes.notAllowed);
  expect(refused.messages).toEqual([]);
  captain.send({ type: 'remove', riderId: captain.id });
  captain.send({ type: 'remove', riderId: 'nobody' });
  await captain.until(() => captain.of('error').length === 2);
  expect(captain.of('error').map(({ error }) => error)).toEqual(['bad-request', 'not-found']);
});

test('the longest-standing rider takes over from the captain, and the last one out deletes the ride', async () => {
  const { code, members, phones: [captain, second, third] } = await liveRide('Binu', 'Chitra');
  captain.send({ type: 'leave' });
  await captain.until(() => captain.closed === closeCodes.left);
  await third.until(() => third.ride()?.riders[0].name === 'Binu');
  expect(third.ride().riders.map((rider) => rider.captain)).toEqual([true, false]);
  second.send({ type: 'regroup', stopId: null });
  await third.until(() => third.last('regroup')?.regroup.stopId === null);
  second.send({ type: 'leave' });
  third.send({ type: 'leave' });
  await third.until(() => third.closed === closeCodes.left);
  expect((await request(`/rides/${code}`, { headers: await signIn() })).status).toBe(404);
  expect(await stored(code)).toEqual({ text: '[]', alarm: null });
  const late = await connect(members[1]);
  await late.until(() => late.closed === closeCodes.notAllowed);
});

test('a request to regroup waits for phones without signal, until everyone is there', async () => {
  const { code, members, phones: [captain, rider] } = await liveRide('Binu');
  rider.socket.close(1000);
  await captain.until(() => captain.rider(rider.id)?.online === false);
  captain.send({ type: 'regroup', stopId: 's1' });
  await captain.until(() => captain.last('regroup'));
  await evictDurableObject(rideObject(code));

  const back = await connect(members[1]);
  await back.until(() => back.ride());
  expect(back.ride().regroup).toMatchObject({ stopId: 's1', place: null });
  captain.send({ type: 'regrouped' });
  await back.until(() => back.last('regroup')?.regroup === null);

  captain.send({ type: 'regroup', stopId: 's1' });
  await back.until(() => back.last('regroup').regroup);
  captain.send({ type: 'plan', plan: newPlan({ stops: [] }) });
  await back.until(() => back.ride().plan.stops.length === 0);
  expect(back.ride().regroup).toBeNull();
});

test('the place to regroup is forgotten when the captain stops sharing, leaves or ends the ride', async () => {
  const { code, phones: [captain, rider] } = await liveRide('Binu');
  const meetHere = async () => {
    captain.send({ type: 'sharing', on: true });
    captain.send({ type: 'position', position: here, ageMs: 0 });
    captain.send({ type: 'regroup', stopId: null });
    await rider.until(() => rider.last('regroup')?.regroup?.place);
    expect(rider.last('regroup').regroup.place).toEqual({ latitude: here.latitude, longitude: here.longitude });
  };
  await meetHere();
  captain.send({ type: 'sharing', on: false });
  await rider.until(() => rider.last('regroup').regroup.place === null);
  expect((await stored(code)).text).not.toContain('18.5204');

  await meetHere();
  captain.send({ type: 'leave' });
  await rider.until(() => rider.ride()?.riders.length === 1);
  expect(rider.ride().regroup).toBeNull();
  expect((await stored(code)).text).not.toContain('18.5204');
});

test('a second connection of the same rider replaces the first', async () => {
  const { members, phones: [captain, rider] } = await liveRide('Binu');
  rider.send({ type: 'position', position: here, ageMs: 0 });
  await captain.until(() => captain.last('position'));
  const second = await connect(members[1]);
  await rider.until(() => rider.closed);
  expect(Object.values(closeCodes)).not.toContain(rider.closed);
  await second.until(() => second.ride());
  expect(second.rider(second.id).position).toMatchObject(here);
  await settle();
  expect(captain.of('rider')).toEqual([]);
  second.send({ type: 'message', text: 'Back' });
  await captain.until(() => captain.last('event')?.event.text === 'Back');

  second.socket.close(1000);
  await captain.until(() => captain.rider(second.id)?.online === false);
  expect(captain.rider(second.id).position).toMatchObject(here);
});

test('a sleeping or restarted ride carries on where it was', async () => {
  const { code, members, phones: [captain, rider] } = await liveRide('Binu');
  const stub = rideObject(code);
  rider.send({ type: 'position', position: here, ageMs: 0 });
  rider.send({ type: 'position', position: { ...here, latitude: 18.6 }, ageMs: 0 });
  await captain.until(() => captain.of('position').length === 2);

  await evictDurableObject(stub);
  captain.send('ping');
  await captain.until(() => captain.last('pong'));
  rider.send({ type: 'status', status: 'help' });
  await captain.until(() => captain.last('event')?.event.status === 'help');
  expect(captain.rider(rider.id)).toMatchObject({ online: true, sharing: true, position: { latitude: 18.6 } });

  await evictDurableObject(stub, { webSockets: 'close' });
  await captain.until(() => captain.closed);
  const back = await connect(members[0]);
  await back.until(() => back.ride());
  expect(back.ride().phase).toBe('live');
  expect(back.rider(rider.id)).toMatchObject({ online: false, sharing: true, status: { kind: 'help' } });
  expect(back.rider(rider.id).position).not.toBeNull();
});

test('a live ride ends after a day and is deleted a day later', async () => {
  const { code, phones: [captain, rider] } = await liveRide('Binu');
  rider.send({ type: 'position', position: here, ageMs: 0 });
  await captain.until(() => captain.last('position'));
  const start = Date.now();
  expect((await stored(code)).alarm).toBeGreaterThan(start + day - 60_000);
  expect((await stored(code)).alarm).toBeLessThanOrEqual(start + day);

  await runDurableObjectAlarm(rideObject(code));
  expect(captain.closed).toBeNull();
  travelTo(start + day);
  await runDurableObjectAlarm(rideObject(code));
  await rider.until(() => rider.closed === closeCodes.ended);
  expect(rider.ride().phase).toBe('ended');
  expect((await stored(code)).text).not.toContain('18.5204');
  expect((await stored(code)).alarm).toBe(start + 2 * day);

  travelTo(start + 2 * day);
  await runDurableObjectAlarm(rideObject(code));
  expect(await stored(code)).toEqual({ text: '[]', alarm: null });
});

test('a ride that never starts is deleted 30 days after it was due', async () => {
  const meetAt = Date.now() + 100 * day;
  const asha = await create(newPlan({ meetAt }));
  expect((await stored(asha.code)).alarm).toBe(meetAt + 30 * day);
  const captain = await connect(asha);
  captain.send({ type: 'plan', plan: newPlan({ meetAt: null }) });
  await captain.until(() => captain.ride()?.plan.meetAt === null);
  const { alarm } = await stored(asha.code);
  expect(Math.abs(alarm - Date.now() - 30 * day)).toBeLessThan(60_000);
  travelTo(alarm);
  await runDurableObjectAlarm(rideObject(asha.code));
  await captain.until(() => captain.closed === closeCodes.ended);
  expect(await stored(asha.code)).toEqual({ text: '[]', alarm: null });
});

test('clearing the meeting time of an old ride does not delete it', async () => {
  const start = Date.now();
  const asha = await create(newPlan({ meetAt: start + 40 * day }));
  travelTo(start + 35 * day);
  const captain = await connect(asha);
  captain.send({ type: 'plan', plan: newPlan({ meetAt: null }) });
  await captain.until(() => captain.last('planned'));
  expect((await stored(asha.code)).alarm).toBeGreaterThanOrEqual(start + 65 * day);
  expect(captain.closed).toBeNull();
});

test('bad messages are refused without disturbing the ride', async () => {
  const { phones: [captain, rider] } = await liveRide('Binu');
  const plan = newPlan();
  const bad = [
    'not json', 'null', '[]', '{"type":"dance"}', { type: 'position', position: { ...here, latitude: 91 }, ageMs: 0 },
    { type: 'position', position: here, ageMs: 'soon' }, { type: 'sharing', on: 'yes' }, { type: 'status', status: 'bored' },
    { type: 'message', text: '   ' }, { type: 'message', text: 'x'.repeat(limits.message + 1) },
    { type: 'voice', mime: 'text/html', seconds: 3, data: 'AAAA' }, { type: 'voice', mime: 'audio/mp4', seconds: 3, data: '<b>!' },
    { type: 'plan', plan: { ...plan, stops: [{ ...plan.stops[0], distance: 20_000 }] } }, { type: 'regroup', stopId: 'nowhere' },
    `"${'x'.repeat(limits.plan + 2000)}"`,
  ];
  for (const [index, message] of bad.entries()) {
    // Spread out, so that these do not run into the rate limit.
    travelTo(Date.now() + 10_000);
    captain.send(message);
    await captain.until(() => captain.of('error').length === index + 1, JSON.stringify(message).slice(0, 80));
  }
  captain.socket.send(new Uint8Array([1, 2, 3]));
  await captain.until(() => captain.of('error').length === bad.length + 1);
  expect(captain.of('error').every(({ error }) => error === 'bad-request')).toBe(true);
  expect(rider.messages).toEqual([]);
  captain.send({ type: 'message', text: 'Still here', secret: 'x' });
  await rider.until(() => rider.last('event')?.event.text === 'Still here');
  expect(rider.last('event').event).not.toHaveProperty('secret');
});

test('a flood of messages is held back', async () => {
  const { phones: [captain, rider] } = await liveRide('Binu');
  travelTo(Date.now());
  for (let count = 0; count < 30; count += 1) rider.send({ type: 'position', position: here, ageMs: 0 });
  for (let count = 0; count < 10; count += 1) rider.send({ type: 'message', text: `${count}` });
  for (let count = 0; count < 5; count += 1) rider.send({ type: 'voice', mime: 'audio/mp4', seconds: 1, data: 'AAAA' });
  await rider.until(() => rider.of('error').length === 6);
  expect(rider.of('error').every(({ error }) => error === 'too-many-requests')).toBe(true);
  expect([captain.of('position').length, captain.of('event').length, captain.of('voice').length]).toEqual([10, 6, 3]);
  // Chatting too much does not stop a call for help.
  rider.send({ type: 'status', status: 'help' });
  await captain.until(() => captain.last('event').event.status === 'help');
  travelTo(Date.now() + 1000);
  rider.send({ type: 'position', position: here, ageMs: 0 });
  await captain.until(() => captain.of('position').length === 11);
});

test('requests are checked before anything is stored', async () => {
  const plan = newPlan();
  const route = (changes) => ({ plan: { ...plan, route: { ...plan.route, ...changes } } });
  const good = { rider: newRider('Asha'), plan };
  const bad = [
    '{', {}, { ...good, rider: newRider('') }, { ...good, rider: newRider('x'.repeat(41)) }, { ...good, rider: newRider('A', { color: 'red' }) },
    { ...good, rider: newRider('A', { phone: '1;ext=2' }) }, { ...good, plan: { ...plan, meetAt: Date.now() + 400 * day } },
    { ...good, ...route({ coordinates: [[0, 0]] }) }, { ...good, ...route({ coordinates: [[0, 0], [0, 200]] }) },
    { ...good, ...route({ coordinates: Array(limits.routePoints + 1).fill([1, 1]) }) }, { ...good, ...route({ meters: null }) },
    { ...good, ...route({ turns: [{ at: 0, kind: 'jump', text: '' }] }) },
    { ...good, ...route({ roads: Array(3000).fill({ at: 0, name: 'x'.repeat(190) }) }) },
    { ...good, plan: { ...plan, stops: Array(limits.stops + 1).fill(plan.stops[0]) } },
  ];
  const headers = await signIn();
  for (const body of bad) {
    const response = await post('/rides', body, { headers });
    expect([response.status, await response.json()], JSON.stringify(body).slice(0, 200)).toEqual([400, { error: 'bad-request' }]);
  }
  const { code } = await create({ ...plan, extra: 'dropped' }, { ...newRider('Asha'), extra: 'dropped' });
  expect((await stored(code)).text).not.toContain('dropped');
  expect((await post(`/rides/${code}/riders`, 'x'.repeat(2000), { headers })).status).toBe(400);

  const biggest = Array.from({ length: limits.routePoints }, (_, index) => [18 + index / 1e5, 73.123456]);
  await create(newPlan(route({ coordinates: biggest, meters: 45_000 }).plan));
});

test('the preview shows only what an invited friend needs', async () => {
  const plan = newPlan();
  const { code } = await create(plan);
  await join(code, 'Binu');
  const response = await request(`/rides/${code.toLowerCase()}`, { headers: await signIn() });
  expect(await response.json()).toEqual({
    code, phase: 'lobby', name: 'Sunday ride', captain: 'Asha', start: 'Pune', destination: 'Lonavala',
    meters: 11_120, meetAt: plan.meetAt, meetPlace: 'Fuel station', riders: 2,
  });
});

test('unknown codes, wrong tokens and other addresses are refused and store nothing', async () => {
  const headers = await signIn();
  for (const path of ['/rides/ZZZZZZ', '/rides/nope', '/rides', '/rides/ZZZZZZ/other', '/x']) {
    expect((await request(path, { headers })).status, path).toBe(404);
  }
  expect((await post('/rides/ZZZZZZ/riders', { rider: newRider('A') }, { headers })).status).toBe(404);
  const token = 'A'.repeat(43);
  const { code } = await create();
  for (const target of ['ZZZZZZ', code]) {
    const phone = await connect({ code: target, token });
    await phone.until(() => phone.closed === closeCodes.notAllowed);
    expect(phone.messages).toEqual([]);
  }
  expect((await request(`/rides/${code}/live`)).status).toBe(400);
  expect((await request(`/rides/${code}/live`, { headers: { Upgrade: 'websocket' } })).status).toBe(400);
  const tables = await runInDurableObject(rideObject('ZZZZZZ'), (_, state) =>
    state.storage.sql.exec('SELECT name FROM sqlite_master').toArray());
  expect(tables).toEqual([]);
});

test('tokens are stored only as hashes', async () => {
  const { code, token } = await create();
  expect((await stored(code)).text).not.toContain(token);
});

test('a ride never takes over a code that is in use', async () => {
  const asha = await create();
  const random = crypto.getRandomValues.bind(crypto);
  let codes = 0;
  vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
    // The first two codes come out as AAAAAA.
    return array instanceof Uint32Array && codes++ < 2 ? array.fill(0) : random(array);
  });
  const first = await create();
  codes = 1;
  const second = await create();
  expect(first.code).toBe('AAAAAA');
  expect(second.code).not.toBe('AAAAAA');
  expect(asha.code).not.toBe(second.code);
});

test('a ride takes no more riders than the limit', async () => {
  const { code } = await create();
  for (let count = 1; count < limits.riders; count += 1) await join(code, `Rider ${count}`);
  const response = await post(`/rides/${code}/riders`, { rider: newRider('One more') }, { headers: await signIn() });
  expect([response.status, await response.json()]).toEqual([409, { error: 'full' }]);
});

test('one address cannot create or look up many rides', async () => {
  const count = async (tries, send) => {
    const address = newAddress();
    let refused = 0;
    for (let index = 0; index < tries; index += 1) refused += (await send({ address })).status === 429;
    return refused;
  };
  const headers = await signIn();
  // Twice the limit, because a new minute can begin halfway.
  expect(await count(30, (options) => post('/rides', {}, { ...options, headers }))).toBeGreaterThan(0);
  expect(await count(130, (options) => request('/rides/ZZZZZZ', { ...options, headers }))).toBeGreaterThan(0);
  expect(await count(30, (options) => post('/login', { code: 'WRONG-CODE' }, options))).toBeGreaterThan(0);
  expect(await count(130, (options) => request('/join/ZZZZZZ', options))).toBeGreaterThan(0);
  expect(await count(130, (options) => post('/rides/ZZZZZZ/riders', { rider: newRider('A') }, { ...options, headers }))).toBeGreaterThan(0);
});

test('the join page opens the app and cannot be used to inject anything', async () => {
  const { code } = await create(newPlan({ name: '<img src=x onerror=alert(1)>', meetPlace: '"><script>' }), newRider('A & B'));
  const android = await request(`/join/${code}`, { headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 15)' } });
  const page = await android.text();
  expect(android.status).toBe(200);
  expect(android.headers.get('Content-Security-Policy')).toMatch(/default-src 'none'.*script-src 'nonce-/);
  expect(page).not.toMatch(/<img|"><script>/);
  expect(page).toContain('A &#38; B');
  expect(page).toContain(`intent://join/${code}#Intent;scheme=bikeridegroup;package=com.bikeridegroup.app;`);
  expect(page).toContain(`<p class="code">${code}</p>`);
  expect(await (await request(`/join/${code}`)).text()).toContain(`href="bikeridegroup://join/${code}"`);
  const missing = await request('/join/ZZZZZZ');
  expect(missing.status).toBe(404);
  expect(await missing.text()).toContain('Ride not found');
});

const answer = async (response) => [(await response).status, await (await response).json()];

test('nothing works without signing in, and partners cannot manage partners', async () => {
  const { code } = await create();
  const refused = [401, { error: 'signed-out' }];
  for (const headers of [{}, { Authorization: `Bearer ${'A'.repeat(43)}` }]) {
    expect(await answer(request('/me', { headers }))).toEqual(refused);
    expect(await answer(request('/partners', { headers }))).toEqual(refused);
    expect(await answer(request(`/rides/${code}`, { headers }))).toEqual(refused);
    expect(await answer(post(`/rides/${code}/riders`, { rider: newRider('A') }, { headers }))).toEqual(refused);
    expect(await answer(post('/rides', { rider: newRider('A'), plan: newPlan() }, { headers }))).toEqual(refused);
  }
  expect(await answer(post('/login', { code: 'AAAA-AAAA' }))).toEqual([403, { error: 'wrong-code' }]);
  expect(await answer(post('/login', {}))).toEqual([400, { error: 'bad-request' }]);
  const joel = await addPartner('Joel');
  expect(await answer(request('/me', { headers: joel.headers }))).toEqual([200, { name: 'Joel', role: 'partner' }]);
  expect(await answer(request('/me', { headers: await signIn('test capt code') }))).toEqual([200, { name: 'Captain', role: 'captain' }]);
  const denied = [403, { error: 'not-allowed' }];
  expect(await answer(request('/partners', { headers: joel.headers }))).toEqual(denied);
  for (const path of ['', '/cut-off', '/code', '/remove']) {
    expect(await answer(post(`/partners${path}`, { id: joel.id, name: 'X', on: false }, { headers: joel.headers }))).toEqual(denied);
  }
});

test('cutting a partner off closes their connection at once and refuses everything until they are let back in', async () => {
  const captain = await signIn();
  const joel = await addPartner('Joel');
  const meera = await addPartner('Meera');
  const asha = await create();
  const joelRides = await join(asha.code, 'Joel', joel.headers);
  const [first, second, third] = [await connect(asha), await connect(joelRides), await connect(await join(asha.code, 'Meera', meera.headers))];
  const cut = await answer(post('/partners/cut-off', { id: joel.id, on: true }, { headers: captain }));
  expect(cut[1].partners.find(({ id }) => id === joel.id)).toMatchObject({ name: 'Joel', cutOff: true });
  expect(cut[1].partners.find(({ id }) => id === meera.id).cutOff).toBe(false);
  await second.until(() => second.closed === closeCodes.cutOff);
  await first.until(() => first.ride()?.riders.length === 2);
  expect(first.ride().riders.map(({ name }) => name)).toEqual(['Asha', 'Meera']);
  expect([first.closed, third.closed]).toEqual([null, null]);
  const refused = [403, { error: 'cut-off' }];
  expect(await answer(request('/me', { headers: joel.headers }))).toEqual(refused);
  expect(await answer(post('/login', { code: joel.code }))).toEqual(refused);
  expect(await answer(request(`/rides/${asha.code}`, { headers: joel.headers }))).toEqual(refused);
  expect(await answer(post(`/rides/${asha.code}/riders`, { rider: newRider('Joel') }, { headers: joel.headers }))).toEqual(refused);
  const again = await connect(joelRides);
  await again.until(() => again.closed === closeCodes.notAllowed);

  await post('/partners/cut-off', { id: joel.id, on: false }, { headers: captain });
  expect((await request('/me', { headers: joel.headers })).status).toBe(200);
  await join(asha.code, 'Joel', joel.headers);
});

test('everyone but the captain can be cut off at once', async () => {
  const joel = await addPartner('Joel');
  const asha = await create();
  const [first, second] = [await connect(asha), await connect(await join(asha.code, 'Joel', joel.headers))];
  const captain = await signIn();
  const [, { partners }] = await answer(post('/partners/cut-off', { id: null, on: true }, { headers: captain }));
  expect(partners.every(({ cutOff }) => cutOff)).toBe(true);
  await second.until(() => second.closed === closeCodes.cutOff);
  await settle();
  expect(first.closed).toBeNull();
  expect((await request('/me', { headers: captain })).status).toBe(200);
});

test('a code works on one phone at a time, and a new code or removal signs the phone out', async () => {
  const captain = await signIn();
  const joel = await addPartner('Joel');
  const newer = await signIn(joel.code);
  expect((await request('/me', { headers: joel.headers })).status).toBe(401);
  expect((await request('/me', { headers: newer })).status).toBe(200);
  const [, renewed] = await answer(post('/partners/code', { id: joel.id }, { headers: captain }));
  expect(renewed.code).toMatch(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
  expect((await request('/me', { headers: newer })).status).toBe(401);
  expect((await post('/login', { code: joel.code })).status).toBe(403);
  const newest = await signIn(renewed.code);
  await post('/partners/remove', { id: joel.id }, { headers: captain });
  expect((await request('/me', { headers: newest })).status).toBe(401);
  expect(await answer(post('/partners/remove', { id: joel.id }, { headers: captain }))).toEqual([404, { error: 'not-found' }]);
  const saved = await runInDurableObject(env.CLUB.getByName('club'), async (_, state) => JSON.stringify([...await state.storage.list()]));
  for (const secret of [renewed.code, renewed.code.replace('-', ''), newest.Authorization.slice(7)]) expect(saved).not.toContain(secret);
});

test('riders hear since when someone has stood still', async () => {
  const { members: [, binu], phones: [captain, rider] } = await liveRide('Binu');
  const send = async (change) => {
    captain.clear();
    rider.send({ type: 'position', position: { ...here, ...change }, ageMs: 0 });
    await captain.until(() => captain.last('position'));
    return captain.last('position').position;
  };
  const first = await send({});
  await settle();
  const wandered = await send({ latitude: here.latitude + 0.0003 });
  expect(wandered.stillSince).toBe(first.stillSince);
  expect(wandered.at).toBeGreaterThan(first.at);
  const moved = await send({ latitude: here.latitude + 0.0008 });
  expect(moved.stillSince).toBe(moved.at);
  expect(JSON.stringify(captain.rider(binu.riderId) ?? {})).not.toContain('anchor');
});

test('any rider can share a Spotify Jam, which later riders also see', async () => {
  const url = 'https://spotify.link/AbC123';
  const { code, phones: [captain, binu, joel] } = await liveRide('Binu', 'Joel');
  binu.send({ type: 'jam', url });
  await captain.until(() => captain.last('jam'));
  expect(captain.last('jam').jam).toMatchObject({ url, riderId: binu.id });
  const late = await connect(await join(code, 'Meera'));
  await late.until(() => late.ride());
  expect(late.ride().jam).toMatchObject({ url });

  joel.send({ type: 'jam', url: null });
  await joel.until(() => joel.last('error'));
  expect(joel.last('error').error).toBe('not-allowed');
  captain.send({ type: 'jam', url: null });
  await late.until(() => late.last('jam')?.jam === null);

  binu.send({ type: 'jam', url });
  await captain.until(() => captain.last('jam').jam);
  binu.send({ type: 'leave' });
  await captain.until(() => captain.ride()?.riders.length === 3);
  expect(captain.ride().jam).toBeNull();
});

test('only links to Spotify can be shared as a Jam', async () => {
  const { phones: [captain, rider] } = await liveRide('Binu');
  const wrong = ['https://evil.example/open.spotify.com/', 'https://open.spotify.com.evil.example/a', 'http://spotify.link/a', 'https://spotify.link/a b', 'intent://spotify.link/a', '', 5];
  for (const url of wrong.slice(0, 5)) rider.send({ type: 'jam', url });
  await rider.until(() => rider.of('error').length === 5);
  expect(rider.of('error').every(({ error }) => error === 'bad-request')).toBe(true);
  await settle();
  expect(captain.of('jam')).toEqual([]);
});

test('the Spotify page hands the answer to the app, and nothing else', async () => {
  const phone = { headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 15)' } };
  const good = await request('/spotify?code=AQ-b_1&state=xyz&extra=1', phone);
  expect(good.status).toBe(200);
  expect(good.headers.get('Cache-Control')).toBe('no-store');
  const text = await good.text();
  expect(text).toContain('href="intent://spotify?code=AQ-b_1&#38;state=xyz#Intent;scheme=bikeridegroup;package=com.bikeridegroup.app;end"');
  expect(text).not.toContain('extra');
  expect(await (await request('/spotify?error=access_denied&state=xyz')).text()).toContain('href="bikeridegroup://spotify?state=xyz&#38;error=access_denied"');
  const bad = await request('/spotify?code=%22%3E%3Cscript%3E&state=xyz#');
  expect(bad.status).toBe(400);
  expect(await bad.text()).not.toContain('<script>');
  expect((await request('/spotify')).status).toBe(400);
});

test('the chat is kept for riders who join later or were away, until the ride ends', async () => {
  const { code, members, phones: [captain, binu] } = await liveRide('Binu');
  binu.send({ type: 'message', text: 'Tea at the next stop?' });
  await captain.until(() => captain.last('event')?.event.kind === 'message');
  await binu.until(() => binu.last('chat'));
  const [said] = binu.last('chat').messages;
  expect(said).toMatchObject({ id: captain.last('event').event.id, riderId: binu.id, riderName: 'Binu', text: 'Tea at the next stop?' });
  expect(captain.of('chat')).toEqual([]);
  binu.socket.close(1000);
  await captain.until(() => captain.rider(binu.id)?.online === false);
  captain.send({ type: 'message', text: 'Yes' });
  await captain.until(() => captain.last('chat'));
  await evictDurableObject(rideObject(code));

  for (const phone of [await connect(members[1]), await connect(await join(code, 'Meera'))]) {
    await phone.until(() => phone.last('chat'));
    expect(phone.last('chat').messages.map(({ riderName, text }) => `${riderName}: ${text}`)).toEqual(['Binu: Tea at the next stop?', 'Asha: Yes']);
  }
  expect((await stored(code)).text).toContain('Tea at the next stop');
  (await connect(members[0])).send({ type: 'end' });
  await vi.waitFor(async () => expect((await stored(code)).text).not.toContain('Tea at the next stop'));
});

test('only the newest messages of a chat are kept', async () => {
  const { code, members, phones: [captain] } = await liveRide();
  await runInDurableObject(rideObject(code), (ride) => {
    ride.chat = Array.from({ length: limits.chat }, (_, id) => ({ id: `${id}`, at: id, riderId: 'x', riderName: 'X', text: `${id}` }));
  });
  captain.send({ type: 'message', text: 'newest' });
  await captain.until(() => captain.last('chat'));
  const again = await connect(members[0]);
  await again.until(() => again.last('chat'));
  const { messages } = again.last('chat');
  expect([messages.length, messages[0].text, messages.at(-1).text]).toEqual([limits.chat, '1', 'newest']);
});
