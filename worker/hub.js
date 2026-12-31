// One global Durable Object: caches upstream data (FoxESS rate-limits hard) and holds the Google sign-in.
import { DurableObject } from 'cloudflare:workers';
import * as fox from './fox.js';
import * as amber from './amber.js';
import { Google } from './google.js';
import { addReading, evLive, evDay } from './ev.js';
import { localDate, localDateTime, localToMs, addDays } from './time.js';

// Cache lifetimes in seconds. FoxESS allows roughly 1,440 calls a day per inverter.
const TTL = { live: 150, hist: 600, report: 1800, price: 240, usage: 3600 };

export class Hub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.cache = {};
    this.inflight = {};
    this.errors = {};
    this.ids = {};
    this.google = null;
    ctx.blockConcurrencyWhile(async () => {
      this.cache = (await ctx.storage.get('cache')) || {};
      this.ids = (await ctx.storage.get('ids')) || {};
      this.refreshToken = await ctx.storage.get('google_refresh');
      this.ev = (await ctx.storage.get('ev')) || null;
    });
  }

  /** Cached fetch. key must match for the cached value to count (e.g. the date). */
  async part(name, key, fn) {
    const c = this.cache[name];
    if (c && c.key === key && Date.now() - c.at < TTL[name] * 1000) return c;
    if (!this.inflight[name]) {
      this.inflight[name] = (async () => {
        try {
          const data = await fn();
          this.cache[name] = { at: Date.now(), key, data };
          delete this.errors[name];
          this.dirty = true;
        } catch (e) {
          this.errors[name] = e.message;
        } finally {
          delete this.inflight[name];
        }
      })();
    }
    await this.inflight[name];
    const now = this.cache[name];
    if (now && now.key === key) return now;
    throw new Error(this.errors[name] || `${name} unavailable`);
  }

  async save() {
    if (!this.dirty) return;
    this.dirty = false;
    await this.ctx.storage.put('cache', this.cache);
  }

  async foxSn() {
    if (this.env.FOX_SN) return this.env.FOX_SN;
    if (!this.ids.foxSn) { this.ids.foxSn = await fox.deviceSn(this.env); await this.ctx.storage.put('ids', this.ids); }
    return this.ids.foxSn;
  }

  async amberSite() {
    if (this.env.AMBER_SITE_ID) return this.env.AMBER_SITE_ID;
    if (!this.ids.amberSite) { this.ids.amberSite = await amber.siteId(this.env); await this.ctx.storage.put('ids', this.ids); }
    return this.ids.amberSite;
  }

  // ---------- EV charger ----------
  async addEvReading(reading) {
    this.ev = addReading(this.ev, reading, Date.now());
    await this.ctx.storage.put('ev', this.ev);
    return { ok: true };
  }

  // ---------- energy ----------
  async energy() {
    const env = this.env, now = Date.now(), today = localDate(now);
    const settle = p => p.then(c => c.data, () => null);

    const amberTask = (async () => {
      const site = await this.amberSite();
      const [price, usage] = await Promise.all([
        settle(this.part('price', 'now', () => amber.prices(env, site))),
        settle(this.part('usage', today, () => amber.usage(env, site, addDays(today, -8), today))),
      ]);
      return { price, usage };
    })().catch(e => { this.errors.amber = e.message; return {}; });

    // FoxESS calls run one at a time: it rejects bursts.
    const sn = await this.foxSn();
    const liveC = await this.part('live', 'now', () => fox.live(env, sn));
    const hist = await settle(this.part('hist', today, () => fox.history(env, sn, today, localToMs(today), now)));
    const months = [...new Set([today.slice(0, 7), addDays(today, -7).slice(0, 7)])];
    const reports = await settle(this.part('report', today + months.join(), async () => {
      const out = {};
      for (const ym of months) out[ym] = await fox.monthReport(env, sn, +ym.slice(0, 4), +ym.slice(5, 7));
      return out;
    }));
    const { price, usage } = await amberTask;
    await this.save();

    const totalsFor = date => {
      const rep = reports && reports[date.slice(0, 7)];
      const i = Number(date.slice(8)) - 1;
      const g = k => (rep && rep[k] ? rep[k][i] || 0 : null);
      const u = usage && usage[date];
      const complete = u && u.intervals >= 40;
      return {
        solar: g('generation'), load: g('loads'), import: g('gridConsumption'), export: g('feedin'),
        charge: g('chargeEnergyToTal'), discharge: g('dischargeEnergyToTal'),
        peakImport: complete ? u.peakImport : null,
        cost: complete ? u.cost : null,
        ev: evDay(this.ev, date),
      };
    };

    // today's curve in 5-minute buckets
    const buckets = new Map();
    const add = (series, field) => {
      for (const [m, v] of (hist && hist[series]) || []) {
        const t = m - (m % 5);
        const b = buckets.get(t) || { t, solar: 0, home: 0, ns: 0, nh: 0 };
        b[field] += v; b[field === 'solar' ? 'ns' : 'nh']++;
        buckets.set(t, b);
      }
    };
    add('pvPower', 'solar'); add('loadsPower', 'home');
    const points = [...buckets.values()].sort((a, b) => a.t - b.t)
      .map(b => ({ t: b.t, solar: b.ns ? b.solar / b.ns : 0, home: b.nh ? b.home / b.nh : 0 }));

    // today's 6–9pm import from the 5-minute grid import power
    let peak = null;
    const g = hist && hist.gridConsumptionPower;
    if (g && g.length) {
      peak = 0;
      for (let i = 0; i < g.length - 1; i++) {
        const [m, v] = g[i], dt = Math.min(15, g[i + 1][0] - m);
        if (m >= 18 * 60 && m < 21 * 60 && dt > 0) peak += v * dt / 60;
      }
    }
    const todayTotals = totalsFor(today);
    todayTotals.peakImport = peak;
    const u = usage && usage[today];
    todayTotals.cost = u && u.intervals ? u.cost : null;

    const week = [];
    for (let i = 7; i >= 1; i--) { const d = addDays(today, -i); week.push({ date: d, ...totalsFor(d) }); }

    const ev = evLive(this.ev, Date.now());
    return {
      updated: new Date(liveC.at).toISOString(),
      live: { ...liveC.data, ev: ev ? ev.powerKw : null },
      ev,
      price: price || null,
      today: { points, totals: todayTotals },
      week,
      errors: { ...this.errors },
    };
  }

  // ---------- Google ----------
  g() {
    if (!this.google) this.google = new Google(this.env, this.refreshToken);
    return this.google;
  }
  async setGoogleRefreshToken(token) {
    this.refreshToken = token;
    this.google = null;
    await this.ctx.storage.put('google_refresh', token);
  }
  events(from, to) { return this.g().events(from, to); }
  addEvent(ev) { return this.g().addEvent(ev); }
  todos() { return this.g().todos(); }
  completeTodo(id) { return this.g().completeTodo(id); }

  // ---------- setup checks ----------
  async status() {
    const env = this.env;
    const check = async fn => { try { return { ok: true, detail: await fn() }; } catch (e) { return { ok: false, detail: e.message }; } };
    const foxCheck = await check(async () => {
      const sn = await this.foxSn();
      const l = (await this.part('live', 'now', () => fox.live(env, sn))).data;
      return `Inverter ${sn}: solar ${l.solar.toFixed(2)} kW, home ${l.home.toFixed(2)} kW, battery ${l.soc}%`;
    });
    const amberCheck = await check(async () => {
      const site = await this.amberSite();
      const p = (await this.part('price', 'now', () => amber.prices(env, site))).data;
      return `Site ${site}: buy ${p.buy == null ? '–' : p.buy.toFixed(1)} c/kWh, sell ${p.sell == null ? '–' : p.sell.toFixed(1)} c/kWh`;
    });
    const g = this.g();
    const calCheck = await check(async () => { await g.calendar(); return `Calendar "${env.HOME_CALENDAR_NAME}" found`; });
    const taskCheck = await check(async () => { const t = await g.todos(); return `List "${env.TASKLIST_NAME}" found: ${t.length} open items`; });
    const ev = evLive(this.ev, Date.now());
    const evCheck = !ev ? { ok: false, detail: 'No readings yet. Set up the reader: see ev/README.md.' }
      : { ok: ev.fresh, detail: `${ev.fresh ? '' : 'Readings have stopped. '}Last reading ${localDateTime(this.ev.at).replace('T', ' ')}: ${ev.status}, ${this.ev.powerKw.toFixed(1)} kW` };
    await this.save();
    return {
      ev: evCheck,
      secrets: Object.fromEntries(['ACCESS_KEY', 'FOX_API_KEY', 'AMBER_TOKEN', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']
        .map(k => [k, !!env[k]])),
      googleConnected: !!this.refreshToken,
      fox: foxCheck, amber: amberCheck, calendar: calCheck, tasks: taskCheck,
    };
  }
}
