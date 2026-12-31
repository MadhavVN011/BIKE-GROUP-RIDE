import { DurableObject } from 'cloudflare:workers';
import { distanceBetween } from '../../src/ride.ts';
import {
  closeCodes, limits, ping, pong,
  type ChatMessage, type ClientMessage, type ErrorCode, type LiveRider, type Membership, type NewRider, type RideEvent, type RidePhase,
  type Jam, type Regroup, type RidePlan, type RidePreview, type RideSnapshot, type RiderPosition, type ServerMessage,
} from '../../src/live/protocol.ts';
import type { Club } from './club.ts';
import { hashToken, newToken } from './tokens.ts';
import { maximumInput, parseMessage, parseNewRide, parseNewRider } from './validate.ts';

export type Env = {
  RIDES: DurableObjectNamespace<Ride>;
  CLUB: DurableObjectNamespace<Club>;
  CREATES: RateLimit;
  LOOKUPS: RateLimit;
  LOGINS: RateLimit;
  /** A secret. What the captain signs in with. */
  CAPTAIN_CODE?: string;
};

const hourMs = 60 * 60 * 1000;
const liveFor = 24 * hourMs;
const keepEndedFor = 24 * hourMs;
const keepUnstartedFor = 30 * 24 * hourMs;
const savePositionsEvery = 60_000;
/** Not in closeCodes: this phone may connect again. */
const replaced = 4010;

/** Moving less than this is standing still: GPS wanders, and riders push their motorcycles around at a stop. */
const stillMeters = 60;

type Anchor = { latitude: number; longitude: number };

type StoredRider = Omit<LiveRider, 'captain' | 'online'> & {
  tokenHash: ArrayBuffer;
  /** Who signed in on this phone. */
  member: string;
  /** Where they have been since position.stillSince. */
  anchor: Anchor | null;
};

type StoredRide = {
  code: string;
  phase: RidePhase;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  regroup: Regroup | null;
  jam?: Jam | null;
  /** In the order they joined. The first one is the captain. */
  riders: StoredRider[];
};

/** Kept with a connection while this object sleeps, because saving every position would use up the free plan. */
type Attachment = { riderId: string; position: RiderPosition | null; anchor: Anchor | null };

type Unstamped<T> = T extends unknown ? Omit<T, 'now'> : never;
type Unsigned<T> = T extends unknown ? Omit<T, 'id' | 'at' | 'riderId' | 'riderName'> : never;

// How many messages a rider can send at once, and seconds until each one is available again.
const allowances = {
  position: { burst: 10, seconds: 0.8 },
  voice: { burst: 3, seconds: 10 },
  text: { burst: 6, seconds: 3 },
  other: { burst: 12, seconds: 2 },
};

