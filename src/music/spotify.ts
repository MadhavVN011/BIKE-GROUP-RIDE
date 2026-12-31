// Controls the music that Spotify plays on this phone. Nothing plays in this app itself.
export type Track = {
  title: string;
  artist: string;
  /** Opens it in Spotify. */
  url: string | null;
  playing: boolean;
  /** Milliseconds until it is over. */
  left: number;
};

export type MusicState = {
  /** off: this copy of the app was built without a Spotify app. */
  phase: 'off' | 'loading' | 'disconnected' | 'connecting' | 'connected';
  /** Null when nothing is playing anywhere. */
  track: Track | null;
  /** Why the last thing did not work. */
  problem: string | null;
};

type Deps = {
  clientId: string | null;
  /** Has to be the same as the one in Spotify's dashboard, to the letter. */
  redirectUri: string;
  /** A login for someone's Spotify account, so it belongs with the other secrets. */
  secrets: { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void>; remove(key: string): Promise<void> };
  fetch: typeof fetch;
  now: () => number;
  /** Letters, digits, - and _ that nobody can guess. */
  random: (length: number) => string;
  /** The SHA-256 of a text in base64. */
  sha256: (text: string) => Promise<string>;
  openUrl: (url: string) => Promise<unknown>;
};

const refreshKey = 'spotify-refresh';
const pendingKey = 'spotify-pending';
const scopes = 'user-read-playback-state user-modify-playback-state';
const requestMs = 12_000;
/** A login that takes longer than this was abandoned. */
const pendingMs = 15 * 60_000;

const problems = {
  offline: 'No connection to Spotify.',
  idle: 'Open Spotify and play something first.',
  premium: 'Spotify Premium is needed for these buttons.',
  stranger: 'Ask the captain to add your Spotify email to the app, then try again.',
  refused: 'Spotify did not allow that just now.',
  busy: 'Spotify is busy. Try again in a minute.',
  broken: 'Spotify did not answer. Try again.',
  expired: 'Spotify signed you out. Connect it again.',
  declined: 'Spotify was not connected.',
};

class MusicError extends Error {}

// Written out, because React Native's own URLSearchParams leaves things out.
const query = (fields: Record<string, string>) => (
  Object.entries(fields).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&')
);

const fieldsOf = (text: string): Record<string, string | undefined> => (
  Object.fromEntries(text.split('&').map((part) => part.split('=')).map(([name, value = '']) => [name, value]))
);

