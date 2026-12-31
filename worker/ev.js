// EV charger readings, pushed by ev/ev_reader.py from the home network.
import { localDate, addDays } from './time.js';

export const EV_STATUS = ['idle', 'connected', 'starting', 'charging', 'paused', 'finished', 'fault', 'reserved', 'locked', 'switching'];
const FRESH_MS = 5 * 60 * 1000;
const KEEP_DAYS = 14;
const MAX_KW = 8; // 7.3 kW charger, with some margin

/** Validate a reading from the network. Returns a clean object, or null. */
export function parseReading(b) {
  const num = (v, max) => typeof v === 'number' && v >= 0 && v <= max;
  if (!b || !EV_STATUS.includes(b.status) || !num(b.powerKw, 50) || !num(b.totalKwh, 1e8)) return null;
  return { status: b.status, powerKw: b.powerKw, totalKwh: b.totalKwh };
}

/**
 * Fold a reading into the stored state. Daily kWh comes from the charger's lifetime meter, so
 * energy used while the reader was offline still counts (towards the day it came back).
 */
export function addReading(prev, reading, now) {
  const today = localDate(now), oldest = addDays(today, -KEEP_DAYS), days = {};
  for (const [d, kwh] of Object.entries((prev && prev.days) || {})) if (d >= oldest) days[d] = kwh;
  // The meter can drop after a charger restart: carry on from the new value. A jump bigger than
  // the charger could deliver in the time since the last reading is a glitch, so ignore it.
  const delta = prev ? reading.totalKwh - prev.totalKwh : 0;
  const possible = prev ? MAX_KW * (now - prev.at) / 3600e3 + 0.2 : 0;
  const used = delta > 0 && delta <= possible ? delta : 0;
  days[today] = (days[today] || 0) + used;
  // A session starts from the meter value last seen while unplugged. Unknown (null) if the
  // reader first started part-way through one.
  const base = reading.status === 'idle' ? reading.totalKwh : prev && prev.sessionBase != null && reading.totalKwh >= prev.sessionBase ? prev.sessionBase : null;
  return { ...reading, sessionBase: base, at: now, since: (prev && prev.since) || today, days };
}

/** What the dashboard shows. powerKw is null once readings stop arriving. */
export function evLive(s, now) {
  if (!s) return null;
  const fresh = now - s.at < FRESH_MS;
  return { fresh, status: s.status, powerKw: fresh ? s.powerKw : null, sessionKwh: s.sessionBase == null ? null : s.totalKwh - s.sessionBase, at: new Date(s.at).toISOString() };
}

/** kWh for a day: null before logging began, 0 for a logged day without charging. */
export function evDay(s, date) {
  if (!s || date < s.since) return null;
  return s.days[date] || 0;
}
