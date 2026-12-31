// What the live ride screen needs, whether the riders are real or simulated.
import type { IconName } from '../group/ui.tsx';
import type { RiderState, Route, StatusKind } from '../group/groupRide.ts';
import type { ChatMessage } from './protocol.ts';
import type { RegroupView } from './regroup.ts';

export type AlertKind =
  | StatusKind | 'joined' | 'left' | 'message' | 'voice' | 'regroup' | 'jam' | 'plan'
  | 'off-route' | 'back-on-route' | 'behind' | 'stopped' | 'no-signal' | 'stop' | 'ended';

export type LiveAlert = {
  id: string;
  kind: AlertKind;
  /** The rider it is about, or null when it is about you or the ride. */
  riderId: string | null;
  title: string;
  detail: string;
  /** Stays until dismissed, and cannot be replaced by a routine alert. */
  urgent: boolean;
};

/** Something another rider did, to read again after its alert has gone. */
export type RecentUpdate = Pick<LiveAlert, 'id' | 'kind' | 'riderId' | 'title' | 'detail'> & { /** Unix milliseconds on this phone. */ at: number };

export type LiveView = {
  demo: boolean;
  /** Seconds. The clock used by seenAt and status.since. */
  now: number;
  you: RiderState;
  riders: RiderState[];
  captain: boolean;
  connection: 'online' | 'connecting' | 'offline';
  /** False until your own position is known well enough to show. */
  located: boolean;
  offRoute: boolean;
  /** The way back to the route, once it is known. */
  detour: { route: Route; /** Meters along it. */ distance: number } | null;
  alert: LiveAlert | null;
  dismissAlert: () => void;
  /** The group really has your current status. */
  statusSent: boolean;
  shareStatus: (kind: StatusKind) => void;
  clearStatus: () => void;
  sendMessage: (text: string) => void;
  /** Oldest first, with your own. */
  chat: ChatMessage[];
  /** Messages from others you have not seen. */
  unread: number;
  readChat: () => void;
  regroup: (stopId: string | null) => void;
  /** The captain says everyone is there. */
  regrouped: () => void;
  /** The current request to regroup. */
  regrouping: RegroupView | null;
  /** The Spotify Jam someone shared with the group. */
  jam: { url: string; host: string; /** You may stop sharing it. */ yours: boolean } | null;
  /** Null stops sharing it. */
  shareJam: (url: string | null) => void;
  /** Newest first. */
  recent: RecentUpdate[];
  sharing: boolean;
  setSharing: (on: boolean) => void;
};

export const alertIcons: Record<Exclude<AlertKind, StatusKind>, IconName> = {
  joined: 'person-add-alt',
  left: 'person-remove',
  message: 'chat',
  voice: 'mic',
  regroup: 'groups',
  jam: 'queue-music',
  plan: 'edit-calendar',
  'off-route': 'wrong-location',
  'back-on-route': 'check',
  behind: 'social-distance',
  stopped: 'pause-circle-outline',
  'no-signal': 'signal-wifi-off',
  stop: 'place',
  ended: 'flag',
};
