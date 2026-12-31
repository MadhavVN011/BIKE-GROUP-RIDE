import { closeCodes, codeAlphabet, codeLength, errorStatus, parseInvite, type ErrorCode } from '../../src/live/protocol.ts';
import { joinPage } from './page.ts';
import type { Env } from './ride.ts';
import { maximumInput } from './validate.ts';

export { Ride } from './ride.ts';

export default {
  async fetch(request, env) {
    try {
      return await respond(request, env);
    } catch (error) {
      console.error('Request failed:', error);
      return fail('server-error');
    }
  },
} satisfies ExportedHandler<Env>;

async function respond(request: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/') return new Response('The Bike Ride Group server is running.');
  if (pathname === '/rides' && request.method === 'POST') return createRide(request, env);

  const [, root, segment, action] = /^\/(rides|join)\/([^/]+)(?:\/(riders|live))?$/.exec(pathname) ?? [];
  const route = root && `${request.method} ${root}${action ? `/${action}` : ''}`;
  const code = segment ? parseInvite(segment) : null;
  const ride = () => env.RIDES.getByName(code!);

  // Connecting needs a token that cannot be guessed, and answers the same for a wrong code as for a wrong token.
  if (route === 'GET rides/live') return code ? connect(request, ride()) : fail('not-found');

  if (!['GET rides', 'POST rides/riders', 'GET join'].includes(route ?? '')) return fail('not-found');
  const { success } = await env.LOOKUPS.limit({ key: visitor(request) });
  if (route === 'GET join') {
    if (!success) return joinPage(request, null, 'busy');
    const preview = code && await ride().preview();
    return joinPage(request, preview || null);
  }
  if (!success) return fail('too-many-requests');
  if (!code) return fail('not-found');
  if (route === 'GET rides') {
    const preview = await ride().preview();
    return preview ? json(preview) : fail('not-found');
  }
  const body = await readBody(request, 1000);
  if (body === null) return fail('bad-request');
  const joined = await ride().join(body);
  return typeof joined === 'string' ? fail(joined) : json(joined, 201);
}

async function createRide(request: Request, env: Env) {
  const { success } = await env.CREATES.limit({ key: visitor(request) });
  if (!success) return fail('too-many-requests');
  const body = await readBody(request, maximumInput);
  if (body === null) return fail('bad-request');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = newCode();
    const created = await env.RIDES.getByName(code).create(code, body);
    if (created === 'taken') continue;
    return typeof created === 'string' ? fail(created) : json(created, 201);
  }
  return fail('server-error');
}

async function connect(request: Request, ride: DurableObjectStub) {
  const protocols = request.headers.get('Sec-WebSocket-Protocol') ?? '';
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket' || !/^ride, *[\w-]{43}$/.test(protocols)) {
    return fail('bad-request');
  }
  const response = await ride.fetch(request);
  if (response.status !== 403) return response;
  // Phones cannot read the status of a failed upgrade and would keep trying, so tell them with a close code.
  // This connection never reaches the ride.
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.close(closeCodes.notAllowed, 'not-allowed');
  return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'ride' } });
}

function newCode() {
  return Array.from(crypto.getRandomValues(new Uint32Array(codeLength)), (value) => codeAlphabet[value % codeAlphabet.length]).join('');
}

/** An IPv6 visitor controls a whole /64 network, so count that instead of the address. */
function visitor(request: Request) {
  const address = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  return address.includes(':') ? address.split(':').slice(0, 4).join(':') : address;
}

/** The body as text, or null when it is larger than allowed. */
async function readBody(request: Request, maximumBytes: number) {
  if (Number(request.headers.get('Content-Length')) > maximumBytes || !request.body) return null;
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  for await (const chunk of request.body as ReadableStream<Uint8Array>) {
    bytes += chunk.byteLength;
    if (bytes > maximumBytes) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function fail(error: ErrorCode) {
  return json({ error }, errorStatus[error]);
}
