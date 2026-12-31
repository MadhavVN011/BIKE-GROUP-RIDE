import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createSpotify, nextLook } from '../src/music/spotify.ts';

const song = { name: 'Kun Faya Kun', duration_ms: 200_000, artists: [{ name: 'A.R. Rahman' }, { name: 'Javed Ali' }], external_urls: { spotify: 'https://open.spotify.com/track/1' } };

function phone({ clientId = 'client' } = {}) {
  const world = { now: 1_800_000_000_000, up: true, opened: [], calls: [], secrets: new Map(), playing: { item: song, is_playing: true, progress_ms: 50_000 }, reply: null, tokenReply: null, tokens: 0 };
  const open = () => createSpotify({
    clientId, redirectUri: 'https://ride.example/spotify', now: () => world.now,
    secrets: {
      get: async (key) => world.secrets.get(key) ?? null,
      set: async (key, value) => void world.secrets.set(key, value),
      remove: async (key) => void world.secrets.delete(key),
    },
    random: (length) => 'r'.repeat(length),
    sha256: async (text) => createHash('sha256').update(text).digest('base64'),
    openUrl: async (url) => void world.opened.push(new URL(url)),
    fetch: async (url, { method, headers, body }) => {
      if (!world.up) throw new TypeError('Network request failed');
      const { host, pathname } = new URL(url);
      if (host === 'accounts.spotify.com') {
        world.calls.push({ token: Object.fromEntries(new URLSearchParams(body)) });
        if (world.tokenReply) return world.tokenReply();
        world.tokens += 1;
        return Response.json({ access_token: `access-${world.tokens}`, expires_in: 3600, refresh_token: `refresh-${world.tokens}` });
      }
      const call = { method, path: pathname.replace('/v1/me/player', ''), key: headers.Authorization };
      world.calls.push(call);
      const reply = world.reply?.(call);
      if (reply) return reply;
      if (method === 'GET') return world.playing ? Response.json(world.playing) : new Response(null, { status: 204 });
      return new Response(null, { status: 204 });
    },
  });
  return { world, open };
}

async function connected() {
  const { world, open } = phone();
  const spotify = open();
  await spotify.load();
  await spotify.connect();
  await spotify.finish(`bikeridegroup://spotify?code=abc-1&state=${world.opened[0].searchParams.get('state')}`);
  world.calls.length = 0;
  return { world, open, spotify };
}

test('without a Spotify app nothing happens', async () => {
  const { world, open } = phone({ clientId: null });
  const spotify = open();
  await spotify.load();
  await spotify.connect();
  await spotify.finish('bikeridegroup://spotify?code=a&state=b');
  assert.deepEqual([spotify.getState().phase, world.opened, world.calls], ['off', [], []]);
});

test('connecting asks Spotify, swaps the code for a login and shows the song', async () => {
  const { world, open } = phone();
  const spotify = open();
  await spotify.load();
  assert.equal(spotify.getState().phase, 'disconnected');
  await spotify.connect();
  const asked = Object.fromEntries(world.opened[0].searchParams);
  assert.deepEqual(asked, {
    client_id: 'client', response_type: 'code', redirect_uri: 'https://ride.example/spotify',
    scope: 'user-read-playback-state user-modify-playback-state', state: 'r'.repeat(24), code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update('r'.repeat(64)).digest('base64url'),
  });
  await spotify.finish(`bikeridegroup://spotify?code=abc-1&state=${asked.state}`);
  assert.deepEqual(world.calls[0].token, {
    client_id: 'client', grant_type: 'authorization_code', code: 'abc-1', redirect_uri: 'https://ride.example/spotify', code_verifier: 'r'.repeat(64),
  });
  assert.deepEqual(spotify.getState(), {
    phase: 'connected', problem: null,
    track: { title: 'Kun Faya Kun', artist: 'A.R. Rahman, Javed Ali', url: 'https://open.spotify.com/track/1', playing: true, left: 150_000 },
  });
});

test('the sign-in can finish after Android closed the app, but only once', async () => {
  const { world, open } = phone();
  await open().connect();
  const link = `bikeridegroup://spotify?code=abc&state=${world.opened[0].searchParams.get('state')}`;
  const later = open();
  await later.finish(link);
  assert.equal(later.getState().phase, 'connected');
  const calls = world.calls.length;
  await later.finish(link);
  assert.equal(world.calls.length, calls);
});

test('links from others, old sign-ins and invites are left alone', async () => {
  const { world, open } = phone();
  const spotify = open();
  await spotify.load();
  await spotify.finish('bikeridegroup://spotify?code=abc&state=guess');
  await spotify.connect();
  await spotify.finish('bikeridegroup://spotify?code=abc&state=guess');
  await spotify.finish('bikeridegroup://join/ABC234');
  world.now += 16 * 60_000;
  await spotify.finish(`bikeridegroup://spotify?code=abc&state=${'r'.repeat(24)}`);
  assert.deepEqual([spotify.getState().phase, world.calls], ['disconnected', []]);
});

test('saying no to Spotify is not an error that sticks', async () => {
  const { world, open } = phone();
  const spotify = open();
  await spotify.load();
  await spotify.connect();
  await spotify.finish(`bikeridegroup://spotify?error=access_denied&state=${'r'.repeat(24)}`);
  assert.deepEqual([spotify.getState().phase, spotify.getState().problem], ['disconnected', 'Spotify was not connected.']);
  await spotify.connect();
  assert.equal(spotify.getState().problem, null);
  assert.equal(world.calls.length, 0);
});

