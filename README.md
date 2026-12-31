# Bike Ride Group app

Plan a motorcycle ride, invite friends, see each other live on the map, and review the ride afterwards.

- `App.tsx` and `src/`: the Android and iPhone app (Expo). Only Android has been tried so far.
- `server/`: the ride server that connects the phones. See [server/README.md](server/README.md).

## Build it for a phone

1. Put the ride server's address in `.env.local`, for example `EXPO_PUBLIC_RIDE_SERVER=https://bike-ride-group.<your-name>.workers.dev`. Without it, everything except group rides works.
2. Put a Google Maps key in `.env.local` as `GOOGLE_MAPS_API_KEY=...`. It comes from a [Google Cloud](https://console.cloud.google.com/apis) project with billing and "Maps SDK for Android" turned on. Limit the key to that one API. Without a key, the maps stay empty.
3. Run `./build-apk.sh`. It needs only Docker.
4. Send `bike-ride-group.apk` to the phone and open it there. Android asks once to allow installing apps from that source.

Installing a newer build keeps saved rides and plans. The builds are signed with the standard test key, which is fine among friends but not for an app store.

## Update it without a new build

Builds made by Expo look for updates when the app opens, and use them the next time it opens. Screens, texts and logic can be updated this way. A new build is needed after adding a library, permission or map key, or changing the icon; an update made after such a change does not reach older builds.

## Who can use the app

With a ride server, the app opens only after signing in. The captain signs in with the code set on the server, then adds partners under About you, Partners. Each partner gets a code that works on one phone at a time.

Turning a partner off closes the app on their phone and disconnects them from any ride; the server refuses them too. The captain can do this for everyone when ending a ride. Their recorded rides stay on their phone, and they can be let back in at any time. A phone without signal keeps working for up to a week after it last reached the server.

## Music

Riders with Spotify Premium can connect their account under Music in a ride, to see the song and play, pause and skip. Anyone can share a Spotify Jam link with the group; hearing it on their own phone needs Premium too.

This needs an app in the [Spotify dashboard](https://developer.spotify.com/dashboard), with `<ride server address>/spotify` as its redirect URI. Put its Client ID in `.env.local` as `EXPO_PUBLIC_SPOTIFY_CLIENT_ID=...`; the Client Secret is not used. Its owner needs Premium, and has to add the Spotify email of up to 5 other riders under User Management. Without a Client ID, only Jam links and opening Spotify work.

## Check changes

With Node 22.13 or newer: `npm install`, then `npm test` and `npm run typecheck`.

## Where the data goes

- Recorded rides and saved plans stay on the phone.
- Location goes to the ride server only during a live group ride, and only after the rider turns sharing on. The server keeps only each rider's latest position and, while a request to regroup is open, where the captain was when asking. Both are deleted when sharing stops or the ride ends.
- When a rider leaves the route during a live group ride, the phone sends its position and direction to the route service below to get directions back.
- A connected Spotify account is used only by the phone itself. Its login stays in the phone's secure storage, and the ride never sees what someone plays.
- Looking for petrol, food and other places sends points along the route to the place search below, rounded to about a kilometer. Adding such a place to a ride sends it and the road around it to the route service.
- The group chat stays on the ride server and in the riders' phones until the ride ends.
- Place searches go to [Photon](https://photon.komoot.io), routes come from the [Valhalla server run by FOSSGIS](https://valhalla.openstreetmap.de). Both are free public services without an account, so please use them lightly. Their data is © OpenStreetMap contributors.
- Maps come from Google, which sees which parts of the map a phone loads. They need a connection: Google does not allow saving its maps for offline use. The route line, stops and recording work without one.
