// Adds simulated riders to a real ride, to try the app with one phone.
// They ride near the captain, or along the route when the captain is not on it.
import { positionAt, measureRoute } from '../src/group/groupRide.ts';
import { closeCodes, limits, parseInvite } from '../src/live/protocol.ts';
import { matchToRoute } from '../src/live/track.ts';

const people = [
  { name: 'Asha', color: '#7B1FA2', gap: 350 },
  { name: 'Joel', color: '#00796B', gap: -450 },
  { name: 'Meera', color: '#E65100', gap: 120 },
  { name: 'Kabir', color: '#C2185B', gap: -1100 },
  { name: 'Tara', color: '#5D4037', gap: 700 },
];
const stops = ['fuel', 'food', 'restroom', 'break'];
const stopSeconds = 60;
const tickSeconds = 2;
const cruisingSpeed = 13;
const topSpeed = 22;

const [address, invite, count = '3'] = process.argv.slice(2);
const code = parseInvite(invite ?? '');
const riderCount = Number(count);
if (!/^https?:\/\//.test(address ?? '') || !code || !(Number.isInteger(riderCount) && riderCount > 0 && riderCount < limits.riders)) {
  console.error(`Use: SIGN_IN_CODE=<your code> node simulate.mjs <server url> <CODE> [riders, 1 to ${limits.riders - 1}]`);
  process.exit(1);
}
const server = address.replace(/\/+$/, '');
const riders = [];
/** The captain's or a partner's sign-in code. */
const signInCode = process.env.SIGN_IN_CODE ?? '';
let headers;
let leaving = false;

class Rider {
  constructor(index) {
    const person = people[index % people.length];
    const round = Math.floor(index / people.length);
    this.name = `${person.name}${round ? ` ${round + 1}` : ''} (demo)`;
    this.color = person.color;
    this.gap = person.gap - round * 200;
    this.distance = null;
    this.stoppedUntil = 0;
    // Spreads out the first stops.
    this.nextStop = Date.now() + (40 + index * 70) * 1000;
  }

  async join() {
    const response = await fetch(`${server}/rides/${code}/riders`, {
      method: 'POST', headers, body: JSON.stringify({ rider: { name: this.name, color: this.color, phone: null } }),
    });
    const answer = await response.json();
    if (!response.ok) throw new Error(`${this.name} could not join: ${answer.error}`);
    Object.assign(this, answer);
    await this.connect();
  }

  connect() {
    return new Promise((resolve) => {
      this.socket = new WebSocket(`${server.replace(/^http/, 'ws')}/rides/${code}/live`, ['ride', this.token]);
      this.socket.onmessage = ({ data }) => {
        this.receive(JSON.parse(data));
        resolve();
      };
      this.socket.onclose = (event) => {
        resolve();
        const over = Object.keys(closeCodes).find((reason) => closeCodes[reason] === event.code);
        if (over) console.log(`${this.name} is out of the ride (${over}).`);
        if (over || leaving) this.done = true;
        else setTimeout(() => this.connect(), 3000);
        if (riders.every(({ done }) => done)) process.exit();
      };
    });
  }

  receive(message) {
    if (message.type === 'ride') {
      if (this.ride?.phase !== 'live' && message.ride.phase === 'live') console.log(`${this.name} is riding.`);
      if (!this.ride || JSON.stringify(this.ride.plan.route) !== JSON.stringify(message.ride.plan.route)) {
        this.route = measureRoute(message.ride.plan.route);
        this.distance = null;
      }
      this.ride = message.ride;
      if (!this.leader()) leaveAll();
    } else if (message.type === 'position') {
      this.ride.riders.find(({ id }) => id === message.riderId).position = message.position;
    } else if (message.type === 'rider') {
      Object.assign(this.ride.riders.find(({ id }) => id === message.rider.id), message.rider);
    }
  }

  /** The captain, or whoever joined first when a simulated rider had to take over. */
  leader() {
    return this.ride.riders.find(({ name }) => !name.endsWith('(demo)'));
  }

  send(message) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  move() {
    const { ride, route } = this;
    if (ride?.phase !== 'live' || this.done) return;
    const now = Date.now();
    if (!ride.riders.find(({ id }) => id === this.riderId)?.sharing) this.send({ type: 'sharing', on: true });

    const captain = this.leader()?.position;
    const match = captain && matchToRoute(route, captain, this.captainAt ?? null);
    const following = match && match.away < 1000;
    if (following) this.captainAt = match.distance;
    const target = following ? match.distance + this.gap : 1200 + this.gap;
    // Nobody wants to wait for them to catch up when the captain is first found far along the route.
    if (this.distance === null || (following && Math.abs(target - this.distance) > 2000)) {
      this.distance = Math.min(route.meters, Math.max(0, target));
    }

    if (this.stoppedUntil && now >= this.stoppedUntil) {
      this.stoppedUntil = 0;
      this.nextStop = now + (180 + Math.random() * 240) * 1000;
      this.send({ type: 'status', status: null });
      this.send({ type: 'message', text: 'Riding again' });
    } else if (!this.stoppedUntil && now >= this.nextStop) {
      this.stoppedUntil = now + stopSeconds * 1000;
      this.send({ type: 'status', status: stops[Math.floor(Math.random() * stops.length)] });
    }

    let speed = 0;
    if (!this.stoppedUntil) {
      speed = cruisingSpeed;
      // Catches up or waits, so that everyone stays around the captain.
      if (following) speed = Math.min(topSpeed, Math.max(0, (target - this.distance) / 10 + (captain.speed ?? 0)));
    }
    const before = this.distance;
    this.distance = Math.min(route.meters, before + speed * tickSeconds);
    const { heading, ...place } = positionAt(route, this.distance);
    const moving = this.distance - before > 1;
    this.send({
      type: 'position', ageMs: 0,
      position: { ...place, heading: moving ? heading : null, speed: moving ? speed : 0, accuracy: 5 },
    });
  }
}

function leaveAll() {
  if (leaving) return;
  leaving = true;
  console.log('Leaving the ride.');
  riders.forEach((rider) => rider.send({ type: 'leave' }));
  setTimeout(() => process.exit(), 3000);
}

process.on('SIGINT', leaveAll);
process.on('SIGTERM', leaveAll);

try {
  const login = await fetch(`${server}/login`, { method: 'POST', body: JSON.stringify({ code: signInCode }) });
  const answer = await login.json();
  if (!login.ok) throw new Error(`Could not sign in with SIGN_IN_CODE: ${answer.error}`);
  headers = { Authorization: `Bearer ${answer.token}` };
  for (let index = 0; index < riderCount; index += 1) {
    const rider = new Rider(index);
    riders.push(rider);
    await rider.join();
    console.log(`${rider.name} joined ${code}.`);
  }
  console.log('Press Ctrl+C to make them leave.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
  leaveAll();
}
setInterval(() => riders.forEach((rider) => rider.move()), tickSeconds * 1000);
