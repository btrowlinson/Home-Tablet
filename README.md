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

Open `web/index.html` in a browser, or serve the folder:

```
npx serve web
```

With `API_BASE` empty in `web/config.js` the app runs on built-in demo data (the "Demo data" badge shows). Demo appointments are kept in the browser only.

## Backend contract

Documented at the top of `web/data.js`: `GET /api/energy`, `GET /api/events`, `POST /api/events`, `GET /api/todos`, `POST /api/todos/{id}/complete`.

## Phases

1. **Front end on demo data** — done.
2. **Backend** — Cloudflare Worker: FoxESS Open API (real-time + daily report, cached, polled lightly), Amber prices and usage, Google Calendar read/write.
3. **Tablet** — factory reset, ADB debloat script, kiosk browser, day/night screen schedule.
4. **Polish** — tune layout on the real screen, offline/stale-data indicators.
