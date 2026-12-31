import { distanceBetween } from '../ride.ts';
import {
  closeCodes, limits, ping, pong,
  type ChatMessage, type ClientMessage, type ErrorCode, type LiveRider, type Membership, type NewRider, type RideEvent,
  type RidePlan, type RidePreview, type RideSnapshot, type ServerMessage, type StatusKind,
} from './protocol.ts';

export type RiderFix = {
  latitude: number;
  longitude: number;
  /** Unix milliseconds. */
  timestamp: number;
  accuracy: number | null;
  speed: number | null;
  heading: number | null;
};

export type VoiceClip = { mime: string; seconds: number; data: string };

export type ActiveSession = {
  phase: 'lobby' | 'live';
  code: string;
  riderId: string;
  /** Null for a moment after joining, until the server has sent it. */
  ride: RideSnapshot | null;
  /** Add to the phone's clock to get server time. */
  serverOffset: number;
  connection: 'online' | 'connecting' | 'offline';
  /** What this rider chose, whether or not the server knows yet. */
  sharing: boolean;
  /** A status the server has not confirmed yet. Kind null means riding again; since is server time. */
  unsentStatus: { kind: StatusKind | null; since: number } | null;
  /** Oldest first. */
  chat: ChatMessage[];
};

/** The notice says why the last ride closed, when this rider did not choose to leave it. */
export type SessionState = { phase: 'none'; notice: string | null } | ActiveSession;

export type SessionEvent =
  | { type: 'event'; event: RideEvent }
  | { type: 'voice'; riderId: string; riderName: string; clip: VoiceClip }
  /** The server turned down something this rider did. */
  | { type: 'refused'; message: string }
  | { type: 'over'; code: string; wasLive: boolean; notice: string | null };

export const errorText = {
  'signed-out': 'You are signed out. Open the app again to sign in.',
  'cut-off': 'The captain has closed your access.',
  'wrong-code': 'That code does not work. Check it, or ask the captain for a new one.',
  'bad-request': 'That did not work. Check what you entered and try again.',
  'not-allowed': 'You are not allowed to do that in this ride.',
  'not-found': 'No ride has this code. Check it and try again.',
  full: `This ride is full. It can have ${limits.riders} riders.`,
  ended: 'This ride has ended.',
  'too-many-requests': 'Too many tries. Wait a minute and try again.',
  'server-error': 'Something went wrong. Try again in a minute.',
  offline: 'No connection. Try again when you have signal.',
  'no-server': 'Group rides are not set up in this copy of the app.',
  'in-a-ride': 'Leave your current ride first.',
} satisfies Record<ErrorCode, string> & Record<string, string>;

export class RideError extends Error {
  readonly code: keyof typeof errorText;
  constructor(code: keyof typeof errorText) {
    super(errorText[code]);
    this.code = code;
  }
}

const closeNotices: Record<number, string | null> = {
  [closeCodes.left]: null,
  [closeCodes.removed]: 'The captain removed you from the ride.',
  [closeCodes.ended]: 'The ride has ended.',
  [closeCodes.notAllowed]: 'You are no longer in this ride.',
  [closeCodes.cutOff]: 'The captain has closed your access. Thanks for riding.',
};

const tickMs = 2000;
const quietMs = 20_000;
const pongMs = 10_000;
/** The answer waits behind the whole plan, which can take long to send on a weak signal. */
const planMs = 45_000;
const connectMs = 15_000;
const requestMs = 15_000;
const longestRetryMs = 30_000;
const movingMs = 4000;
const standingMs = 20_000;
/** An older reading no longer says where the rider is. */
const staleFixMs = 60_000;

type Store = {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
};

type Socket = {
  onopen: (() => void) | null;
  onmessage: ((message: { data: string }) => void) | null;
  onclose: ((event: { code?: number }) => void) | null;
  onerror: (() => void) | null;
  send: (data: string) => void;
  close: () => void;
};

export type SessionDeps = {
  /** Null when the app was built without one. */
  serverUrl: string | null;
  storage: Store;
  /** For the token, which lets anyone act as this rider. */
  secrets: Store;
  fetch: typeof fetch;
  /** Shows the server who is asking. */
  headers?: () => Record<string, string>;
  WebSocket: new (url: string, protocols: string[]) => Socket;
  now: () => number;
};

const rideKey = 'live-ride';
const tokenKey = 'live-ride-token';
const goodbyeKey = 'live-ride-goodbyes';

