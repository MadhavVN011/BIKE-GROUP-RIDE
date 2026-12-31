export type PlanErrorKind = 'offline' | 'service' | 'no-route' | 'too-far' | 'file';

/** The message is short enough to show to the rider as it is. */
export class PlanError extends Error {
  kind: PlanErrorKind;

  constructor(kind: PlanErrorKind, message: string) {
    super(message);
    this.name = 'PlanError';
    this.kind = kind;
  }
}

const timeoutMs = 20_000;

/** Rejects with a PlanError, or with the signal's own reason once the caller has aborted. */
export async function requestJson(url: string, signal?: AbortSignal, post?: object) {
  const timeout = AbortSignal.timeout(timeoutMs);
  let status: number;
  let text: string;
  try {
    const response = await fetch(url, {
      method: post ? 'POST' : 'GET',
      // Both public services ask apps to say who they are.
      headers: { 'User-Agent': 'bike-ride-app', ...(post && { 'Content-Type': 'application/json' }) },
      body: post && JSON.stringify(post),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    status = response.status;
    text = await response.text();
  } catch {
    signal?.throwIfAborted();
    throw new PlanError('offline', 'Could not connect. Check your internet and try again.');
  }
  const unavailable = new PlanError('service', 'The map service is busy. Try again in a minute.');
  if (status === 429 || status >= 500) throw unavailable;
  try {
    return { ok: status < 400, body: JSON.parse(text) };
  } catch {
    throw unavailable;
  }
}
