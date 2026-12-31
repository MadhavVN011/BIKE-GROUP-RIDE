import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { addAlert, statusTitle } from '../live/alerts';
import { sounds } from '../live/audio';
import type { AlertKind, LiveAlert, LiveView } from '../live/liveView';
import type { ChatMessage } from '../live/protocol';
import { say } from '../live/notify';
import { createTurnPrompts } from '../live/track';
import { demoRiderAt, demoRiders, startDistance, yourSpeed } from './demoRiders';
import { gapPhrase, newStatuses, type RiderState, type Route, type Status } from './groupRide';

const tickMs = 500;
/** The demo runs faster than real time so stops and gaps show up within a minute. */
const demoPace = 6;

type RideState = { now: number; yours: number; status: Status | null };

const beginning: RideState = { now: 0, yours: startDistance, status: null };
const nothing = () => {};

const said = (id: string, minutesAgo: number, riderId: string, riderName: string, text: string): ChatMessage => (
  { id, at: Date.now() - minutesAgo * 60_000, riderId, riderName, text }
);
const demoChat = () => [
  said('1', 9, 'asha', 'Asha', 'All set. Tank is full.'),
  said('2', 8, 'joel', 'Joel', 'I need petrol soon'),
  said('3', 8, 'joel', 'Joel', 'Go ahead, I’ll catch up'),
];

/** Simulated riders on the chosen route. Nothing leaves the phone. */
export function useDemoRide(route: Route): LiveView {
  const [state, setState] = useState(beginning);
  const [alerts, setAlerts] = useState<LiveAlert[]>([]);
  const [chat, setChat] = useState(demoChat);
  const [chatRead, setChatRead] = useState(false);
  const prompts = useRef(createTurnPrompts());
  const previous = useRef<RiderState[]>([]);
  const dismiss = (id: string) => setAlerts((shown) => shown.filter((other) => other.id !== id));

  useEffect(() => {
    const ticker = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      setState((ride) => {
        const step = tickMs / 1000 * demoPace;
        const yours = ride.status ? ride.yours : Math.min(route.meters, ride.yours + yourSpeed * step);
        return { ...ride, now: ride.now + step, yours };
      });
    }, tickMs);
    return () => clearInterval(ticker);
  }, [route]);

  const riders = demoRiders.map((rider) => ({ ...demoRiderAt(rider, route, state.now), color: rider.color }));
  const alert = alerts[0] ?? null;

  function announce(rider: RiderState, kind: AlertKind, title: string, since: number) {
    const urgent = kind === 'help';
    const added = {
      id: `${rider.id}-${kind}-${since}`, kind, riderId: rider.id, title, detail: gapPhrase(rider.distance - state.yours), urgent,
    };
    // A routine stop must not push aside a call for help nobody has answered yet.
    setAlerts((shown) => addAlert(shown, added));
    say(`${added.title}. ${added.detail}`, { urgent, usefulMs: urgent ? undefined : 8000 }).catch(() => {});
  }

  useEffect(() => {
    const before = new Map(previous.current.map((rider) => [rider.id, rider]));
    for (const rider of newStatuses(previous.current, riders)) {
      announce(rider, rider.status!.kind, statusTitle[rider.status!.kind](rider.name), rider.status!.since);
    }
    for (const rider of riders) {
      if (!rider.stoppedSince || rider.status || before.get(rider.id)?.stoppedSince === rider.stoppedSince) continue;
      announce(rider, 'stopped', `${rider.name} has stopped`, rider.stoppedSince);
    }
    previous.current = riders;
    // The alert goes away once they ride on.
    setAlerts((shown) => {
      const open = shown.filter(({ riderId, kind }) => {
        const rider = riders.find(({ id }) => id === riderId);
        return kind === 'stopped' ? rider?.stoppedSince : rider?.status?.kind === kind;
      });
      return open.length === shown.length ? shown : open;
    });
    if (!state.status) {
      for (const turn of prompts.current.next(route, state.yours, yourSpeed * demoPace)) say(turn, { usefulMs: 3000 }).catch(() => {});
    }
  }, [state.now]);

  // Nothing about the demo is worth hearing after it is closed.
  useEffect(() => () => sounds.clear(), []);

  useEffect(() => {
    // A call for help stays until someone dismisses it.
    if (!alert || alert.urgent) return;
    const timer = setTimeout(() => dismiss(alert.id), 6000);
    return () => clearTimeout(timer);
  }, [alert?.id]);

  return {
    demo: true,
    now: state.now,
    riders,
    you: { id: 'you', name: 'You', distance: state.yours, status: state.status, seenAt: state.now, captain: true },
    captain: true,
    connection: 'online',
    located: true,
    offRoute: false,
    sharing: false,
    detour: null,
    alert,
    dismissAlert: () => alert && dismiss(alert.id),
    statusSent: true,
    shareStatus: (kind) => setState((ride) => ({ ...ride, status: { kind, since: ride.now } })),
    clearStatus: () => setState((ride) => ({ ...ride, status: null })),
    sendMessage: (text) => setChat((shown) => [...shown, said(`${shown.length + 1}`, 0, 'you', 'You', text)]),
    chat,
    unread: chatRead ? 0 : demoChat().length,
    readChat: () => setChatRead(true),
    regroup: nothing,
    regrouped: nothing,
    regrouping: null,
    jam: null,
    shareJam: nothing,
    recent: [],
    setSharing: nothing,
  };
}
