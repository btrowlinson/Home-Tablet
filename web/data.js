// Data layer. Talks to the Worker API, or serves demo data when CONFIG.DEMO is true.
//
// Backend contract:
//   GET  /api/energy  -> { updated, live:{solar,home,battery,soc,grid,ev}, price:{buy,sell},
//                          today:{points:[{t,solar,home}], totals:{...}}, week:[{date, ...totals}] }
//        ev: {fresh, status, powerKw, sessionKwh (may be null), at} or null (no charger readings yet).
//        live.ev and any total may be null when unknown. errors: {part: message}.
//        Powers in kW. battery: + charging / - discharging. grid: + importing / - exporting.
//        t = minutes since local midnight. totals: solar, load, ev, import, export, charge,
//        discharge, peakImport (kWh, grid import 6–9pm), cost ($, import cost minus export credit).
//   GET  /api/events?from=YYYY-MM-DD&to=YYYY-MM-DD -> [{id,title,start,end,allDay}]
//        start/end: ISO local datetime, or YYYY-MM-DD when allDay (end exclusive).
//   POST /api/events  {title,start,end,allDay} -> created event
//   GET  /api/todos   -> [{id,title,due?}] open items of the Google Tasks list "Brain", in list order
//   POST /api/todos/{id}/complete -> {}
(function () {
  const base = (window.CONFIG.API_BASE || '').replace(/\/$/, '');
  const demo = !!window.CONFIG.DEMO;

  async function api(path, opts) {
    const r = await fetch(base + path, Object.assign({ credentials: 'same-origin' }, opts));
    if (!r.ok) {
      const body = await r.json().catch(() => ({}));
      throw new Error(body.error || 'Server error ' + r.status);
    }
    return r.json();
  }

  // ---------- demo energy ----------
  function noise(i) { const x = Math.sin(i * 12.9898) * 43758.5453; return x - Math.floor(x); }
  const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

  function simulateDay(seed, uptoMin) {
    const cloud = 0.55 + 0.45 * noise(seed);          // day-level sunniness
    const CAP = 41.76, MIN = 0.10;
    let soc = 0.35 + 0.2 * noise(seed + 1);
    const points = [];
    const tot = { solar: 0, load: 0, ev: 0, import: 0, export: 0, charge: 0, discharge: 0, peakImport: 0, cost: 0 };
    let live = null;
    for (let t = 0; t <= uptoMin; t += 5) {
      const h = t / 60;
      // west-heavy array: sunrise ~6, peak ~14:30, sunset ~20
      let solar = 0;
      if (h > 6 && h < 20) {
        const x = (h - 6) / 14;
        solar = 8.2 * cloud * Math.pow(Math.sin(Math.PI * Math.pow(x, 0.85)), 1.6) * (0.9 + 0.1 * noise(seed * 7 + t));
      }
      let home = 0.35 + 0.15 * noise(seed * 3 + t);
      if (h >= 6.5 && h < 8.5) home += 1.1;                       // breakfast
      if (h >= 10 && h < 13) home += 1.0;                         // hot water heat pump
      if (h >= 11.5 && h < 13.5) home += 0.9 * noise(seed + 5);   // delayed appliances
      if (h >= 18 && h < 19.5) home += 2.2;                       // induction cooking
      if (h >= 19.5 && h < 22.5) home += 0.6;
      const ev = (seed % 2 === 0 && h >= 12 && h < 14.5) ? 6.5 : 0;
      const load = home + ev;
      let net = solar - load, battery = 0, grid = 0;
      const e = 5 / 60;
      if (net > 0) {
        battery = Math.min(net, 10, (1 - soc) * CAP / e);
        grid = -Math.min(net - battery, 5);                        // 5 kW export limit
      } else {
        battery = -Math.min(-net, 10, Math.max(0, (soc - MIN) * CAP / e));
        grid = -net + battery;
      }
      soc += battery * e / CAP;
      const price = h >= 16 && h < 21 ? 38 : h >= 11 && h < 16 ? 6 : 22;
      tot.solar += solar * e; tot.load += load * e; tot.ev += ev * e;
      if (grid > 0) { tot.import += grid * e; tot.cost += grid * e * price / 100; if (h >= 18 && h < 21) tot.peakImport += grid * e; }
      else { tot.export += -grid * e; tot.cost -= -grid * e * (h >= 16 && h < 21 ? 12 : 1) / 100; }
      if (battery > 0) tot.charge += battery * e; else tot.discharge += -battery * e;
      points.push({ t, solar, home: load });
      live = { solar, home, battery, soc: Math.round(soc * 100), grid, ev };
    }
    return { points, totals: tot, live };
  }

  function demoEnergy() {
    const now = new Date();
    const dayNum = Math.floor(now.getTime() / 864e5);
    const mins = now.getHours() * 60 + now.getMinutes();
    const today = simulateDay(dayNum, mins);
    const week = [];
    for (let i = 7; i >= 1; i--) {
      const d = new Date(now); d.setDate(d.getDate() - i);
      week.push(Object.assign({ date: ymd(d) }, simulateDay(dayNum - i, 1435).totals));
    }
    const h = now.getHours();
    return {
      demo: true, updated: now.toISOString(), live: today.live,
      ev: { fresh: true, status: today.live.ev ? 'charging' : today.totals.ev ? 'finished' : 'idle', powerKw: today.live.ev, sessionKwh: today.totals.ev, at: now.toISOString() },
      price: { buy: h >= 16 && h < 21 ? 38.4 : h >= 11 && h < 16 ? 5.9 : 21.7, sell: h >= 16 && h < 21 ? 12.1 : h >= 11 && h < 16 ? -1.2 : 4.3 },
      today: { points: today.points, totals: today.totals }, week,
    };
  }

  // ---------- demo calendar (kept in localStorage) ----------
  const KEY = 'demoEvents';
  function demoEvents() {
    let list;
    try { list = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* storage unavailable */ }
    if (!list) {
      const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
      list = [
        { id: 'd1', title: 'Bins out (recycling)', start: day(0), end: day(1), allDay: true },
        { id: 'd2', title: 'Dentist', start: day(1) + 'T09:30', end: day(1) + 'T10:15' },
        { id: 'd3', title: 'Dinner with Sam & Jo', start: day(2) + 'T18:30', end: day(2) + 'T21:00' },
        { id: 'd4', title: 'Car service', start: day(4) + 'T08:00', end: day(4) + 'T09:00' },
        { id: 'd5', title: 'Felicity away', start: day(9), end: day(12), allDay: true },
      ];
    }
    return list;
  }
  function saveDemo(list) { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { /* ignore */ } }

  // ---------- demo to-dos ----------
  const TKEY = 'demoTodos';
  function demoTodos() {
    let list;
    try { list = JSON.parse(localStorage.getItem(TKEY)); } catch (e) { /* storage unavailable */ }
    return list || ['Book car service', 'Call SunCurrent about export limit', 'Pair EV charger to WiFi', 'Renew home insurance',
      'Fix side gate latch', 'Order heat pump filter', 'Get ZeroHero quote', 'Clean gutters', 'Passport photos',
      'Return library books', 'Sort garage shelves', 'Plan Christmas lunch'].map((title, i) => ({ id: 't' + i, title, due: i === 3 ? ymd(new Date(Date.now() + 864e5 * 15)) : null }));
  }

  window.Data = {
    demo, ymd,
    energy: () => demo ? Promise.resolve(demoEnergy()) : api('/api/energy'),
    events: (from, to) => demo
      ? Promise.resolve(demoEvents().filter(e => e.start.slice(0, 10) < to && e.end.slice(0, 10) >= from))
      : api('/api/events?from=' + from + '&to=' + to),
    addEvent: ev => {
      if (!demo) return api('/api/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ev) });
      const list = demoEvents(); ev.id = 'd' + Date.now(); list.push(ev); saveDemo(list);
      return Promise.resolve(ev);
    },
    todos: () => demo ? Promise.resolve(demoTodos()) : api('/api/todos'),
    completeTodo: id => {
      if (!demo) return api('/api/todos/' + encodeURIComponent(id) + '/complete', { method: 'POST' });
      try { localStorage.setItem(TKEY, JSON.stringify(demoTodos().filter(t => t.id !== id))); } catch (e) { /* ignore */ }
      return Promise.resolve({});
    },
  };
})();
