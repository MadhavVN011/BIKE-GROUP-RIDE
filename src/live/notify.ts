import { AppState } from 'react-native';
import {
  AndroidImportance, AndroidNotificationVisibility, cancelScheduledNotificationAsync, dismissAllNotificationsAsync,
  getPermissionsAsync, requestPermissionsAsync, SchedulableTriggerInputTypes, scheduleNotificationAsync,
  setNotificationChannelAsync,
} from 'expo-notifications';
import * as Speech from 'expo-speech';
import { loadProfile, type Profile } from '../profile.ts';
import { duckOthers, sounds } from './audio.ts';
import { meetingTime } from '../plan/planText.ts';
import type { LiveAlert } from './liveView.ts';
import type { RidePlan } from './protocol.ts';
import { reminderTime } from './reminder.ts';
import { spokenText } from './spokenText.ts';

let channels: Promise<unknown> | undefined;

// These are ordinary notifications made on this phone. Nothing goes through a push service.
function createChannels() {
  return Promise.all([
    setNotificationChannelAsync('urgent', {
      name: 'Calls for help',
      importance: AndroidImportance.MAX,
      sound: 'default',
      vibrationPattern: [0, 600, 300, 600, 300, 600],
      lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
    }),
    setNotificationChannelAsync('ride', {
      name: 'Ride updates',
      importance: AndroidImportance.DEFAULT,
      lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
    }),
  ]);
}

/** Only while the app is not on screen, where the live ride shows its own banner. */
export async function notify({ id, title, detail, urgent }: LiveAlert) {
  if (AppState.currentState === 'active') return;
  try {
    channels ??= createChannels();
    await channels;
    await scheduleNotificationAsync({
      identifier: id,
      content: { title, body: detail },
      trigger: { channelId: urgent ? 'urgent' : 'ride' },
    });
  } catch {
    // The rider may have turned notifications off; the alert is still spoken.
    channels = undefined;
  }
}

const reminderId = 'ride-reminder';
let reminding: Promise<unknown> = Promise.resolve();

/** Sets the one reminder for the ride this phone has joined, or removes it. It works with the app closed and without signal. */
export function remindOfRide(plan: Pick<RidePlan, 'name' | 'meetAt' | 'meetPlace'> | null) {
  // One after another, so an older reminder cannot come back after a newer change.
  reminding = reminding.then(async () => {
    await cancelScheduledNotificationAsync(reminderId);
    const date = plan?.meetAt ? reminderTime(plan.meetAt, Date.now()) : null;
    if (!plan?.meetAt || date === null) return;
    channels ??= createChannels();
    // Android only asks once a channel exists.
    await channels;
    const { granted, canAskAgain } = await getPermissionsAsync();
    if (!granted && canAskAgain && AppState.currentState === 'active') await requestPermissionsAsync();
    await scheduleNotificationAsync({
      identifier: reminderId,
      content: {
        title: plan.name,
        body: `Meet ${meetingTime(plan.meetAt)}${plan.meetPlace && ` at ${plan.meetPlace}`}. Open the app there, so you are in when the ride starts.`,
      },
      trigger: { type: SchedulableTriggerInputTypes.DATE, date, channelId: 'ride' },
    });
  }).catch(() => {
    channels = undefined;
  });
  return reminding;
}

/** Old news once the app is open or the ride is over. The recording notification is not one of these and stays. */
export function clearNotifications() {
  dismissAllNotificationsAsync().catch(() => {});
}

/** Says it after anything already being said. Pass how long it stays useful when it is about where you are now. */
export async function say(text: string, { urgent = false, usefulMs }: { urgent?: boolean; usefulMs?: number } = {}) {
  const before = usefulMs === undefined ? undefined : Date.now() + usefulMs;
  const profile = await loadProfile();
  if (profile.spoken) speak(text, profile, { urgent, before });
}

/** Without checking whether the rider wants alerts spoken, for trying out a voice. */
export function speak(
  text: string, { voice, rate }: Pick<Profile, 'voice' | 'rate'>, { urgent, before }: { urgent?: boolean; before?: number } = {},
) {
  let stopped = false;
  const utter = (chosen: string | null) => new Promise<boolean>((resolve) => {
    if (stopped) resolve(true);
    else {
      Speech.speak(spokenText(text), {
        language: 'en', rate, voice: chosen ?? undefined,
        onDone: () => resolve(true), onStopped: () => resolve(true), onError: () => resolve(false),
      });
    }
  });
  sounds.add({
    urgent,
    before,
    seconds: 5 + text.length / 8 / rate,
    stop() {
      stopped = true;
      void Speech.stop();
    },
    async play() {
      const unduck = await duckOthers('listen').catch(() => () => {});
      try {
        // A voice that was removed from the phone must not leave the rider without directions.
        if (!await utter(voice) && voice) await utter(null);
      } finally {
        unduck();
      }
    },
  });
}
