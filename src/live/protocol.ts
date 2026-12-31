// What phones and the ride server say to each other. Shared by both, so keep it free of imports that only work in one.
import type { RouteData, StatusKind } from '../group/groupRide.ts';

export type { RouteData, StatusKind };

export const limits = {
  riders: 30,
  /** Friends who can sign in, besides the captain. */
  partners: 50,
  name: 40,
  phone: 20,
  message: 300,
  /** Messages kept for the chat of a ride. */
  chat: 100,
  stops: 20,
  routePoints: 4000,
  /** Bytes of JSON for a plan. */
  plan: 400_000,
  /** Characters of base64 audio, about 15 seconds. */
  voice: 180_000,
  voiceSeconds: 15,
};

export type PlanStop = {
  id: string;
  label: string;
  kind: 'fuel' | 'food' | 'regroup' | 'stop';
  /** Meters along the route. */
  distance: number;
};

export type RidePlan = {
  name: string;
  /** Unix milliseconds, or null when riders agree on the time elsewhere. */
  meetAt: number | null;
  meetPlace: string;
  route: RouteData;
  stops: PlanStop[];
};

export type NewRider = { name: string; color: string; /** Only shown to people in the ride. */ phone: string | null };

export type RiderPosition = {
  latitude: number;
  longitude: number;
  /** Degrees from north, or null when standing still. */
  heading: number | null;
  /** Meters per second. */
  speed: number | null;
  accuracy: number;
  /** Server time in Unix milliseconds. */
  at: number;
  /** Since when this rider has stayed in about the same place, in server time. */
  stillSince: number;
};

export type LiveRider = NewRider & {
  id: string;
  captain: boolean;
  joinedAt: number;
  /** Has an open connection right now. */
  online: boolean;
  sharing: boolean;
  status: { kind: StatusKind; since: number } | null;
  /** Null unless the ride is live and this rider is sharing. */
  position: RiderPosition | null;
};

/** The captain asked everyone to come together. Part of the ride, so a phone without signal at that moment still hears it. */
export type Regroup = {
  /** Null means where the captain was when asking. */
  stopId: string | null;
  /** Where the captain was. Null at a stop, and when the captain is not sharing a location. */
  place: { latitude: number; longitude: number } | null;
  since: number;
};

/** Music the group can listen to together. Spotify plays it on each phone; the ride only passes on the invitation. */
export type Jam = { url: string; /** Who shared it. */ riderId: string; since: number };

export type RidePhase = 'lobby' | 'live' | 'ended';

export type RideSnapshot = {
  code: string;
  phase: RidePhase;
  plan: RidePlan;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  /** Null once the captain says everyone is there. */
  regroup: Regroup | null;
  /** Missing in a ride from before the server knew about it. */
  jam?: Jam | null;
  riders: LiveRider[];
};

/** Something worth telling riders about once. */
export type RideEvent = {
  id: string;
  at: number;
  riderId: string;
  riderName: string;
} & (
  | { kind: 'joined' | 'left' }
  | { kind: 'status'; status: StatusKind }
  | { kind: 'message'; text: string }
);

/** Kept until the ride ends, for riders who join later or had no signal. */
export type ChatMessage = { id: string; at: number; riderId: string; riderName: string; text: string };

/** What someone with an invite can see before joining. No rider names besides the captain, and no positions. */
export type RidePreview = {
  code: string;
  phase: RidePhase;
  name: string;
  captain: string;
  start: string;
  destination: string;
  meters: number;
  meetAt: number | null;
  meetPlace: string;
  riders: number;
};

/** The captain runs the app and decides who may use it. Everyone else is a partner. Not the same as the captain of one ride. */
export type Access = { name: string; role: 'captain' | 'partner' };
export type SignedIn = Access & { token: string };
/** What the captain sees about a partner. seenAt is null until they sign in. */
export type Partner = { id: string; name: string; seenAt: number | null; cutOff: boolean };

export type Membership = { code: string; riderId: string; token: string };