export function createSpotify({ clientId, redirectUri, secrets, fetch, now, random, sha256, openUrl }: Deps) {
  let state: MusicState = { phase: clientId ? 'loading' : 'off', track: null, problem: null };
  let refreshToken: string | null = null;
  let access: { token: string; until: number } | null = null;
  let renewing: Promise<string> | null = null;
  let loading: Promise<void> | undefined;
  let quietUntil = 0;
  /** Goes up with every button, so an answer from before it does not undo it on the screen. */
  let actions = 0;
  const watchers = new Set<() => void>();

  function update(change: Partial<MusicState>) {
    const next = { ...state, ...change };
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    state = next;
    for (const watcher of [...watchers]) watcher();
  }

  async function send(url: string, init: RequestInit) {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), requestMs);
    try {
      return await fetch(url, { ...init, signal: abort.signal });
    } catch {
      throw new MusicError(problems.offline);
    } finally {
      clearTimeout(timeout);
    }
  }

  async function askForToken(fields: Record<string, string>) {
    const response = await send('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: query({ client_id: clientId!, ...fields }),
    });
    const answer = await response.json().catch(() => null);
    // Only this answer means the login is over. Anything else can be trouble on the way.
    if (response.status === 400 && answer?.error === 'invalid_grant') throw new MusicError(problems.expired);
    if (!response.ok || !answer?.access_token) throw new MusicError(problems.broken);
    access = { token: answer.access_token, until: now() + answer.expires_in * 1000 };
    // Spotify can replace the old one, which then stops working.
    if (answer.refresh_token) {
      refreshToken = answer.refresh_token as string;
      await secrets.set(refreshKey, refreshToken);
    }
    return access.token;
  }

  async function forget(problem: string | null) {
    refreshToken = null;
    access = null;
    update({ phase: 'disconnected', track: null, problem });
    await secrets.remove(refreshKey).catch(() => {});
  }

  function token() {
    if (access && access.until - now() > 60_000) return Promise.resolve(access.token);
    // One at a time: with two, the second could use a login the first has just replaced.
    renewing ??= askForToken({ grant_type: 'refresh_token', refresh_token: refreshToken! }).finally(() => {
      renewing = null;
    });
    return renewing;
  }

  async function call(method: string, path: string): Promise<Response> {
    if (now() < quietUntil) throw new MusicError(problems.busy);
    const attempt = async () => send(`https://api.spotify.com/v1/me/player${path}`, {
      method, headers: { Authorization: `Bearer ${await token()}` },
    });
    let response = await attempt();
    if (response.status === 401) {
      access = null;
      response = await attempt();
    }
    if (response.ok) return response;
    if (response.status === 401) throw new MusicError(problems.expired);
    if (response.status === 404) throw new MusicError(problems.idle);
    if (response.status === 429) {
      quietUntil = now() + Math.max(30, Number(response.headers.get('Retry-After')) || 0) * 1000;
      throw new MusicError(problems.busy);
    }
    if (response.status === 403) {
      const text = await response.text().catch(() => '');
      if (text.includes('PREMIUM_REQUIRED')) throw new MusicError(problems.premium);
      throw new MusicError(text.includes('not be registered') ? problems.stranger : problems.refused);
    }
    throw new MusicError(problems.broken);
  }

  async function failed(error: unknown) {
    const problem = error instanceof MusicError ? error.message : problems.broken;
    if (problem === problems.expired) await forget(problem);
    else update({ problem });
  }

  /** Looks up what is playing now. */
  async function refresh() {
    if (state.phase !== 'connected' || now() < quietUntil) return;
    const before = actions;
    try {
      const response = await call('GET', '?additional_types=track,episode');
      // 204 means nothing is playing on any device.
      const answer = response.status === 204 ? null : await response.json().catch(() => null);
      if (before !== actions || state.phase !== 'connected') return;
      update({ track: answer?.item ? toTrack(answer) : null, problem: null });
    } catch (error) {
      if (before === actions && state.phase === 'connected') await failed(error);
    }
  }

  async function act(method: string, path: string, guess?: Partial<Track>) {
    if (state.phase !== 'connected') return;
    const action = ++actions;
    const { track } = state;
    // Shows it at once, because a rider should not have to wait and look again.
    update({ problem: null, ...track && guess && { track: { ...track, ...guess } } });
    try {
      await call(method, path);
    } catch (error) {
      if (action === actions) update({ track });
      await failed(error);
    }
  }

  return {
    getState: () => state,

    subscribe(watcher: () => void) {
      watchers.add(watcher);
      return () => {
        watchers.delete(watcher);
      };
    },

    /** Safe to call often. */
    load() {
      if (!clientId) return Promise.resolve();
      loading ??= secrets.get(refreshKey).then((saved) => {
        refreshToken = saved;
        if (state.phase === 'loading') update({ phase: saved ? 'connected' : 'disconnected' });
      }, () => {
        loading = undefined;
        update({ phase: 'disconnected' });
      });
      return loading;
    },

    /** Opens Spotify to ask the rider. The answer comes back as a link, for finish. */
    async connect() {
      if (!clientId) return;
      const verifier = random(64);
      const pending = { verifier, state: random(24), at: now() };
      update({ problem: null });
      try {
        // Kept, because Android can close this app while the rider is signing in.
        await secrets.set(pendingKey, JSON.stringify(pending));
        const challenge = (await sha256(verifier)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        await openUrl(`https://accounts.spotify.com/authorize?${query({
          client_id: clientId, response_type: 'code', redirect_uri: redirectUri, scope: scopes,
          state: pending.state, code_challenge_method: 'S256', code_challenge: challenge,
        })}`);
      } catch {
        update({ problem: 'Could not open Spotify. Check that a browser is installed.' });
      }
    },

    /** Call with every link that opens the app. Links about anything else are left alone. */
    async finish(link: string) {
      const [, text] = /^bikeridegroup:\/\/\/?spotify\/?\?([^#]*)/.exec(link) ?? [];
      if (!clientId || !text) return;
      const answer = fieldsOf(text);
      const saved = await secrets.get(pendingKey).catch(() => null);
      const pending: { verifier: string; state: string; at: number } | null = saved && JSON.parse(saved);
      // Someone else's link, or the same one again: Android repeats the last link when it brings the app back.
      if (!pending || pending.state !== answer.state || Math.abs(now() - pending.at) > pendingMs) return;
      await secrets.remove(pendingKey).catch(() => {});
      // Only letters, digits, - and _, so there is nothing to decode.
      const { code } = answer;
      if (!code) {
        update({ problem: problems.declined });
        return;
      }
      await this.load();
      update({ phase: 'connecting', problem: null });
      try {
        await askForToken({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: pending.verifier });
        update({ phase: 'connected' });
      } catch (error) {
        const { message } = error as Error;
        update({ phase: refreshToken ? 'connected' : 'disconnected', problem: message === problems.expired ? problems.declined : message });
        return;
      }
      await refresh();
    },

    disconnect: () => forget(null),

    refresh,
    toggle: () => state.track?.playing ? act('PUT', '/pause', { playing: false }) : act('PUT', '/play', { playing: true }),
    next: () => act('POST', '/next'),
    previous: () => act('POST', '/previous'),
  };
}

function toTrack({ item, is_playing, progress_ms }: {
  item: {
    name: string;
    duration_ms: number;
    artists?: { name: string }[];
    show?: { name: string };
    external_urls?: { spotify?: string };
  };
  is_playing: boolean;
  progress_ms: number | null;
}): Track {
  return {
    title: item.name,
    artist: item.artists?.map(({ name }) => name).join(', ') ?? item.show?.name ?? '',
    url: item.external_urls?.spotify ?? null,
    playing: is_playing,
    left: Math.max(0, item.duration_ms - (progress_ms ?? 0)),
  };
}

/** When to look again: soon after the song should be over, and otherwise seldom, because Spotify limits how often. */
export function nextLook({ track }: MusicState) {
  return track?.playing ? Math.min(20_000, Math.max(2000, track.left + 1000)) : 30_000;
}
