const minute = 60_000;

/** An hour before meeting, or ten minutes before when it is sooner than that. Null when it is too late to remind anyone. */
export function reminderTime(meetAt: number, now: number) {
  return [60, 10].map((minutes) => meetAt - minutes * minute).find((time) => time > now) ?? null;
}
