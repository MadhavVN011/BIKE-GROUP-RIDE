import assert from 'node:assert/strict';
import { setImmediate as immediate } from 'node:timers/promises';
import { mock, test } from 'node:test';
import { closeCodes, errorStatus } from '../src/live/protocol.ts';
import { createRideSession, RideError } from '../src/live/session.ts';

// Timers never fire in these tests unless a test moves them, just like behind a locked screen.
mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });

const plan = {
  name: 'Sunday ride', meetAt: null, meetPlace: 'Pune', stops: [],
  route: { id: 'r', name: 'Lonavala', region: '', start: 'Pune', meters: 1000, coordinates: [[18, 73], [18.01, 73]], roads: [] },
};
const asha = { name: 'Asha', color: '#1A6FE3', phone: null };

/** One ride on a small imitation of the server, one phone, and the network between them. */
function world() {
  const phone = { now: 1_800_000_000_000, gps: 1_800_000_000_000, storage: new Map(), secrets: new Map() };
  const network = { up: true, silent: false };
  const ride = {
    code: 'ABC234', phase: 'lobby', plan, createdAt: 0, startedAt: null, endedAt: null,
    riders: [{ ...asha, id: 'me', captain: true, joinedAt: 0, online: true, sharing: false, status: null, position: null }],
  };
  const server = { ride, clock: 5000, received: [], opened: 0, sockets: new Set(), refuse: null, answer: null };
  const me = ride.riders[0];
  const say = (socket, message) => socket.deliver(JSON.stringify({ now: phone.now + server.clock, ...message }));
  const everyone = (message) => server.sockets.forEach((socket) => say(socket, message));
  const sendRide = () => everyone({ type: 'ride', ride: server.ride, you: 'me' });

  class FakeSocket {
    constructor(url, protocols) {
      this.url = url;
      this.protocols = protocols;
      this.dead = !network.up;
      server.opened += 1;
      queueMicrotask(() => {
        if (this.dead) return this.onclose?.({ code: 1006 });
        if (network.silent) return;
        server.sockets.add(this);
        this.onopen();
        if (server.refuse) return this.drop(server.refuse);
        say(this, { type: 'ride', ride: server.ride, you: 'me' });
      });
    }

    deliver(data) {
      if (!this.dead && !network.silent) this.onmessage({ data });
    }

    /** A dead connection accepts messages without complaint, like a real one that has lost its network. */
    send(data) {
      if (this.dead || network.silent) return;
      if (data === 'ping') return this.deliver('pong');
      const message = JSON.parse(data);
      server.received.push(message);
      if (message.type === 'sharing') me.sharing = message.on;
      if (message.type === 'status') {
        me.status = message.status && { kind: message.status, since: phone.now + server.clock };
        everyone({ type: 'rider', rider: me });
      }
      if (message.type === 'leave') this.drop(closeCodes.left);
      if (message.type === 'end' && server.captainChanged) return say(this, { type: 'error', error: 'not-allowed' });
      if (message.type === 'end') {
        ride.phase = 'ended';
        [...server.sockets].forEach((socket) => socket.drop(closeCodes.ended));
      }
      if (message.type === 'plan') {
        if (server.refusePlan) return say(this, { type: 'error', error: 'bad-request' });
        // Other riders come and go before the server gets to it.
        sendRide();
        ride.plan = message.plan;
        sendRide();
        if (!server.forgetsToAnswer) say(this, { type: 'planned' });
      }
      if (message.type === 'start') {
        ride.phase = 'live';
        sendRide();
      }
    }

    drop(code) {
      this.dead = true;
      server.sockets.delete(this);
      this.onclose?.({ code });
    }

    close() {
      this.dead = true;
      server.sockets.delete(this);
    }
  }

  const store = (map) => ({
    get: async (key) => map.get(key) ?? null,
    set: async (key, value) => void map.set(key, value),
    remove: async (key) => void map.delete(key),
  });

  async function fetch(url, options = {}) {
    if (!network.up) throw new TypeError('Network request failed');
    if (server.answer) return Response.json({ error: server.answer }, { status: errorStatus[server.answer] });
    if (options.method === 'POST') {
      server.posted = { url, body: JSON.parse(options.body) };
      return Response.json({ code: ride.code, riderId: 'me', token: 'secret-token' }, { status: 201 });
    }
    return Response.json({ code: ride.code, phase: ride.phase });
  }

  /** Starts the app; again for a new process on the same phone. */
  const open = () => createRideSession({
    serverUrl: 'https://ride.example/', storage: store(phone.storage), secrets: store(phone.secrets), fetch,
    WebSocket: FakeSocket, now: () => phone.now,
  });

  const later = async (seconds) => {
    phone.now += seconds * 1000;
    await immediate();
  };
  let metersNorth = 0;
  /** A location delivery, after riding on for some meters. */
  const deliver = async (session, { seconds = 1.5, speed = 15, ...rest } = {}) => {
    phone.now += seconds * 1000;
    phone.gps += seconds * 1000;
    metersNorth += speed * seconds;
    session.locate({
      latitude: 18 + metersNorth / 111_195, longitude: 73, timestamp: phone.gps, accuracy: 5, speed, heading: 0, ...rest,
    });
    await immediate();
  };
  const sent = (type) => server.received.filter((message) => message.type === type);
  const vanish = async () => {
    network.up = false;
    [...server.sockets].forEach((socket) => socket.drop(1006));
    await immediate();
  };
  return { phone, network, server, me, open, later, deliver, sent, vanish, sendRide, everyone };
}