/** A ride this phone has left or ended, which the server has not confirmed yet. */
type Goodbye = { code: string; token: string; type: 'leave' | 'end' };

/**
 * This phone's part in one group ride. Lives outside React, and does not count on timers:
 * Android freezes them behind a locked screen, so every location delivery also moves it along.
 */
export function createRideSession({ serverUrl, storage, secrets, fetch, headers, WebSocket, now }: SessionDeps) {
  const server = serverUrl?.replace(/\/+$/, '');
  let state: SessionState = { phase: 'none', notice: null };
  let token = '';
  let socket: Socket | null = null;
  let openedAt = 0;
  let heardAt = 0;
  let pingedAt: number | null = null;
  let failures = 0;
  let failedAt = 0;
  let statusSentAt = 0;
  /** Something was sent that cannot be repeated later, and the server has been silent since. */
  let unanswered = false;
  let newestFix: RiderFix | null = null;
  let sent: { at: number; fix: RiderFix } | null = null;
  let ticker: ReturnType<typeof setInterval> | undefined;
  let restoring: Promise<void> | undefined;
  let entering = false;
  /** A changed plan that the server has not answered yet. */
  let planAnswer: { resolve: () => void; reject: (error: RideError) => void } | null = null;
  let goodbyes: Goodbye[] = [];
  let goodbyeAt = 0;
  let goodbyeTicker: ReturnType<typeof setInterval> | undefined;
  let saving: Promise<unknown> = Promise.resolve();
  const watchers = new Set<() => void>();
  const listeners = new Set<(event: SessionEvent) => void>();

  // Survives the phone's clock being set back, which would otherwise look like no time passing for hours.
  const elapsed = (since: number) => Math.abs(now() - since);

  function setState(next: SessionState) {
    state = next;
    for (const watcher of [...watchers]) watcher();
  }

  function update(change: Partial<ActiveSession>) {
    if (state.phase !== 'none') setState({ ...state, ...change });
  }

  function emit(event: SessionEvent) {
    for (const listener of [...listeners]) listener(event);
  }

  /** One queue, so clearing a finished ride cannot overtake or be overtaken by a save. */
  function save(work: () => Promise<unknown>) {
    saving = saving.then(work).catch(() => {});
  }

  function saveRide() {
    if (state.phase === 'none') return;
    const { connection, ...lasting } = state;
    save(() => storage.set(rideKey, JSON.stringify(lasting)));
  }

  async function request<T>(path: string, body?: object): Promise<T> {
    if (!server) throw new RideError('no-server');
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), requestMs);
    try {
      const response = await fetch(server + path, {
        signal: abort.signal,
        headers: { ...headers?.(), ...body && { 'Content-Type': 'application/json' } },
        ...body && { method: 'POST', body: JSON.stringify(body) },
      });
      const answer = await response.json().catch(() => null);
      if (response.ok && answer) return answer;
      throw new RideError(answer && Object.hasOwn(errorText, answer.error) ? answer.error : 'server-error');
    } catch (error) {
      throw error instanceof RideError ? error : new RideError('offline');
    } finally {
      clearTimeout(timeout);
    }
  }

  function begin(next: ActiveSession, nextToken: string) {
    token = nextToken;
    failures = 0;
    newestFix = null;
    sent = null;
    setState(next);
    ticker = setInterval(tick, tickMs);
    connect();
  }

  async function enter(path: string, body: object) {
    await restore();
    if (state.phase !== 'none' || entering) throw new RideError('in-a-ride');
    entering = true;
    const membership = await request<Membership>(path, body).finally(() => {
      entering = false;
    });
    save(() => secrets.set(tokenKey, membership.token));
    begin({
      phase: 'lobby',
      code: membership.code,
      riderId: membership.riderId,
      ride: null,
      serverOffset: 0,
      connection: 'connecting',
      sharing: false,
      unsentStatus: null,
      chat: [],
    }, membership.token);
    saveRide();
    await settled();
  }

  /** Continues the ride this phone was in before the app was closed or killed. Safe to call often. */
  function restore() {
    restoring ??= (async () => {
      const [saved, savedToken, savedGoodbyes] = await Promise.all([
        storage.get(rideKey), secrets.get(tokenKey), secrets.get(goodbyeKey),
      ]);
      if (server && savedGoodbyes) {
        goodbyes = [...JSON.parse(savedGoodbyes), ...goodbyes];
        sayGoodbyes();
      }
      if (server && saved && savedToken && state.phase === 'none') {
        begin({ chat: [], ...JSON.parse(saved), connection: 'connecting' }, savedToken);
      }
    })().catch(() => {
      restoring = undefined;
    });
    return restoring;
  }

  function connect() {
    if (state.phase === 'none') return;
    const opened = new WebSocket(`${server!.replace(/^http/, 'ws')}/rides/${state.code}/live`, ['ride', token]);
    socket = opened;
    openedAt = now();
    pingedAt = null;
    // React Native cannot close a socket that is still connecting, so do it once it opens.
    opened.onopen = () => {
      if (socket !== opened) opened.close();
    };
    opened.onmessage = ({ data }) => {
      if (socket === opened) receive(data);
    };
    opened.onerror = () => {};
    opened.onclose = ({ code }) => {
      if (socket !== opened) return;
      if (code !== undefined && code in closeNotices) finish(closeNotices[code]);
      else lose();
    };
    // Say "connecting" the first time only, so a long stretch without signal does not flicker.
    update({ connection: failures < 2 ? 'connecting' : 'offline' });
  }

  function lose() {
    if (state.phase === 'none') return;
    const wasOnline = state.connection === 'online';
    const lost = socket;
    socket = null;
    lost?.close();
    failures += 1;
    failedAt = now();
    update({ connection: failures < 2 ? 'connecting' : 'offline' });
    if (planAnswer) answerPlan('offline');
    else if (unanswered) emit({ type: 'refused', message: errorText.offline });
    unanswered = false;
    if (!wasOnline) void checkStillThere(state.code);
  }

  function answerPlan(problem?: ErrorCode | 'offline') {
    const answer = planAnswer;
    planAnswer = null;
    if (problem) answer?.reject(new RideError(problem));
    else answer?.resolve();
  }

  /** A refused connection looks the same as no signal, so ask whether the ride is gone. */
  async function checkStillThere(code: string) {
    const gone = await request<RidePreview>(`/rides/${code}`).then(
      ({ phase }) => phase === 'ended',
      ({ code: reason }: RideError) => reason === 'not-found' || reason === 'ended',
    );
    if (gone && state.phase !== 'none' && state.code === code && state.connection !== 'online') {
      finish(closeNotices[closeCodes.ended]);
    }
  }

  function finish(notice: string | null) {
    if (state.phase === 'none') return;
    const { code } = state;
    const wasLive = state.phase === 'live';
    const open = socket;
    socket = null;
    open?.close();
    clearInterval(ticker);
    token = '';
    newestFix = null;
    save(() => storage.remove(rideKey));
    save(() => secrets.remove(tokenKey));
    answerPlan('ended');
    setState({ phase: 'none', notice });
    emit({ type: 'over', code, wasLive, notice });
  }

  /** Works without signal: this phone stops at once, and the server is told as soon as possible. */
  function part(type: Goodbye['type']) {
    if (state.phase === 'none') return;
    goodbyes.push({ code: state.code, token, type });
    saveGoodbyes();
    finish(null);
    sayGoodbyes();
  }

  function saveGoodbyes() {
    const left = JSON.stringify(goodbyes);
    save(() => goodbyes.length ? secrets.set(goodbyeKey, left) : secrets.remove(goodbyeKey));
  }

  function sayGoodbyes() {
    goodbyeAt = now();
    clearInterval(goodbyeTicker);
    if (goodbyes.length === 0) return;
    goodbyeTicker = setInterval(sayGoodbyes, longestRetryMs);
    for (const goodbye of goodbyes) {
      const farewell = new WebSocket(`${server!.replace(/^http/, 'ws')}/rides/${goodbye.code}/live`, ['ride', goodbye.token]);
      const say = (type: Goodbye['type']) => farewell.send(JSON.stringify({ type } satisfies ClientMessage));
      farewell.onopen = () => say(goodbye.type);
      farewell.onmessage = ({ data }) => {
        // Someone else became captain meanwhile, so only this rider goes.
        if (data !== pong && (JSON.parse(data) as ServerMessage).type === 'error') say('leave');
      };
      farewell.onerror = () => {};
      farewell.onclose = ({ code }) => {
        // Any of these codes means this rider is out. Anything else is a bad connection: try again.
        if (code === undefined || !(code in closeNotices) || !goodbyes.includes(goodbye)) return;
        goodbyes = goodbyes.filter((other) => other !== goodbye);
        saveGoodbyes();
        if (goodbyes.length === 0) clearInterval(goodbyeTicker);
      };
    }
  }

  /** Safe to call at any time: it only acts when the clock says something is due. */
  function tick() {
    if (state.phase === 'none') return;
    if (!socket) {
      if (elapsed(failedAt) >= Math.min(1000 * 2 ** (failures - 1), longestRetryMs)) connect();
    } else if (state.connection !== 'online') {
      if (elapsed(openedAt) > connectMs) lose();
    } else if (pingedAt !== null) {
      // The phone can keep a dead connection open for many minutes after losing signal.
      if (elapsed(pingedAt) > (planAnswer ? planMs : pongMs)) lose();
    } else if (elapsed(heardAt) > quietMs) {
      checkConnection();
    } else if (state.unsentStatus && elapsed(statusSentAt) > pongMs) {
      sendStatus();
    }
  }

  function checkConnection() {
    if (!socket || pingedAt !== null) return;
    pingedAt = now();
    socket.send(ping);
  }

  function send(message: ClientMessage) {
    socket?.send(JSON.stringify(message));
  }

  function act(message: ClientMessage) {
    if (state.phase === 'none' || state.connection !== 'online') throw new RideError('offline');
    send(message);
    unanswered = true;
    checkConnection();
  }

  function receive(data: string) {
    if (state.phase === 'none') return;
    heardAt = now();
    pingedAt = null;
    unanswered = false;
    if (data === pong) return;
    const message: ServerMessage = JSON.parse(data);
    const serverOffset = message.now - now();
    if (message.type === 'ride') {
      const { ride } = message;
      if (ride.phase === 'ended') {
        finish(closeNotices[closeCodes.ended]);
        return;
      }
      const connected = state.connection !== 'online';
      update({ ride, phase: ride.phase, serverOffset, connection: 'online' });
      confirmStatus();
      if (connected) {
        failures = 0;
        sent = null;
        if (you()?.sharing !== state.sharing) send({ type: 'sharing', on: state.sharing });
        sendStatus();
      }
      saveRide();
      sendPosition();
    } else if (message.type === 'position') {
      changeRider(message.riderId, { position: message.position }, serverOffset);
    } else if (message.type === 'rider') {
      changeRider(message.rider.id, message.rider, serverOffset);
      // So this phone does not keep the last place of someone who stopped sharing.
      if (!message.rider.sharing) saveRide();
      confirmStatus();
    } else if (message.type === 'regroup') {
      if (state.ride) update({ ride: { ...state.ride, regroup: message.regroup }, serverOffset });
      saveRide();
    } else if (message.type === 'jam') {
      if (state.ride) update({ ride: { ...state.ride, jam: message.jam }, serverOffset });
      saveRide();
    } else if (message.type === 'planned') {
      answerPlan();
    } else if (message.type === 'chat') {
      addToChat(message.messages);
    } else if (message.type === 'event') {
      const { event } = message;
      if (event.kind === 'message') addToChat([{ id: event.id, at: event.at, riderId: event.riderId, riderName: event.riderName, text: event.text }]);
      emit({ type: 'event', event: message.event });
    } else if (message.type === 'voice') {
      const { riderId, riderName, mime, seconds, data: audio } = message;
      emit({ type: 'voice', riderId, riderName, clip: { mime, seconds, data: audio } });
    } else if (message.type === 'error') {
      if (planAnswer) answerPlan(message.error);
      else emit({ type: 'refused', message: errorText[message.error] });
    }
  }

  function addToChat(messages: ChatMessage[]) {
    if (state.phase === 'none') return;
    const known = new Set(state.chat.map(({ id }) => id));
    const added = messages.filter(({ id }) => !known.has(id));
    if (added.length === 0) return;
    update({ chat: [...state.chat, ...added].sort((a, b) => a.at - b.at).slice(-limits.chat) });
    saveRide();
  }

  function changeRider(id: string, change: Partial<LiveRider>, serverOffset: number) {
    if (state.phase === 'none' || !state.ride) return;
    const riders = state.ride.riders.map((rider) => rider.id === id ? { ...rider, ...change } : rider);
    update({ ride: { ...state.ride, riders }, serverOffset });
  }

  function you() {
    if (state.phase === 'none') return undefined;
    const { ride, riderId } = state;
    return ride?.riders.find(({ id }) => id === riderId);
  }

  /** A call for help counts as sent only once the server shows it, because a dead connection accepts anything. */
  function confirmStatus() {
    const me = you();
    if (state.phase === 'none' || !state.unsentStatus || !me) return;
    if (state.unsentStatus.kind !== (me.status?.kind ?? null)) return;
    update({ unsentStatus: null });
    saveRide();
  }

  function sendStatus() {
    if (state.phase === 'none' || !state.unsentStatus) return;
    statusSentAt = now();
    send({ type: 'status', status: state.unsentStatus.kind });
    checkConnection();
  }

  function sendPosition() {
    if (state.phase !== 'live' || !state.sharing || state.connection !== 'online' || !newestFix) return;
    const { latitude, longitude, accuracy, speed, heading, timestamp } = newestFix;
    if (accuracy === null || timestamp === sent?.fix.timestamp) return;
    // GPS time and the phone's clock can disagree, so believe whichever makes the reading newer.
    const ageMs = Math.max(0, Math.min(now() - timestamp, now() + state.serverOffset - timestamp));
    if (ageMs > staleFixMs) return;
    const moving = (speed ?? 0) > 1 || (sent !== null && distanceBetween(sent.fix, newestFix) > 25);
    if (sent && elapsed(sent.at) < (moving ? movingMs : standingMs)) return;
    sent = { at: now(), fix: newestFix };
    send({
      type: 'position',
      position: {
        latitude,
        longitude,
        accuracy,
        speed: speed !== null && speed >= 0 ? speed : null,
        heading: moving && heading !== null && heading >= 0 ? heading : null,
      },
      ageMs,
    });
  }

  /** Resolves once the current connection attempt has worked or failed. */
  function settled() {
    return new Promise<void>((resolve) => {
      const check = () => {
        if (state.phase !== 'none' && socket && state.connection !== 'online') return;
        watchers.delete(check);
        resolve();
      };
      watchers.add(check);
      check();
    });
  }

  return {
    getState: () => state,

    subscribe(watcher: () => void) {
      watchers.add(watcher);
      return () => {
        watchers.delete(watcher);
      };
    },

    onEvent(listener: (event: SessionEvent) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    restore,
    settled,

    preview: (code: string) => request<RidePreview>(`/rides/${code}`),
    create: (plan: RidePlan, me: NewRider) => enter('/rides', { rider: me, plan }),
    join: (code: string, me: NewRider) => enter(`/rides/${code}/riders`, { rider: me }),

    leave: () => part('leave'),
    /** For the captain: ends the ride for everyone. */
    end: () => part('end'),

    setSharing(on: boolean) {
      if (state.phase === 'none' || state.sharing === on) return;
      update({ sharing: on });
      saveRide();
      if (state.connection !== 'online') return;
      send({ type: 'sharing', on });
      checkConnection();
      sent = null;
      sendPosition();
    },

    /** Null means riding again. Kept and sent later when there is no signal. */
    setStatus(kind: StatusKind | null) {
      if (state.phase === 'none') return;
      update({ unsentStatus: { kind, since: now() + state.serverOffset } });
      saveRide();
      if (state.connection === 'online') sendStatus();
      else tick();
    },

    // These need a connection and throw a RideError without one.
    start: () => act({ type: 'start' }),
    remove: (riderId: string) => act({ type: 'remove', riderId }),
    regroup: (stopId: string | null) => act({ type: 'regroup', stopId }),
    regrouped: () => act({ type: 'regrouped' }),
    /** Null stops sharing it. */
    shareJam: (url: string | null) => act({ type: 'jam', url }),
    sendMessage: (text: string) => act({ type: 'message', text }),
    sendVoice: (clip: VoiceClip) => act({ type: 'voice', ...clip }),

    /** For the captain. Resolves once the server has the new plan, so nothing typed is lost before that. */
    updatePlan: (plan: RidePlan) => new Promise<void>((resolve, reject) => {
      if (planAnswer) answerPlan('offline');
      planAnswer = { resolve, reject };
      try {
        act({ type: 'plan', plan });
      } catch (error) {
        planAnswer = null;
        throw error;
      }
    }),

    /** Call for every location delivery, sharing or not: it also keeps the connection going. */
    locate(fix: RiderFix) {
      if (state.phase === 'none') return;
      if (!newestFix || fix.timestamp > newestFix.timestamp) newestFix = fix;
      tick();
      sendPosition();
    },

    /** Call when the app comes to the front. */
    wake() {
      if (goodbyes.length > 0 && elapsed(goodbyeAt) > connectMs) sayGoodbyes();
      if (state.phase === 'none') return;
      if (!socket) connect();
      else if (state.connection === 'online' && elapsed(heardAt) > pongMs) checkConnection();
      tick();
    },
  };
}

export type RideSession = ReturnType<typeof createRideSession>;
