import { appScheme, limits, type RidePreview } from '../../src/live/protocol.ts';
import { palettes } from '../../src/palette.ts';

const color = palettes.light;
const androidPackage = 'com.bikeridegroup.app';

export function joinPage(request: Request, ride: RidePreview | null, busy?: 'busy') {
  const title = ride ? `Join ${ride.name}` : busy ? 'Too many tries' : 'Ride not found';
  const body = ride ? invitation(request, ride) : `<h1>${title}</h1>
<p class="note">${busy ? 'Wait a minute, then open the link again.' : 'The code may be wrong, or the ride may be over. Ask the captain for a new link.'}</p>`;
  return page(title, body, ride ? localTime : null, busy ? 429 : ride ? 200 : 404);
}

/** Where Spotify sends the rider after signing in. The answer goes on to the app, which alone can use it. */
export function spotifyPage(request: Request) {
  const { searchParams } = new URL(request.url);
  const answer = new URLSearchParams();
  for (const [name, allowed] of [['code', /^[\w-]{1,2000}$/], ['state', /^[\w-]{1,200}$/], ['error', /^[\w ]{1,100}$/]] as const) {
    const value = searchParams.get(name);
    if (value && allowed.test(value)) answer.set(name, value);
  }
  if (!answer.has('state') || !(answer.has('code') || answer.has('error'))) {
    return page('Connect Spotify in the app', '<h1>Connect Spotify in the app</h1>\n<p class="note">Open the app, then go to Music in a ride.</p>', null, 400);
  }
  const link = appLink(request, `spotify?${answer}`);
  return page('Back to the app', `<p class="app">Bike Ride Group</p>
<h1>${answer.has('code') ? 'Almost done' : 'Spotify was not connected'}</h1>
<p class="note">Go back to the app to ${answer.has('code') ? 'finish connecting Spotify' : 'try again'}.</p>
<a class="open" href="${escape(link)}">Open the app</a>`, openAtOnce, 200);
}

function page(title: string, body: string, script: string | null, status: number) {
  const nonce = crypto.randomUUID();
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="${color.paleBlue}">
<meta property="og:title" content="${escape(title)}">
<meta property="og:site_name" content="Bike Ride Group">
<title>${escape(title)}</title>
<style nonce="${nonce}">${styles}</style>
</head>
<body>
<main>
${body}
</main>
${script ? `<script nonce="${nonce}">${script}</script>` : ''}
</body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy':
        `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex',
    },
  });
}

function invitation(request: Request, ride: RidePreview) {
  const closed = ride.phase === 'ended' ? 'This ride has ended.' : ride.riders >= limits.riders ? 'This ride is full.' : '';
  const riders = ride.riders === 1 ? '1 rider' : `${ride.riders} riders`;
  return `<p class="app">Bike Ride Group</p>
<h1>${escape(ride.name)}</h1>
<p class="note">${escape(ride.captain)} is the captain. ${riders} so far.</p>
<div class="route">
<svg viewBox="0 0 24 84" aria-hidden="true"><path d="M12 14v46" stroke="${color.blue}" stroke-width="3" stroke-dasharray="1 7" stroke-linecap="round"/><circle cx="12" cy="10" r="6" fill="${color.white}" stroke="${color.blue}" stroke-width="4"/><path d="M12 82s9-9 9-16a9 9 0 1 0-18 0c0 7 9 16 9 16z" fill="${color.red}"/><circle cx="12" cy="66" r="3.5" fill="${color.white}"/></svg>
<dl>
<div><dt>Start</dt><dd>${escape(ride.start || 'Start of the route')}</dd></div>
<div><dt>Destination, ${distance(ride.meters)}</dt><dd>${escape(ride.destination || 'End of the route')}</dd></div>
</dl>
</div>
${ride.meetAt === null && !ride.meetPlace ? '' : `<p class="meet"><span>Meet</span>${meeting(ride)}</p>`}
${closed ? `<p class="closed">${closed}</p>` : `${open(request, ride.code)}
<p class="or">Or type this code in the app</p>
<p class="code">${ride.code}</p>`}`;
}

function open(request: Request, code: string) {
  const url = new URL(request.url);
  const missing = url.searchParams.has('no-app');
  const path = `join/${code}`;
  const link = appLink(request, path, `${url.origin}/${path}?no-app`);
  return `${missing ? '<p class="closed" role="alert">The app is not on this phone yet. Ask the captain to send it to you, then come back here.</p>' : ''}
<a class="open" href="${escape(link)}">Open in the app</a>`;
}

function appLink(request: Request, path: string, fallback?: string) {
  if (!/Android/i.test(request.headers.get('User-Agent') ?? '')) return `${appScheme}://${path}`;
  // Android opens the fallback address when the app is missing, instead of searching the Play Store for it.
  return `intent://${path}#Intent;scheme=${appScheme};package=${androidPackage};${fallback ? `S.browser_fallback_url=${encodeURIComponent(fallback)};` : ''}end`;
}

