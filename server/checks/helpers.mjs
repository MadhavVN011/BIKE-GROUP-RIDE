import { env, exports } from 'cloudflare:workers';
import { expect } from 'vitest';

export const day = 24 * 60 * 60 * 1000;

export function newPlan(changes = {}) {
  return {
    name: 'Sunday ride',
    meetAt: Date.now() + day,
    meetPlace: 'Fuel station',
    route: {
      id: 'r', name: 'Lonavala', region: 'Maharashtra', start: 'Pune', meters: 11_120,
      coordinates: [[18.5, 73.8], [18.55, 73.8], [18.6, 73.8]],
      roads: [{ at: 0, name: 'Old Mumbai Highway' }],
      turns: [{ at: 0, kind: 'straight', text: 'Head north' }, { at: 11_120, kind: 'arrive', text: 'Arrive' }],
    },
    stops: [{ id: 's1', label: 'Tea', kind: 'food', distance: 5000 }],
    ...changes,
  };
}

export const newRider = (name, changes = {}) => ({ name, color: '#1A6FE3', phone: null, ...changes });

export const here = { latitude: 18.5204, longitude: 73.8567, heading: 90, speed: 12, accuracy: 5 };

// Every caller gets its own address, so tests do not use up each other's rate limits.
let addresses = 0;
export const newAddress = () => `10.0.${addresses >> 8}.${addresses++ & 255}`;

export function request(path, { address = newAddress(), headers, ...init } = {}) {
  return exports.default.fetch(`https://rides.test${path}`, { ...init, headers: { 'CF-Connecting-IP': address, ...headers } });
}

export const post = (path, body, options) =>
  request(path, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), ...options });

/** Headers of someone who has signed in. */
export async function signIn(code = 'TEST-CAPT-CODE') {
  const response = await post('/login', { code });
  expect(response.status).toBe(201);
  return { Authorization: `Bearer ${(await response.json()).token}` };
}

/** Adds a partner and signs them in. */
export async function addPartner(name) {
  const added = await (await post('/partners', { name }, { headers: await signIn() })).json();
  return { ...added, headers: await signIn(added.code) };
}

export async function create(plan = newPlan(), rider = newRider('Asha', { phone: '+91 98765 43210' }), headers) {
  const response = await post('/rides', { rider, plan }, { headers: headers ?? await signIn() });
  expect(response.status).toBe(201);
  return response.json();
}

export async function join(code, name, headers) {
  const response = await post(`/rides/${code}/riders`, { rider: newRider(name) }, { headers: headers ?? await signIn() });
  expect(response.status).toBe(201);
  return response.json();
}

export const rideObject = (code) => env.RIDES.getByName(code);

export async function until(check, what = 'a condition') {
  for (let tries = 0; tries < 200; tries += 1) {
    const result = check();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Waited too long for ${what}`);
}

/** Long enough for anything already sent to arrive. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

export async function connect({ code, token, riderId }) {
  const response = await request(`/rides/${code}/live`, {
    headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': `ride, ${token}` },
  });
  expect(response.status).toBe(101);
  expect(response.headers.get('Sec-WebSocket-Protocol')).toBe('ride');
  const socket = response.webSocket;
  const phone = {
    id: riderId,
    messages: [],
    closed: null,
    socket,
    send: (message) => socket.send(typeof message === 'string' ? message : JSON.stringify(message)),
    of: (type) => phone.messages.filter((message) => message.type === type),
    last: (type) => phone.of(type).at(-1),
    ride: () => phone.last('ride')?.ride,
    /** The newest description of a rider, from whichever message came last. */
    rider(id) {
      const found = phone.messages.findLast(({ type, rider }) => type === 'ride' || (type === 'rider' && rider.id === id));
      return found?.rider ?? found?.ride.riders.find((rider) => rider.id === id);
    },
    until: (check, what) => until(() => check(phone), what),
    clear: () => phone.messages.splice(0),
  };
  socket.addEventListener('message', ({ data }) => {
    phone.messages.push(data === 'pong' ? { type: 'pong' } : JSON.parse(data));
  });
  socket.addEventListener('close', ({ code: closeCode }) => {
    phone.closed = closeCode;
  });
  socket.accept();
  return phone;
}

/** A started ride with a connected captain and other connected riders, all sharing. */
export async function liveRide(...names) {
  const members = [await create()];
  for (const name of names) members.push(await join(members[0].code, name));
  const phones = [];
  for (const member of members) phones.push(await connect(member));
  phones[0].send({ type: 'start' });
  await phones[0].until((phone) => phone.ride()?.phase === 'live', 'the start');
  for (const phone of phones) phone.send({ type: 'sharing', on: true });
  for (const phone of phones) await phone.until(() => members.every(({ riderId }) => phone.rider(riderId)?.sharing), 'sharing');
  phones.forEach((phone) => phone.clear());
  return { code: members[0].code, members, phones };
}
