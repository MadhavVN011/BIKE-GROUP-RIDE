# Ride server

Connects the phones in a group ride. It runs on Cloudflare's free plan, with one small database per ride.

You need Node 22.19 or newer. Run everything below in this folder, starting with `npm install`.

The app reads the server address from `EXPO_PUBLIC_RIDE_SERVER` in `bike-ride-app/.env.local`. Build the app again after changing it.

## Try it on your Wi-Fi

1. Put `CAPTAIN_CODE=...` in a file called `.dev.vars`, then `npm run dev`
2. Find your computer's address with `hostname -I`, for example `192.168.1.20`.
3. Open `http://192.168.1.20:8787` in the phone's browser. It should say that the server is running. If not, allow port 8787 in the computer's firewall.
4. Set `EXPO_PUBLIC_RIDE_SERVER=http://192.168.1.20:8787` and build the app. Plain `http` is allowed only in builds made with such an address, and only works on this Wi-Fi.

## Put it online

1. `npx wrangler login` opens the browser to sign in to a free Cloudflare account.
2. `npx wrangler secret put CAPTAIN_CODE` asks for the code the captain signs in with. Use at least 12 random letters and numbers, and keep it to yourself: it decides who can use the app. Without it, nobody can sign in. Setting a new one signs the captain's phones out.
3. `npm run deploy` prints the address, such as `https://bike-ride-group.<your-name>.workers.dev`. The first time, it asks you to choose that name.
4. Set `EXPO_PUBLIC_RIDE_SERVER` to that address.

Run `npm run deploy` again after changing the server. Phones reconnect by themselves.

## Ride with simulated friends

Create a ride in the app, then add three simulated riders to it:

```
SIGN_IN_CODE=<captain's code> npm run simulate -- <server address> <CODE> 3
```

They ride near the captain once the captain starts the ride and shares a location. Otherwise they ride along the route. Press Ctrl+C to make them leave.

## What is kept, and for how long

| What | Kept |
| --- | --- |
| Ride plan, and riders' names, colors and phone numbers | Until 24 hours after the ride ends |
| Each rider's latest position | Only while the ride is live and that rider is sharing. There is no history. |
| Statuses, such as "Need help" | Until cleared, or the ride ends |
| A request to regroup, and where the captain was when asking | Until the captain says everyone is there, or the ride ends. The place is also deleted when the captain stops sharing or leaves. |
| A Spotify Jam link, and who shared it | Until they or the captain stop sharing it, they leave, or the ride ends |
| Partners' names, whether they are cut off, when they last used the app, and the codes of their latest rides | Until the captain removes them |
| Chat messages, the newest 100 | Until the ride ends |
| Voice clips | Never. They go straight to the other phones. |

- A live ride ends by itself after 24 hours.
- A ride that never starts is deleted 30 days after the meeting time, or 30 days after it was created if it has none. Changing the plan gives it at least 30 more days.
- A rider who leaves is deleted at once. When everyone has left, so is the ride.
- Only a fingerprint of each sign-in code and of each phone's secret key is kept, not the code or key.
- Signing in to Spotify comes back through `/spotify`, which passes the answer to the app and keeps nothing. The app talks to Spotify itself.
- The server does not log names, phone numbers, positions or keys, and request logs are off.
- Cloudflare can restore a database to any point in the past 30 days. Only the owner of the Cloudflare account could do that, and it would take extra code.

Anyone with a ride's code can see its name, captain, route's start and end, meeting time and place on the invite page. Joining also needs a sign-in.

## Free plan

A ride with 10 phones for 5 hours uses less than half of each daily allowance. If an allowance runs out, rides stop working until 00:00 UTC (5:30 am in India). Nothing is charged.

## Check changes

`npm test` runs the real server locally with several connected phones. `npm run typecheck` checks the types.