/** One ride. Everything about it lives here and nowhere else. */
export class Ride extends DurableObject<Env> {
  private ride: StoredRide | null;
  private plan: RidePlan | null;
  private chat: ChatMessage[];
  private savedAt = 0;
  private readyAt = new Map<string, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(ping, pong));
    this.ride = ctx.storage.kv.get<StoredRide>('ride') ?? null;
    this.plan = ctx.storage.kv.get<RidePlan>('plan') ?? null;
    this.chat = ctx.storage.kv.get<ChatMessage[]>('chat') ?? [];
    for (const socket of ctx.getWebSockets()) {
      const { riderId, position, anchor } = socket.deserializeAttachment() as Attachment;
      const rider = this.ride?.riders.find(({ id }) => id === riderId);
      if (rider?.sharing && position && position.at > (rider.position?.at ?? 0)) Object.assign(rider, { position, anchor });
    }
  }

  async create(code: string, body: string, member: string): Promise<Membership | ErrorCode | 'taken'> {
    const now = Date.now();
    const request = parseNewRide(body, now);
    if (!request) return 'bad-request';
    const { rider, token } = await newRider(request.rider, member, now);
    if (this.ride) return 'taken';
    this.ride = { code, phase: 'lobby', createdAt: now, startedAt: null, endedAt: null, regroup: null, riders: [rider] };
    this.savePlan(request.plan);
    this.save();
    await this.setAlarm();
    return { code, riderId: rider.id, token };
  }

  async join(body: string, member: string): Promise<Membership | ErrorCode> {
    const request = parseNewRider(body);
    if (!request) return 'bad-request';
    const { rider, token } = await newRider(request, member, Date.now());
    const ride = this.ride;
    if (!ride) return 'not-found';
    if (ride.phase === 'ended') return 'ended';
    if (ride.riders.length >= limits.riders) return 'full';
    ride.riders.push(rider);
    this.save();
    this.sendRide();
    this.announce(rider, { kind: 'joined' });
    return { code: ride.code, riderId: rider.id, token };
  }

  /** Takes people out who may not use the app any more. */
  async cutOff(members: string[]) {
    for (const rider of this.ride?.riders.filter(({ member }) => members.includes(member)) ?? []) {
      if (this.ride) await this.dropRider(this.ride, rider, 'cutOff');
    }
  }

  preview(): RidePreview | null {
    const { ride, plan } = this;
    if (!ride || !plan) return null;
    return {
      code: ride.code,
      phase: ride.phase,
      name: plan.name,
      captain: ride.riders[0].name,
      start: plan.route.start,
      destination: plan.route.name,
      meters: plan.route.meters,
      meetAt: plan.meetAt,
      meetPlace: plan.meetPlace,
      riders: ride.riders.length,
    };
  }

  /** Opens a rider's connection, or answers 403 without accepting it. */
  async fetch(request: Request) {
    const token = request.headers.get('Sec-WebSocket-Protocol')?.split(',')[1]?.trim() ?? '';
    const hash = await hashToken(token);
    const ride = this.ride;
    const rider = ride?.riders.find(({ tokenHash }) => crypto.subtle.timingSafeEqual(tokenHash, hash));
    if (!ride || !rider) return new Response(null, { status: 403 });

    const wasOnline = this.isOnline(rider.id);
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [rider.id]);
    this.remember(server, rider);
    for (const older of this.ctx.getWebSockets(rider.id)) {
      if (older !== server) older.close(replaced, 'replaced');
    }
    if (ride.phase !== 'ended' && !wasOnline) this.sendRider(rider, rider.id);
    this.sendRide([server]);
    if (this.chat.length) this.send([server], { type: 'chat', messages: this.chat });
    if (ride.phase === 'ended') server.close(closeCodes.ended, 'ended');
    return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'ride' } });
  }

  async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer) {
    const { riderId } = socket.deserializeAttachment() as Attachment;
    const rider = this.ride?.riders.find(({ id }) => id === riderId);
    if (!rider || socket.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    const message = typeof data === 'string' && data.length <= maximumInput ? parseMessage(data, now) : null;
    let error: ErrorCode | null;
    if (!this.allow(rider, message, now)) {
      // The next position replaces this one, so there is nothing to tell.
      error = message?.type === 'position' ? null : 'too-many-requests';
    } else {
      try {
        error = message ? await this.handle(socket, rider, message, now) : 'bad-request';
      } catch (cause) {
        console.error('Could not handle a message:', cause);
        error = 'server-error';
      }
    }
    if (error) this.send([socket], { type: 'error', error });
  }

  webSocketClose(socket: WebSocket) {
    // Finishes the closing handshake.
    socket.close();
    this.disconnected(socket);
  }

  webSocketError(socket: WebSocket) {
    this.disconnected(socket);
  }

  async alarm() {
    if (!this.ride) return;
    if (Date.now() < this.expiresAt(this.ride)) return this.setAlarm();
    if (this.ride.phase === 'live') return this.end(this.ride);
    this.close(this.ctx.getWebSockets(), 'ended');
    await this.forget();
  }

  private async handle(socket: WebSocket, rider: StoredRider, message: ClientMessage, now: number): Promise<ErrorCode | null> {
    const ride = this.ride!;
    switch (message.type) {
      case 'position': {
        const at = now - message.ageMs;
        if (ride.phase !== 'live' || !rider.sharing || at < (rider.position?.at ?? 0)) return null;
        const first = !rider.position;
        const stayed = rider.position && rider.anchor && distanceBetween(rider.anchor, message.position) < stillMeters;
        if (!stayed) rider.anchor = { latitude: message.position.latitude, longitude: message.position.longitude };
        rider.position = { ...message.position, at, stillSince: stayed ? rider.position!.stillSince : at };
        this.remember(socket, rider);
        if (first || now - this.savedAt >= savePositionsEvery) this.save();
        this.send(this.others(rider), { type: 'position', riderId: rider.id, position: rider.position });
        return null;
      }
      case 'sharing':
        if (rider.sharing === message.on) return null;
        rider.sharing = message.on;
        rider.position = null;
        rider.anchor = null;
        this.remember(socket, rider);
        // The place to regroup came from the captain's location, which is not shared any more.
        if (!message.on && rider === ride.riders[0] && ride.regroup?.place) this.setRegroup(ride, { ...ride.regroup, place: null });
        this.save();
        // Not the whole ride: the plan is large, and riders pay for the data.
        this.sendRider(rider);
        return null;
      case 'status':
        rider.status = message.status && { kind: message.status, since: now };
        this.save();
        this.sendRider(rider);
        if (message.status) this.announce(rider, { kind: 'status', status: message.status });
        return null;
      case 'message': {
        const { id, at } = this.announce(rider, { kind: 'message', text: message.text });
        const said = { id, at, riderId: rider.id, riderName: rider.name, text: message.text };
        this.saveChat([...this.chat, said].slice(-limits.chat));
        this.send([socket], { type: 'chat', messages: [said] });
        return null;
      }
      case 'voice':
        this.send(this.others(rider), { ...message, id: crypto.randomUUID(), riderId: rider.id, riderName: rider.name });
        return null;
      case 'jam':
        if (ride.phase === 'ended') return 'bad-request';
        if (message.url === null) {
          if (!ride.jam) return null;
          if (ride.jam.riderId !== rider.id && rider !== ride.riders[0]) return 'not-allowed';
        }
        ride.jam = message.url === null ? null : { url: message.url, riderId: rider.id, since: now };
        this.save();
        this.send(this.ctx.getWebSockets(), { type: 'jam', jam: ride.jam });
        return null;
      case 'leave':
        await this.dropRider(ride, rider, 'left');
        return null;
    }

    if (rider !== ride.riders[0]) return 'not-allowed';
    switch (message.type) {
      case 'start':
        if (ride.phase !== 'lobby') return null;
        ride.phase = 'live';
        ride.startedAt = now;
        this.save();
        await this.setAlarm();
        this.sendRide();
        return null;
      case 'end':
        await this.end(ride);
        return null;
      case 'plan':
        this.savePlan(message.plan);
        if (ride.regroup?.stopId && !message.plan.stops.some(({ id }) => id === ride.regroup?.stopId)) {
          ride.regroup = null;
          this.save();
        }
        // Without a meeting time an old ride would be overdue at once, so count from this change instead.
        await this.setAlarm(ride.phase === 'lobby' ? now + keepUnstartedFor : 0);
        this.sendRide();
        this.send([socket], { type: 'planned' });
        return null;
      case 'regroup':
        if (ride.phase !== 'live') return 'bad-request';
        if (message.stopId !== null && !this.plan?.stops.some(({ id }) => id === message.stopId)) return 'bad-request';
        this.setRegroup(ride, {
          stopId: message.stopId,
          place: message.stopId === null && rider.position
            ? { latitude: rider.position.latitude, longitude: rider.position.longitude } : null,
          since: now,
        });
        this.save();
        return null;
      case 'regrouped':
        if (!ride.regroup) return null;
        this.setRegroup(ride, null);
        this.save();
        return null;
      case 'remove': {
        const other = ride.riders.find(({ id }) => id === message.riderId);
        if (!other) return 'not-found';
        if (other === rider) return 'bad-request';
        await this.dropRider(ride, other, 'removed');
        return null;
      }
    }
  }

  private setRegroup(ride: StoredRide, regroup: Regroup | null) {
    ride.regroup = regroup;
    this.send(this.ctx.getWebSockets(), { type: 'regroup', regroup });
  }

  private async dropRider(ride: StoredRide, rider: StoredRider, reason: 'left' | 'removed' | 'cutOff') {
    const sockets = this.ctx.getWebSockets(rider.id);
    // Whoever is captain next was not the one who asked, and may not know where that was.
    if (rider === ride.riders[0]) ride.regroup = null;
    if (rider.id === ride.jam?.riderId) ride.jam = null;
    ride.riders = ride.riders.filter((other) => other !== rider);
    this.close(sockets, reason);
    if (!ride.riders.length) return this.forget();
    this.save();
    this.sendRide();
    this.announce(rider, { kind: 'left' });
  }

  private async end(ride: StoredRide) {
    ride.phase = 'ended';
    ride.endedAt = Date.now();
    ride.regroup = null;
    ride.jam = null;
    for (const rider of ride.riders) Object.assign(rider, { sharing: false, status: null, position: null, anchor: null });
    this.save();
    this.saveChat([]);
    await this.setAlarm();
    this.sendRide();
    this.close(this.ctx.getWebSockets(), 'ended');
  }

  private forget() {
    this.ride = null;
    this.plan = null;
    this.chat = [];
    // Also cancels the alarm.
    return this.ctx.storage.deleteAll();
  }

  private disconnected(socket: WebSocket) {
    const { riderId } = socket.deserializeAttachment() as Attachment;
    const rider = this.ride?.riders.find(({ id }) => id === riderId);
    if (!rider || this.ride?.phase === 'ended' || this.isOnline(riderId)) return;
    // The attachment goes away with the connection.
    if (rider.position) this.save();
    this.sendRider(rider);
  }

  private allow({ id }: StoredRider, message: ClientMessage | null, now: number) {
    const kind = message?.type === 'position' || message?.type === 'voice' ? message.type
      : message?.type === 'message' || message?.type === 'regroup' || message?.type === 'jam' ? 'text' : 'other';
    const { burst, seconds } = allowances[kind];
    const key = `${id} ${kind}`;
    const next = Math.max(this.readyAt.get(key) ?? 0, now - burst * seconds * 1000) + seconds * 1000;
    if (next > now) return false;
    this.readyAt.set(key, next);
    return true;
  }

  private save() {
    this.savedAt = Date.now();
    this.ctx.storage.kv.put('ride', this.ride);
  }

  private savePlan(plan: RidePlan) {
    this.plan = plan;
    this.ctx.storage.kv.put('plan', plan);
  }

  private saveChat(chat: ChatMessage[]) {
    this.chat = chat;
    this.ctx.storage.kv.put('chat', chat);
  }

  private remember(socket: WebSocket, { id, position, anchor }: StoredRider) {
    socket.serializeAttachment({ riderId: id, position, anchor } satisfies Attachment);
  }

  private expiresAt({ phase, createdAt, startedAt, endedAt }: StoredRide) {
    if (phase === 'live') return startedAt! + liveFor;
    if (phase === 'ended') return endedAt! + keepEndedFor;
    return Math.max(createdAt, this.plan?.meetAt ?? 0) + keepUnstartedFor;
  }

  private setAlarm(earliest = 0) {
    return this.ctx.storage.setAlarm(Math.max(earliest, this.expiresAt(this.ride!)));
  }

  private isOnline(riderId: string) {
    return this.ctx.getWebSockets(riderId).some(({ readyState }) => readyState === WebSocket.OPEN);
  }

  private others({ id }: StoredRider) {
    return this.ctx.getWebSockets().filter((socket) => this.ctx.getTags(socket)[0] !== id);
  }

  private describe({ tokenHash, member, anchor, ...rider }: StoredRider): LiveRider {
    return { ...rider, captain: rider.id === this.ride?.riders[0].id, online: this.isOnline(rider.id) };
  }

  private sendRide(sockets = this.ctx.getWebSockets()) {
    const ride: RideSnapshot = { ...this.ride!, plan: this.plan!, riders: this.ride!.riders.map((rider) => this.describe(rider)) };
    for (const socket of sockets) this.send([socket], { type: 'ride', ride, you: this.ctx.getTags(socket)[0] });
  }

  private sendRider(rider: StoredRider, except?: string) {
    const sockets = this.ctx.getWebSockets().filter((socket) => this.ctx.getTags(socket)[0] !== except);
    this.send(sockets, { type: 'rider', rider: this.describe(rider) });
  }

  /** Tells everyone except the rider it is about. */
  private announce(rider: StoredRider, event: Unsigned<RideEvent>) {
    const stamp = { id: crypto.randomUUID(), at: Date.now() };
    this.send(this.others(rider), { type: 'event', event: { ...stamp, riderId: rider.id, riderName: rider.name, ...event } });
    return stamp;
  }

  private send(sockets: WebSocket[], message: Unstamped<ServerMessage>) {
    const text = JSON.stringify({ now: Date.now(), ...message });
    for (const socket of sockets) {
      if (socket.readyState === WebSocket.OPEN) socket.send(text);
    }
  }

  private close(sockets: WebSocket[], reason: keyof typeof closeCodes) {
    for (const socket of sockets) socket.close(closeCodes[reason], reason);
  }
}

async function newRider(rider: NewRider, member: string, now: number) {
  const token = newToken();
  const stored: StoredRider = {
    ...rider, id: crypto.randomUUID(), joinedAt: now, sharing: false, status: null, position: null, anchor: null,
    member, tokenHash: await hashToken(token),
  };
  return { rider: stored, token };
}
