export type Sound = {
  urgent?: boolean;
  /** Skip it if its turn comes later than this, in Unix milliseconds. */
  before?: number;
  /** The longest it can take. */
  seconds: number;
  /** Resolves when it has finished or was stopped. */
  play: () => Promise<void>;
  stop: () => void;
};

/** Speech and voice messages one after another, urgent ones first. */
export function createSoundQueue(now: () => number) {
  let waiting: Sound[] = [];
  let playing: { sound: Sound; until: number } | null = null;
  let held = false;

  function next() {
    if (held || playing) return;
    waiting = waiting.filter(({ before }) => before === undefined || before >= now());
    const sound = waiting.shift();
    if (!sound) return;
    const current = { sound, until: now() + sound.seconds * 1000 };
    playing = current;
    // Android sometimes never reports that a sound ended, so do not wait for it forever.
    const timeout = setTimeout(() => {
      if (playing !== current) return;
      interrupt();
      next();
    }, sound.seconds * 1000);
    const done = () => {
      clearTimeout(timeout);
      if (playing !== current) return;
      playing = null;
      next();
    };
    sound.play().then(done, done);
  }

  function interrupt() {
    const stopped = playing;
    playing = null;
    stopped?.sound.stop();
  }

  return {
    add(sound: Sound) {
      if (sound.urgent) waiting.splice(waiting.filter(({ urgent }) => urgent).length, 0, sound);
      else waiting.push(sound);
      // The timeout does not run behind a locked screen, so check the clock as well.
      if (playing && (now() > playing.until || (sound.urgent && !playing.sound.urgent))) interrupt();
      next();
    },

    clear() {
      waiting = [];
      interrupt();
    },

    /** Keeps the phone quiet while the rider talks. */
    hold() {
      held = true;
      interrupt();
    },

    release() {
      held = false;
      next();
    },
  };
}
