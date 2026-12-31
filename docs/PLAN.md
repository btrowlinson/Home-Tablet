# Build plan

Status and remaining work, written so any session can pick it up. Decisions already made are in `README.md`.

## Done

- Front end in `web/` (plain HTML/CSS/JS, no build): energy screen, planner screen, swipe, add-appointment form, top-10 to-do list with due dates, stale/offline badge. Demo data via `?demo` or opening the file directly.
- API contract the front end expects: header comment of `web/data.js`.

## Phase 2 — backend: built, awaiting live keys

Built in `worker/` and tested against mocked FoxESS, Amber and Google responses, but not yet against the real services:
- Deploys through Cloudflare Workers Builds from this repo. There is no Cloudflare token in the dev environment, which also can't reach FoxESS, Amber or Cloudflare directly.
- Access: `ACCESS_KEY` secret. `?key=` sets a cookie; `Authorization: Bearer <key>` also works for scripts.
- A Durable Object `Hub` caches upstream data in memory and storage. TTLs: live 150 s, history 10 min, report 30 min, Amber price 4 min, Amber usage 1 h. FoxESS calls run one at a time.
- FoxESS: device SN is auto-discovered; the signature tries literal `\r\n` first, then real CR LF, and remembers which works. EV data does not come from this API (see EV charger).
- Amber: site auto-discovered. Past-day 6–9pm import and net cost come from usage (only when ≥40 intervals). Today's 6–9pm import is integrated from FoxESS 5-min grid import; today's cost is shown only if Amber has intervals for today.
- Google: OAuth via `/setup/google`. The refresh token is stored in Durable Object storage. Calendar is found by name (`HOME_CALENDAR_NAME`, "Home") and the task list by name (`TASKLIST_NAME`, "Brain"). Subtasks are hidden.
- `/setup` shows which secrets are set and runs a live check of each connection.

Still to verify with real data:
- FoxESS variable names and response shapes (from community examples).
- Whether the FoxESS daily report includes today's partial totals.
- Amber feed-in sign: we assume a negative `perKwh` means you are paid.
- EV reader against the real charger (tested only with a simulated one).

## EV charger

`ev/ev_reader.py` runs on the home WiFi (PC to test, tablet via Termux permanently), reads the A7300P1 over Modbus TCP and posts to `POST /api/ev`. `worker/ev.js` keeps the latest reading and 14 days of daily kWh in the Durable Object. Chosen over OCPP because reads work while the charger stays on FoxCloud, so FoxSwitch keeps working. No charger endpoint is known in the FoxESS Open API.

## Phase 3 — tablet (Lenovo YT-X705L, Android 10)

1. Factory reset; skip Google sign-in if possible (or sign in, then update Chrome/WebView only).
2. Developer options are enabled (on this Lenovo, tap the build number inside **About tablet → Android version**). Debloat with `tablet/debloat.ps1` (Windows) or `tablet/debloat.sh`, built from the tablet's real package list; `-Restore` / `restore` undoes it. Original note: From a computer with ADB: `adb shell pm list packages`, then `pm uninstall --user 0 <pkg>` for Lenovo and unused Google apps. Commit the list as `tablet/debloat.sh`; build it from the real package list, and keep WebView, Chrome, Settings, SystemUI and the launcher until the kiosk app is the default.
3. Install Fully Kiosk Browser (free tier is enough to start): start URL = Worker URL with the access key, start on boot, keep screen on, hide system bars, screen off 22:00–06:00 (schedule is a paid feature; otherwise use Android's own display timeout plus motion wake).
4. Developer options: animation scales 0.5× or off, "Stay awake" while charging.
5. Battery care: permanently charging an old battery risks swelling. Use a smart plug or timer to charge a few hours a day if the tablet has no charge-limit setting.

## Phase 4 — polish

Check sizes and touch targets on the real 1920×1200 screen, test swipe performance, then tune.

## Needed from Ben

See `docs/SETUP.md` for the deploy and keys. For Phase 3: a computer with a USB cable for the ADB step.