function meeting({ meetAt, meetPlace }: RidePreview) {
  const place = escape(meetPlace);
  if (meetAt === null) return place;
  const date = new Date(meetAt);
  // The script changes this to the visitor's own time zone.
  const inIndia = new Intl.DateTimeFormat('en-IN', { ...timeFormat, timeZone: 'Asia/Kolkata', timeZoneName: 'short' }).format(date);
  return `<time datetime="${date.toISOString()}">${escape(inIndia)}</time>${place && `<br>${place}`}`;
}

function distance(meters: number) {
  return meters < 1000 ? `${Math.round(meters)} m` : `${Math.round(meters / 1000)} km`;
}

function escape(text: string) {
  return text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

const timeFormat = { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' } as const;

const localTime = `
const time = document.querySelector('time');
if (time) time.textContent = new Intl.DateTimeFormat(undefined, ${JSON.stringify(timeFormat)}).format(new Date(time.dateTime));
`;

/** Browsers may refuse this without a tap. Then the button is there. */
const openAtOnce = `location.href = document.querySelector('.open').href;`;

const styles = `
* { box-sizing: border-box; margin: 0; }
body { background: ${color.paleBlue}; color: ${color.text}; font: 16px/1.45 system-ui, Roboto, sans-serif; min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; padding: 20px 16px; }
main { width: 100%; max-width: 420px; background: ${color.background}; border-radius: 24px; padding: 28px 24px; box-shadow: 0 8px 30px rgb(31 31 31 / .1); overflow-wrap: anywhere; }
h1 { font-size: 28px; line-height: 1.2; letter-spacing: -.01em; }
.app { color: ${color.blue}; font-weight: 600; font-size: 14px; margin-bottom: 6px; }
.note { color: ${color.muted}; margin-top: 8px; }
.route { display: flex; gap: 14px; margin-top: 24px; }
.route svg { flex: none; width: 24px; height: 84px; margin-top: 4px; }
dl { display: flex; flex-direction: column; justify-content: space-between; gap: 12px; }
dt, .meet span { color: ${color.muted}; font-size: 13px; }
dd { font-weight: 600; font-size: 17px; }
.meet { background: ${color.field}; border-radius: 16px; padding: 12px 16px; margin-top: 20px; font-weight: 600; }
.meet span { display: block; font-weight: 400; }
.open { display: block; background: ${color.blue}; color: ${color.white}; border-radius: 28px; padding: 16px; margin-top: 24px; font-size: 18px; font-weight: 600; text-align: center; text-decoration: none; }
.open:active { opacity: .85; }
.open:focus-visible { outline: 3px solid ${color.text}; outline-offset: 3px; }
.or { color: ${color.muted}; font-size: 14px; text-align: center; margin-top: 22px; }
.code { font-size: 38px; font-weight: 700; letter-spacing: .16em; text-indent: .16em; text-align: center; white-space: nowrap; user-select: all; }
.closed { background: ${color.field}; border-radius: 16px; padding: 14px 16px; margin-top: 24px; color: ${color.warning}; font-weight: 600; }
`;
