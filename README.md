# Home Tablet

A two-screen house dashboard for an old Lenovo Yoga Smart Tab (YT-X705L, Android 10), shown full-screen in a kiosk browser. Swipe left/right to change screens.

1. **Energy** — live solar, home, battery, grid and EV power; Amber buy/sell price; today's curve; last 7 days; today vs 7-day average.
2. **Planner** — week view, month outlook, quick add, and the top 10 items of the Google Tasks list "Brain" (tap to tick off). Appointments go to a shared Google "Home" calendar.

## Decisions

| Area | Choice |
| --- | --- |
| Tablet software | Factory reset, debloat over ADB (no root), boot into a kiosk browser |
| App | Plain HTML/CSS/JS in `web/`, no build step, no dependencies |
| Backend | Free cloud host (Cloudflare Workers) holding the FoxESS, Amber and Google credentials |
| Calendar | One shared Google "Home" calendar that both people subscribe to |
| Screen | Always plugged in, on during the day, dimmed overnight |

## Run it

- **Deploy and keys:** follow `docs/SETUP.md`. Cloudflare builds from this repo on every push.
- **Demo without keys:** open `web/index.html` directly, or add `?demo` to the address. Demo appointments and to-dos stay in that browser only.
- **Local Worker:** `npm install`, put `ACCESS_KEY=...` (plus any other secrets) in `.dev.vars`, run `npx wrangler dev`.

## Layout

- `ev/`: reads the EV charger on the home WiFi and sends it to the Worker (see `ev/README.md`).
- `web/`: the dashboard (static files served by the Worker).
- `worker/`: Cloudflare Worker. `index.js` handles access and routes; `hub.js` is a Durable Object that caches FoxESS/Amber data and holds the Google sign-in; `fox.js`, `amber.js` and `google.js` are the API clients.

## Backend contract

Documented at the top of `web/data.js`: `GET /api/energy`, `GET /api/events`, `POST /api/events`, `GET /api/todos`, `POST /api/todos/{id}/complete`.

## Phases

1. **Front end on demo data** — done.
2. **Backend** — built; waiting on deploy and keys (`docs/SETUP.md`), then a live check of the FoxESS calls.
3. **Tablet** — factory reset, ADB debloat script, kiosk browser, day/night screen schedule.
4. **Polish** — tune layout on the real screen, offline/stale-data indicators.