// HTTP, JSON bodies. Everything except /login and /join needs the header "Authorization: Bearer <token from /login>":
//   POST /login               { code }                             -> 201 SignedIn
//   GET  /me                                                       -> 200 Access
//   GET  /partners                                                 -> 200 { partners: Partner[] }   (these are for the captain)
//   POST /partners            { name }                             -> 201 { id, code }
//   POST /partners/cut-off    { id: string | null, on: boolean }   -> 200 { partners }   (null means everyone)
//   POST /partners/code       { id }                               -> 201 { id, code }
//   POST /partners/remove     { id }                               -> 200 { partners }
//   POST /rides               { rider: NewRider, plan: RidePlan }  -> 201 Membership   (the caller is captain)
//   GET  /rides/:code                                              -> 200 RidePreview
//   POST /rides/:code/riders  { rider: NewRider }                  -> 201 Membership
//   GET  /join/:code          a web page that opens the app
//   GET  /rides/:code/live    WebSocket, subprotocols ['ride', token]; the server answers with 'ride'
// Errors are { error: ErrorCode }.
export type ErrorCode = 'signed-out' | 'cut-off' | 'wrong-code' | 'bad-request' | 'not-found' | 'ended' | 'full' | 'not-allowed' | 'too-many-requests' | 'server-error';
export const errorStatus: Record<ErrorCode, number> = {
  'signed-out': 401, 'cut-off': 403, 'wrong-code': 403, 'bad-request': 400, 'not-allowed': 403, 'not-found': 404, full: 409, ended: 410, 'too-many-requests': 429, 'server-error': 500,
};

export type ClientMessage =
  /** Ignored unless the ride is live and sharing is on. ageMs is how old the reading was when it was sent. */
  | { type: 'position'; position: Omit<RiderPosition, 'at' | 'stillSince'>; ageMs: number }
  | { type: 'sharing'; on: boolean }
  /** null means riding again. */
  | { type: 'status'; status: StatusKind | null }
  | { type: 'message'; text: string }
  | { type: 'voice'; mime: string; seconds: number; data: string }
  /** Null stops sharing it: only for who shared it, and the captain. */
  | { type: 'jam'; url: string | null }
  | { type: 'leave' }
  // Captain only:
  | { type: 'start' }
  | { type: 'end' }
  | { type: 'plan'; plan: RidePlan }
  /** Only while the ride is live. stopId null means "where I am". */
  | { type: 'regroup'; stopId: string | null }
  /** Everyone is there. */
  | { type: 'regrouped' }
  | { type: 'remove'; riderId: string };

export type ServerMessage = { /** Server time, so phones with a wrong clock still show correct ages. */ now: number } & (
  /** The whole ride: on connecting, and whenever the plan, the phase or who is in the ride changes. */
  | { type: 'ride'; ride: RideSnapshot; you: string }
  | { type: 'position'; riderId: string; position: RiderPosition | null }
  | { type: 'rider'; rider: LiveRider }
  | { type: 'regroup'; regroup: Regroup | null }
  | { type: 'jam'; jam: Jam | null }
  /** Only to the captain who changed the plan: it is stored. */
  | { type: 'planned' }
  | { type: 'event'; event: RideEvent }
  /** All of them on connecting, and to who sent one, that one. The others hear about it as an event. */
  | { type: 'chat'; messages: ChatMessage[] }
  | { type: 'voice'; id: string; riderId: string; riderName: string; mime: string; seconds: number; data: string }
  | { type: 'error'; error: ErrorCode }
);

/** Send this exact text to check the connection; the server answers with pong without waking the ride. */
export const ping = 'ping';
export const pong = 'pong';

/** WebSocket close codes after which a phone must not reconnect. */
export const closeCodes = { left: 4000, removed: 4001, ended: 4002, notAllowed: 4003, cutOff: 4004 };

/** Easy to read out loud: no 0/O, 1/I/L. */
export const codeAlphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const codeLength = 6;
const codePattern = new RegExp(`^[${codeAlphabet}]{${codeLength}}$`);

export const appScheme = 'bikeridegroup';

/** Finds an invitation to a Spotify Jam in what someone pasted. Every phone in the ride can open it, so nothing else gets through. */
export function parseJam(text: string): string | null {
  const [url] = /https:\/\/(?:spotify\.link|open\.spotify\.com)\/[\w\-/?=&%.]{1,300}/.exec(text) ?? [];
  return url ?? null;
}

/** Accepts a code typed by hand, an invite link, or a shared message that contains one. */
export function parseInvite(text: string): string | null {
  const link = /\/join\/([a-z0-9]{6})(?![a-z0-9])/i.exec(text);
  const code = (link?.[1] ?? text.replace(/[\s-]/g, '')).toUpperCase();
  return codePattern.test(code) ? code : null;
}