/** Someone captaining a live ride. */
async function liveRide() {
  const it = world();
  const session = it.open();
  await session.create(plan, asha);
  session.start();
  assert.equal(session.getState().phase, 'live');
  return { ...it, session };
}

test('creating a ride connects as its captain and keeps the token out of ordinary storage', async () => {
  const { open, server, phone } = world();
  const session = open();
  await session.create(plan, asha);
  const state = session.getState();
  assert.equal(state.phase, 'lobby');
  assert.equal(state.connection, 'online');
  assert.equal(state.ride.plan.name, 'Sunday ride');
  assert.equal(state.serverOffset, 5000);
  const [socket] = server.sockets;
  assert.equal(socket.url, 'wss://ride.example/rides/ABC234/live');
  assert.deepEqual(socket.protocols, ['ride', 'secret-token']);
  assert.deepEqual(server.posted, { url: 'https://ride.example/rides', body: { rider: asha, plan } });
  await immediate();
  assert.ok(![...phone.storage.values()].some((value) => value.includes('secret-token')));
  assert.ok(!JSON.stringify(state).includes('secret-token'));
  await assert.rejects(session.join('XYZ234', asha), { code: 'in-a-ride' });
});

test('problems are explained in words a rider understands', async () => {
  const { open, server, network } = world();
  const session = open();
  server.answer = 'not-found';
  await assert.rejects(session.join('XYZ234', asha), (error) => (
    error instanceof RideError && error.code === 'not-found' && /No ride has this code/.test(error.message)
  ));
  network.up = false;
  await assert.rejects(session.preview('XYZ234'), { code: 'offline', message: /No connection/ });
  assert.throws(() => session.start(), { code: 'offline' });
  assert.equal(session.getState().phase, 'none');
});

test('a position leaves the phone only while the ride is live and sharing is on', async () => {
  const { open, deliver, sent, server } = world();
  const session = open();
  await session.create(plan, asha);
  await deliver(session, { seconds: 10 });
  session.setSharing(true);
  await deliver(session, { seconds: 10 });
  assert.equal(sent('position').length, 0, 'sharing in the lobby sends nothing');
  session.setSharing(false);
  session.start();
  await deliver(session, { seconds: 10 });
  assert.equal(sent('position').length, 0, 'a live ride alone sends nothing');
  session.setSharing(true);
  assert.equal(sent('position').length, 1);
  session.setSharing(false);
  for (let count = 0; count < 20; count += 1) await deliver(session);
  assert.equal(sent('position').length, 1);
  assert.equal(server.ride.riders[0].sharing, false);
});

test('positions go out about every 4 seconds while moving and every 20 while standing', async () => {
  const { session, deliver, sent } = await liveRide();
  session.setSharing(true);
  for (let count = 0; count < 40; count += 1) await deliver(session);
  const moving = sent('position').length;
  assert.ok(moving >= 12 && moving <= 15, `${moving} in a minute of riding`);
  for (let count = 0; count < 40; count += 1) await deliver(session, { speed: 0 });
  const standing = sent('position').length - moving;
  assert.ok(standing >= 2 && standing <= 4, `${standing} in a minute of standing`);
  assert.equal(sent('position').at(-1).position.heading, null);
});