test('stays connected after a restart and keeps the newest login', async () => {
  const { world, open } = await connected();
  const later = open();
  await later.load();
  assert.equal(later.getState().phase, 'connected');
  await later.refresh();
  assert.equal(world.calls[0].token.refresh_token, 'refresh-1');
  assert.equal(world.secrets.get('spotify-refresh'), 'refresh-2');
});

test('renews an old login once, also when two things need it', async () => {
  const { world, spotify } = await connected();
  world.now += 3_600_000;
  await Promise.all([spotify.refresh(), spotify.next()]);
  assert.equal(world.calls.filter(({ token }) => token).length, 1);
});

test('a refused login is renewed and tried again', async () => {
  const { world, spotify } = await connected();
  world.reply = ({ key }) => key === 'Bearer access-1' && new Response(null, { status: 401 });
  await spotify.next();
  assert.deepEqual(world.calls.map(({ path, key }) => key && `${path} ${key}`), ['/next Bearer access-1', undefined, '/next Bearer access-2']);
  assert.equal(spotify.getState().problem, null);
});

test('a login that Spotify ended disconnects, but no signal does not', async () => {
  const { world, spotify } = await connected();
  world.now += 3_600_000;
  world.up = false;
  await spotify.refresh();
  assert.deepEqual([spotify.getState().phase, spotify.getState().problem], ['connected', 'No connection to Spotify.']);
  world.up = true;
  world.tokenReply = () => new Response('oops', { status: 503 });
  await spotify.refresh();
  assert.equal(spotify.getState().phase, 'connected');
  world.tokenReply = () => Response.json({ error: 'invalid_grant' }, { status: 400 });
  await spotify.refresh();
  assert.deepEqual([spotify.getState().phase, world.secrets.has('spotify-refresh')], ['disconnected', false]);
});

test('the buttons act at once, and go back when it did not work', async () => {
  const { world, spotify } = await connected();
  const pausing = spotify.toggle();
  assert.equal(spotify.getState().track.playing, false);
  await pausing;
  await spotify.toggle();
  await spotify.next();
  await spotify.previous();
  assert.deepEqual(world.calls.map(({ method, path }) => `${method} ${path}`), ['PUT /pause', 'PUT /play', 'POST /next', 'POST /previous']);
  world.up = false;
  await spotify.toggle();
  assert.deepEqual([spotify.getState().track.playing, spotify.getState().problem], [true, 'No connection to Spotify.']);
});

test('an answer from before a button does not undo it', async () => {
  const { world, spotify } = await connected();
  let answer;
  world.reply = ({ method }) => method === 'GET' && new Promise((resolve) => { answer = () => resolve(Response.json(world.playing)); });
  const looking = spotify.refresh();
  await new Promise(setImmediate);
  await spotify.toggle();
  answer();
  await looking;
  assert.equal(spotify.getState().track.playing, false);
});

test('explains what is wrong', async () => {
  const { world, spotify } = await connected();
  const cases = [
    [() => Response.json({ error: { status: 403, reason: 'PREMIUM_REQUIRED' } }, { status: 403 }), /Premium is needed/],
    [() => new Response('Check settings on https://developer.spotify.com/dashboard, the user may not be registered.', { status: 403 }), /add your Spotify email/],
    [() => Response.json({ error: { status: 403, reason: 'UNKNOWN' } }, { status: 403 }), /did not allow/],
    [() => Response.json({ error: { status: 404, reason: 'NO_ACTIVE_DEVICE' } }, { status: 404 }), /play something first/],
    [() => new Response(null, { status: 502 }), /did not answer/],
  ];
  for (const [reply, expected] of cases) {
    world.reply = reply;
    await spotify.next();
    assert.match(spotify.getState().problem, expected);
  }
  world.reply = null;
  await spotify.refresh();
  assert.equal(spotify.getState().problem, null);
});

test('leaves Spotify alone for as long as it asks', async () => {
  const { world, spotify } = await connected();
  world.reply = () => new Response(null, { status: 429, headers: { 'Retry-After': '90' } });
  await spotify.refresh();
  world.reply = null;
  world.calls.length = 0;
  world.now += 89_000;
  await spotify.refresh();
  await spotify.next();
  assert.deepEqual([world.calls, spotify.getState().problem], [[], 'Spotify is busy. Try again in a minute.']);
  world.now += 2000;
  await spotify.refresh();
  assert.equal(spotify.getState().problem, null);
});

test('nothing playing, podcasts and disconnecting', async () => {
  const { world, spotify } = await connected();
  world.playing = { item: { name: 'Episode 4', duration_ms: 1000, show: { name: 'Road Stories' } }, is_playing: false, progress_ms: null };
  await spotify.refresh();
  assert.deepEqual(spotify.getState().track, { title: 'Episode 4', artist: 'Road Stories', url: null, playing: false, left: 1000 });
  world.playing = null;
  await spotify.refresh();
  assert.equal(spotify.getState().track, null);
  await spotify.disconnect();
  assert.deepEqual([spotify.getState().phase, world.secrets.size], ['disconnected', 0]);
});

test('looks again when the song should be over, and seldom otherwise', () => {
  const at = (track) => nextLook({ phase: 'connected', problem: null, track });
  assert.deepEqual([at({ playing: true, left: 5000 }), at({ playing: true, left: 0 }), at({ playing: true, left: 200_000 }), at({ playing: false, left: 5 }), at(null)], [6000, 2000, 20_000, 30_000, 30_000]);
});
