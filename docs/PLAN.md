# Build plan

Status and remaining work, written so any session can pick it up. Decisions already made are in `README.md`.

## Done

- Front end in `web/` (plain HTML/CSS/JS, no build): energy screen, planner screen, swipe, add-appointment form, top-10 to-do list. Runs on demo data while `CONFIG.API_BASE` is empty.
- API contract the front end expects: header comment of `web/data.js`.

## Phase 2 — backend (Cloudflare Worker)

Create `worker/` (TypeScript, `wrangler.toml`). Serve `web/` as static assets from the same Worker so the tablet loads one URL and there is no CORS. Because the API is then same-origin, change demo detection in `web/config.js` / `web/data.js` from "API_BASE is empty" to an explicit `DEMO: true|false` flag.

Secrets (set with `wrangler secret put`, never committed):
`FOX_API_KEY`, `FOX_SN` (inverter 60KB103061BB022), `AMBER_TOKEN`, `AMBER_SITE_ID`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `HOME_CALENDAR_ID`, `TASKLIST_ID`, `ACCESS_KEY`.

Access control: the URL is public, so require `ACCESS_KEY` (query string on first load, then stored in a cookie) on every `/api/*` request and on the page itself.

### GET /api/energy
- **FoxESS Open API** (`https://www.foxesscloud.com`). Headers `token`, `timestamp` (ms), `signature`, `lang: en`. Signature = MD5 of `path + "\r\n" + token + "\r\n" + timestamp`; the official docs use the literal four characters backslash-r-backslash-n, not CR LF. Try literal first, and confirm against a live call.
  - Live: `POST /op/v0/device/real/query` `{sn, variables}` → `pvPower`, `loadsPower`, `SoC`, `gridConsumptionPower`, `feedinPower`, `batChargePower`, `batDischargePower`. Variable names are from community examples and untested on this system.
  - Today's curve: `POST /op/v0/device/history/query` (5-min points) for `pvPower`, `loadsPower`.
  - Daily totals: `POST /op/v0/device/report/query` `{sn, year, month, day, dimension:"month", variables:[generation, loads, gridConsumption, feedin, chargeEnergyToTal, dischargeEnergyToTal]}`.
  - FoxESS rejects rapid calls. Cache in Workers KV: live 60 s, history 5 min, report 30 min. Serve the cached value on upstream failure and include `updated` so the page can show staleness.
- **Amber** (`https://api.amber.com.au/v1`, `Authorization: Bearer`). `GET /sites/{id}/prices/current` → `general` perKwh = buy, `feedIn` perKwh = sell (sign: feed-in perKwh is negative when you are paid; flip it for display). `GET /sites/{id}/usage?startDate&endDate` (30-min intervals, cost in cents) → 6–9pm import kWh (`general` channel, local start time 18:00–20:30) and net cost (general cost + feedIn cost) per day. Usage lags a day or two; for today fall back to FoxESS import × price or show a dash.
- EV charger power: unknown whether the Open API exposes it. Return `ev: null` until confirmed and have the tile show "No data".
- Known data fault: FoxCloud showed home load 37 W and zero daily totals on 13 Nov 2026 (CT/meter assignment). Numbers will be wrong until the installer fixes it.

### Calendar and tasks (Google, Ben's account)
One OAuth client (type "Web application" or "Desktop"), one-off consent by Ben, store the refresh token. Scopes: `https://www.googleapis.com/auth/calendar.events`, `https://www.googleapis.com/auth/tasks`. Publish the OAuth consent screen to "In production" (unverified is fine for personal use); in "Testing" the refresh token expires after 7 days.
- `GET /api/events?from&to` → Calendar API `events.list` on `HOME_CALENDAR_ID` (`singleEvents=true`, `timeZone=Australia/Melbourne`). Map to `{id,title,start,end,allDay}`; timed values as local `YYYY-MM-DDTHH:MM`.
- `POST /api/events` → `events.insert` with `timeZone: "Australia/Melbourne"`.
- `GET /api/todos` → Tasks API `tasks.list` on the list named **Brain** (`showCompleted=false`), sorted by `position`, mapped to `{id,title,due}`.
- `POST /api/todos/{id}/complete` → `tasks.patch` `{status:"completed"}`.
- The "Home" calendar is created by Ben and shared with Felicity with edit rights. Google Tasks lists cannot be shared, so the to-do list is visible to Felicity only on the tablet.

### Front-end follow-ups
- Show the due date on to-do items that have one.
- Stale-data indicator when `updated` is older than 10 minutes.
- EV tile "No data" state.

## Phase 3 — tablet (Lenovo YT-X705L, Android 10)

1. Factory reset; skip Google sign-in if possible (or sign in, then update Chrome/WebView only).
2. Enable Developer options → USB debugging. From a computer with ADB: `adb shell pm list packages`, then `pm uninstall --user 0 <pkg>` for Lenovo and unused Google apps. Commit the list as `tablet/debloat.sh`; build it from the real package list, and keep WebView, Chrome, Settings, SystemUI and the launcher until the kiosk app is the default.
3. Install Fully Kiosk Browser (free tier is enough to start): start URL = Worker URL with the access key, start on boot, keep screen on, hide system bars, screen off 22:00–06:00 (schedule is a paid feature; otherwise use Android's own display timeout plus motion wake).
4. Developer options: animation scales 0.5× or off, "Stay awake" while charging.
5. Battery care: permanently charging an old battery risks swelling. Use a smart plug or timer to charge a few hours a day if the tablet has no charge-limit setting.

## Phase 4 — polish

Check sizes and touch targets on the real 1920×1200 screen, test swipe performance, then tune.

## Needed from Ben

- Cloudflare account (free).
- FoxESS API key (FoxCloud → Profile → API Management).
- Amber token (app.amber.com.au/developers).
- Google Cloud project with Calendar API and Tasks API enabled, and an OAuth client.
- A "Home" Google calendar shared with Felicity.
- A computer with a USB cable for the ADB step.