test('without signal positions are dropped, and only the newest goes out afterwards', async () => {
  const { session, network, deliver, sent, vanish } = await liveRide();
  session.setSharing(true);
  await deliver(session);
  const before = sent('position').length;
  await vanish();
  for (let count = 0; count < 200; count += 1) await deliver(session);
  assert.equal(session.getState().connection, 'offline');
  assert.equal(sent('position').length, before);
  network.up = true;
  // Nothing but location deliveries happens here: every timer is frozen.
  for (let count = 0; count < 30 && session.getState().connection !== 'online'; count += 1) await deliver(session);
  assert.equal(session.getState().connection, 'online');
  const after = sent('position').slice(before);
  assert.equal(after.length, 1);
  assert.equal(after[0].ageMs, 0);
});

test('reconnecting waits longer each time, but opening the app tries at once', async () => {
  const { session, network, server, later, deliver, vanish } = await liveRide();
  await vanish();
  const before = server.opened;
  for (let count = 0; count < 200; count += 1) await deliver(session);
  const tries = server.opened - before;
  assert.ok(tries >= 10 && tries <= 18, `${tries} tries in 5 minutes`);
  network.up = true;
  session.wake();
  await later(0);
  assert.equal(session.getState().connection, 'online');
});

test('timers also reconnect while the app is open', async () => {
  const { session, network, later, vanish } = await liveRide();
  await vanish();
  network.up = true;
  await later(2);
  mock.timers.tick(2000);
  await immediate();
  assert.equal(session.getState().connection, 'online');
  session.leave();
});

test('a connection that died silently is noticed and replaced', async () => {
  const { session, network, server, deliver } = await liveRide();
  session.setSharing(true);
  network.silent = true;
  const before = server.opened;
  for (let count = 0; count < 24; count += 1) await deliver(session);
  assert.notEqual(session.getState().connection, 'online');
  assert.ok(server.opened > before);
  network.silent = false;
  for (let count = 0; count < 24; count += 1) await deliver(session);
  assert.equal(session.getState().connection, 'online');
});

test('a call for help made without signal is kept, sent once, and confirmed', async () => {
  const { session, network, deliver, sent, vanish } = await liveRide();
  await vanish();
  session.setStatus('help');
  assert.equal(session.getState().unsentStatus.kind, 'help');
  for (let count = 0; count < 10; count += 1) await deliver(session, { speed: 0 });
  assert.equal(sent('status').length, 0);
  network.up = true;
  for (let count = 0; count < 24; count += 1) await deliver(session, { speed: 0 });
  assert.deepEqual(sent('status'), [{ type: 'status', status: 'help' }]);
  assert.equal(session.getState().unsentStatus, null);
  assert.equal(session.getState().ride.riders[0].status.kind, 'help');
});

test('a call for help into a dead connection still arrives', async () => {
  const { session, network, deliver, sent } = await liveRide();
  network.silent = true;
  session.setStatus('help');
  for (let count = 0; count < 8; count += 1) await deliver(session, { speed: 0 });
  network.silent = false;
  for (let count = 0; count < 24; count += 1) await deliver(session, { speed: 0 });
  assert.deepEqual(sent('status'), [{ type: 'status', status: 'help' }]);
  assert.equal(session.getState().unsentStatus, null);
});

test('after the process is killed the ride comes back with its choices, even without signal', async () => {
  const { session, network, phone, open, deliver, sent, vanish } = await liveRide();
  session.setSharing(true);
  await vanish();
  session.setStatus('fuel');
  await immediate();

  const revived = open();
  await revived.restore();
  await revived.settled();
  const state = revived.getState();
  assert.equal(state.phase, 'live');
  assert.equal(state.ride.plan.route.name, 'Lonavala');
  assert.equal(state.sharing, true);
  assert.equal(state.unsentStatus.kind, 'fuel');
  assert.notEqual(state.connection, 'online');

  network.up = true;
  await deliver(revived, { seconds: 5 });
  assert.equal(revived.getState().connection, 'online');
  assert.equal(sent('status').at(-1).status, 'fuel');
  assert.equal(sent('position').length, 1);
  assert.ok(phone.secrets.size === 1);
});

test('sharing turned off without signal sends nothing more and tells the server later, even after a kill', async () => {
  const { session, network, server, open, deliver, sent, vanish } = await liveRide();
  session.setSharing(true);
  await deliver(session);
  const before = sent('position').length;
  await vanish();
  session.setSharing(false);
  await immediate();
  assert.equal(server.ride.riders[0].sharing, true);
  network.up = true;
  const revived = open();
  await revived.restore();
  await revived.settled();
  for (let count = 0; count < 20; count += 1) await deliver(revived);
  assert.equal(server.ride.riders[0].sharing, false);
  assert.equal(sent('position').length, before);
});

