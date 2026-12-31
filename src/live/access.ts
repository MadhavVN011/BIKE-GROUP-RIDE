import type { Access, ErrorCode, Partner, SignedIn } from './protocol.ts';
import { RideError, type SessionDeps } from './session.ts';

export type AccessState =
  /** Until this phone's own notes have been read. */
  | { phase: 'loading' }
  /** access is null in a copy of the app without a ride server, where nobody has to sign in. */
  | { phase: 'open'; access: Access | null }
  | { phase: 'signed-out'; notice: string | null }
  | { phase: 'cut-off' }
  /** Has not reached the server for so long that the captain's last word may have been missed. */
  | { phase: 'stale' };

const tokenKey = 'access-token';
const accessKey = 'access';
/** Long enough for a trip without signal. */
const trustedMs = 7 * 24 * 60 * 60 * 1000;
const checkEveryMs = 5 * 60 * 1000;
const requestMs = 15_000;

type Saved = Access & { checkedAt: number; cutOff: boolean };

/** Whether this phone may use the app. The server decides; this remembers its last answer for when there is no signal. */
export function createAccess({ serverUrl, storage, secrets, fetch, now }: Omit<SessionDeps, 'WebSocket'>) {
  const server = serverUrl?.replace(/\/+$/, '');
  let state: AccessState = server ? { phase: 'loading' } : { phase: 'open', access: null };
  let token: string | null = null;
  let saved: Saved | null = null;
  let checking: Promise<void> | null = null;
  let triedAt = -Infinity;
  let loading: Promise<void> | undefined;
  const watchers = new Set<() => void>();

  function setState(next: AccessState) {
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    state = next;
    for (const watcher of [...watchers]) watcher();
  }

  function decide() {
    if (!token || !saved) return;
    if (saved.cutOff) setState({ phase: 'cut-off' });
    // Also when the clock was set back, which would otherwise keep the app open for ever.
    else if (Math.abs(now() - saved.checkedAt) > trustedMs) setState({ phase: 'stale' });
    else setState({ phase: 'open', access: { name: saved.name, role: saved.role } });
  }

  async function request<T>(path: string, body?: object): Promise<T> {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), requestMs);
    try {
      const response = await fetch(server + path, {
        signal: abort.signal,
        headers: { ...headers(), ...body && { 'Content-Type': 'application/json' } },
        ...body && { method: 'POST', body: JSON.stringify(body) },
      });
      const answer = await response.json().catch(() => null);
      if (response.ok && answer) return answer;
      throw new RideError((answer?.error as ErrorCode) ?? 'server-error');
    } catch (error) {
      throw error instanceof RideError ? error : new RideError('offline');
    } finally {
      clearTimeout(timeout);
    }
  }

  const headers = (): Record<string, string> => token ? { Authorization: `Bearer ${token}` } : {};

  async function remember(access: Access, cutOff: boolean) {
    saved = { name: access.name, role: access.role, checkedAt: now(), cutOff };
    decide();
    await storage.set(accessKey, JSON.stringify(saved)).catch(() => {});
  }

  async function signOut() {
    token = null;
    saved = null;
    setState({ phase: 'signed-out', notice: 'You were signed out. Ask the captain for a code to sign in again.' });
    await Promise.all([secrets.remove(tokenKey), storage.remove(accessKey)]).catch(() => {});
  }

  /** Asks the server. Without signal the last answer stays. */
  function check() {
    if (!server || !token) return Promise.resolve();
    triedAt = now();
    checking ??= (async () => {
      const asked = token;
      try {
        const access = await request<Access>('/me');
        if (asked === token) await remember(access, false);
      } catch (error) {
        if (asked !== token) return;
        const { code } = error as RideError;
        if (code === 'cut-off' && saved) await remember(saved, true);
        else if (code === 'signed-out') await signOut();
        else decide();
      }
    })().finally(() => {
      checking = null;
    });
    return checking;
  }

  /** The captain's requests. A refusal can mean this phone was signed out. */
  async function manage<T>(path: string, body?: object) {
    try {
      return await request<T>(path, body);
    } catch (error) {
      if ((error as RideError).code === 'signed-out') void check();
      throw error;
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
      if (!server) return Promise.resolve();
      loading ??= (async () => {
        const [savedToken, text] = await Promise.all([secrets.get(tokenKey), storage.get(accessKey)]);
        if (!savedToken || !text) {
          setState({ phase: 'signed-out', notice: null });
          return;
        }
        token = savedToken;
        saved = JSON.parse(text);
        decide();
        // Android can restart the app every few seconds behind a locked screen.
        if (Math.abs(now() - saved!.checkedAt) > 60_000 || saved!.cutOff) void check();
      })().catch(() => {
        loading = undefined;
        setState({ phase: 'signed-out', notice: 'Could not read your sign-in on this phone.' });
      });
      return loading;
    },

    async signIn(code: string) {
      const { token: next, name, role } = await request<SignedIn>('/login', { code });
      token = next;
      await secrets.set(tokenKey, next);
      await remember({ name, role }, false);
    },

    check,
    /** Call whenever the app happens to be running. */
    tick() {
      if (Math.abs(now() - triedAt) > checkEveryMs) void check();
    },
    headers,

    partners: async () => (await manage<{ partners: Partner[] }>('/partners')).partners,
    addPartner: (name: string) => manage<{ id: string; code: string }>('/partners', { name }),
    newCode: (id: string) => manage<{ id: string; code: string }>('/partners/code', { id }),
    /** Null means every partner. */
    setCutOff: async (id: string | null, on: boolean) => (
      (await manage<{ partners: Partner[] }>('/partners/cut-off', { id, on })).partners
    ),
    removePartner: async (id: string) => (await manage<{ partners: Partner[] }>('/partners/remove', { id })).partners,
  };
}