for (const [reason, notice] of [
  ['removed', /captain removed you/], ['ended', /has ended/], ['notAllowed', /no longer in this ride/],
]) {
  test(`the server closing with "${reason}" ends the ride on this phone for good`, async () => {
    const { session, server, phone, open, deliver } = await liveRide();
    const over = [];
    session.onEvent((event) => over.push(event));
    [...server.sockets][0].drop(closeCodes[reason]);
    const { phase, notice: shown } = session.getState();
    assert.equal(phase, 'none');
    assert.match(shown, notice);
    assert.deepEqual(over.map(({ type, wasLive }) => [type, wasLive]), [['over', true]]);
    await immediate();
    assert.equal(phone.storage.size + phone.secrets.size, 0);
    const opened = server.opened;
    session.wake();
    for (let count = 0; count < 30; count += 1) await deliver(session);
    assert.equal(server.opened, opened);
    const revived = open();
    await revived.restore();
    assert.equal(revived.getState().phase, 'none');
  });
}

test('a ride that is gone when the app comes back ends cleanly', async () => {
  for (const gone of ['not-found', 'ended']) {
    const { server, network, open, vanish, session, later, deliver } = await liveRide();
    await vanish();
    const revived = open();
    await revived.restore();
    await later(1);
    assert.equal(revived.getState().phase, 'live', 'no signal is not the end of the ride');
    // The server is reachable, but turns the connection down without a close code.
    server.answer = gone;
    server.refuse = 1006;
    network.up = true;
    for (let count = 0; count < 10; count += 1) await deliver(revived);
    assert.equal(revived.getState().phase, 'none');
    session.leave();
  }
});

test('leaving works without signal and never connects again', async () => {
  const { session, server, phone, deliver, vanish } = await liveRide();
  await vanish();
  session.leave();
  assert.deepEqual(session.getState(), { phase: 'none', notice: null });
  await immediate();
  const { opened } = server;
  for (let count = 0; count < 30; count += 1) await deliver(session);
  assert.equal(server.opened, opened);
  assert.equal(phone.storage.size, 0);
});

test('a captain without signal can end the ride at once, and the server hears it after the app was closed', async () => {
  const { session, server, network, phone, sent, vanish, open } = await liveRide();
  const over = [];
  session.onEvent((event) => over.push(event));
  await vanish();
  session.end();
  assert.equal(session.getState().phase, 'none');
  assert.deepEqual(over, [{ type: 'over', code: 'ABC234', wasLive: true, notice: null }]);
  await immediate();
  assert.equal(server.ride.phase, 'live', 'the server cannot know yet');

  network.up = true;
  await open().restore();
  await immediate();
  assert.equal(sent('end').length, 1);
  assert.equal(server.ride.phase, 'ended');
  assert.equal(phone.secrets.size, 0, 'nothing is left to send');
});

test('leaving without signal reaches the server once there is signal again', async () => {
  const { session, network, later, sent, vanish, phone } = await liveRide();
  await vanish();
  session.leave();
  await immediate();
  network.up = true;
  await later(20);
  session.wake();
  await immediate();
  assert.equal(sent('leave').length, 1);
  assert.equal(phone.secrets.size, 0);
});

test('a captain who ends the ride after someone else took over only leaves it', async () => {
  const { session, server, sent } = await liveRide();
  server.captainChanged = true;
  session.end();
  await immediate();
  await immediate();
  assert.deepEqual([sent('end').length, sent('leave').length], [1, 1]);
  assert.equal(server.ride.phase, 'live');
});

test('a message lost in a connection that had already died is reported', async () => {
  const { session, network, deliver } = await liveRide();
  const events = [];
  session.onEvent((event) => events.push(event));
  network.silent = true;
  session.sendMessage('Wait for me');
  for (let count = 0; count < 12; count += 1) await deliver(session);
  assert.deepEqual(events.map(({ type }) => type), ['refused']);
});

test('other riders move, and messages and refusals reach the app', async () => {
  const { session, server, everyone, phone, sendRide } = await liveRide();
  const joel = { name: 'Joel', color: '#C2185B', phone: null, id: 'joel', captain: false, joinedAt: 0, online: true, sharing: true, status: null, position: null };
  server.ride.riders.push(joel);
  sendRide();
  const position = { latitude: 18, longitude: 73, heading: 90, speed: 15, accuracy: 5, at: phone.now };
  everyone({ type: 'position', riderId: 'joel', position });
  assert.deepEqual(session.getState().ride.riders[1].position, position);
  const events = [];
  const stop = session.onEvent((event) => events.push(event));
  everyone({ type: 'event', event: { id: 'e', at: 0, riderId: 'joel', riderName: 'Joel', kind: 'message', text: 'Hi' } });
  everyone({ type: 'voice', id: 'v', riderId: 'joel', riderName: 'Joel', mime: 'audio/mp4', seconds: 2, data: 'AAAA' });
  everyone({ type: 'error', error: 'not-allowed' });
  stop();
  everyone({ type: 'error', error: 'not-allowed' });
  assert.deepEqual(events.map(({ type }) => type), ['event', 'voice', 'refused']);
  assert.deepEqual(events[1].clip, { mime: 'audio/mp4', seconds: 2, data: 'AAAA' });
  assert.match(events[2].message, /not allowed/);
});

test('a changed plan counts as saved only once the server has it', async () => {
  const { session, server, network, vanish, later, everyone } = await liveRide();
  const events = [];
  session.onEvent((event) => events.push(event));
  await session.updatePlan({ ...plan, name: 'Longer ride' });
  assert.equal(session.getState().ride.plan.name, 'Longer ride');

  let saved = false;
  server.forgetsToAnswer = true;
  const unanswered = session.updatePlan({ ...plan, name: 'Longer ride' }).then(() => { saved = true; });
  await later(1);
  assert.equal(saved, false, 'other news about the ride is not an answer');
  everyone({ type: 'planned' });
  await unanswered;
  server.forgetsToAnswer = false;

  server.refusePlan = true;
  await assert.rejects(session.updatePlan({ ...plan, name: '' }), { code: 'bad-request' });
  server.refusePlan = false;

  // The connection has died, but nobody knows yet.
  network.silent = true;
  const waiting = assert.rejects(session.updatePlan(plan), { code: 'offline' });
  for (let count = 0; count < 30; count += 1) {
    await later(2);
    session.locate({ latitude: 18, longitude: 73, timestamp: 0, accuracy: 5, speed: 0, heading: 0 });
  }
  await waiting;
  await vanish();
  await assert.rejects(session.updatePlan(plan), { code: 'offline' });
  assert.deepEqual(events, [], 'the screen that asked shows the problem, so it is not announced as well');
  assert.equal(session.getState().ride.plan.name, 'Longer ride');
});

test('a plan still waiting for an answer is refused when the ride ends', async () => {
  const { session, network } = await liveRide();
  network.silent = true;
  const waiting = assert.rejects(session.updatePlan(plan), { code: 'ended' });
  session.end();
  await waiting;
});

test('a request to regroup becomes part of the ride until it is withdrawn', async () => {
  const { session, everyone, sent, open, network, later } = await liveRide();
  /** What a new process knows without signal. */
  const restarted = async () => {
    await later(0);
    network.up = false;
    const next = open();
    await next.restore();
    network.up = true;
    return next.getState().ride.regroup;
  };
  const regroup = { stopId: null, place: { latitude: 18, longitude: 73 }, since: 7 };
  everyone({ type: 'regroup', regroup });
  assert.deepEqual(session.getState().ride.regroup, regroup);
  assert.deepEqual(await restarted(), regroup);
  session.regrouped();
  assert.equal(sent('regrouped').length, 1);
  everyone({ type: 'regroup', regroup: null });
  assert.equal(session.getState().ride.regroup, null);
  assert.equal(await restarted(), null);
});

test('a phone clock set back by an hour does not stop anything', async () => {
  const { session, network, phone, deliver, sent, vanish } = await liveRide();
  session.setSharing(true);
  await deliver(session);
  phone.now -= 3_600_000;
  const before = sent('position').length;
  for (let count = 0; count < 5; count += 1) await deliver(session);
  assert.ok(sent('position').length > before);
  await vanish();
  phone.now -= 3_600_000;
  network.up = true;
  await deliver(session);
  assert.equal(session.getState().connection, 'online');
});

test('the chat fills up from what the server kept and what is said now, once each', async () => {
  const { session, phone, everyone } = await liveRide();
  const message = (id, at, riderId = 'binu') => ({ id, at, riderId, riderName: riderId, text: id });
  everyone({ type: 'chat', messages: [message('one', 1), message('two', 2)] });
  everyone({ type: 'event', event: { ...message('three', 3), kind: 'message' } });
  everyone({ type: 'chat', messages: [message('one', 1), message('two', 2), message('three', 3), message('late', 2.5)] });
  assert.deepEqual(session.getState().chat.map(({ id }) => id), ['one', 'two', 'late', 'three']);
  await immediate();
  assert.equal(JSON.parse(phone.storage.get('live-ride')).chat.length, 4);
});
