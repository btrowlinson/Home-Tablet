// Screen 1: home energy.
(function () {
  const $ = id => document.getElementById(id);
  let last = null, failing = false;
  const kw = v => Math.abs(v) < 0.05 ? '0.0' : Math.abs(v).toFixed(1);

  function tile(name, colour, value, sub, extra) {
    return `<div class="tile"><div class="name"><i style="background:var(${colour})"></i>${name}</div>` +
      `<div class="val">${value}${value === '–' ? '' : '<small>kW</small>'}</div><div class="sub">${sub}</div>${extra || ''}</div>`;
  }

  const num = (v, dp) => v == null || isNaN(v) ? '–' : v.toFixed(dp);

  const EV_TEXT = { idle: 'Not plugged in', connected: 'Plugged in, waiting', starting: 'Starting', charging: 'Charging',
    paused: 'Paused', finished: 'Finished', fault: 'Fault', locked: 'Locked', switching: 'Switching' };
  function evText(ev) {
    if (!ev) return 'No data yet';
    if (!ev.fresh) return 'No reading since ' + new Date(ev.at).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
    const session = ev.sessionKwh != null && ['charging', 'paused', 'finished'].includes(ev.status) ? ` · ${ev.sessionKwh.toFixed(1)} kWh` : '';
    return (EV_TEXT[ev.status] || 'Unknown') + session;
  }

  function render(d) {
    last = d;
    const l = d.live, idle = v => Math.abs(v) < 0.05;
    $('buy').textContent = d.price ? num(d.price.buy, 1) : '–';
    $('sell').textContent = d.price ? num(d.price.sell, 1) : '–';
    $('tiles').innerHTML =
      tile('Solar', '--solar', kw(l.solar), idle(l.solar) ? 'Not producing' : 'Producing') +
      tile('Home', '--home', kw(l.home), 'Using now') +
      tile('Battery', '--battery', kw(l.battery),
        `${l.soc}% · ${idle(l.battery) ? 'Idle' : l.battery > 0 ? 'Charging' : 'Discharging'}`,
        `<div class="meter"><b style="width:${l.soc}%"></b></div>`) +
      tile('Grid', '--grid', kw(l.grid), idle(l.grid) ? 'No flow' : l.grid > 0 ? 'Importing' : 'Exporting') +
      tile('EV charger', '--ev', l.ev == null ? '–' : kw(l.ev), evText(d.ev));

    const t = d.today.totals;
    // averages skip days with no value
    const avgOf = (fn) => {
      const vals = d.week.map(fn).filter(v => v != null && !isNaN(v));
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    };
    const avg = k => avgOf(x => x[k]);
    const self = x => x.load > 0 && x.import != null ? Math.max(0, Math.min(100, (1 - x.import / x.load) * 100)) : null;
    const money = v => v == null ? '–' : (v < 0 ? '−$' : '$') + Math.abs(v).toFixed(2);
    const unit = (v, u) => v == null || isNaN(v) ? '' : `<small>${u}</small>`;
    const row = (name, a, b, u, dp) => `<tr><td>${name}</td><td class="today">${num(a, dp)}${unit(a, u)}</td><td>${num(b, dp)}${unit(b, u)}</td></tr>`;
    const rows = [
      row('Solar generated', t.solar, avg('solar'), 'kWh', 1),
      row('Home use', t.load, avg('load'), 'kWh', 1),
      row('Grid import', t.import, avg('import'), 'kWh', 1),
      row('Grid export', t.export, avg('export'), 'kWh', 1),
      row('6–9pm import', t.peakImport, avg('peakImport'), 'kWh', 1),
      row('EV charging', t.ev, avg('ev'), 'kWh', 1),
      row('Battery charged', t.charge, avg('charge'), 'kWh', 1),
      row('Battery discharged', t.discharge, avg('discharge'), 'kWh', 1),
      row('Self-sufficiency', self(t), avgOf(self), '%', 0),
      `<tr><td>Net energy cost</td><td class="today">${money(t.cost)}</td><td>${money(avg('cost'))}</td></tr>`,
    ];
    $('totals').innerHTML = '<thead><tr><th></th><th>Today so far</th><th>7-day avg</th></tr></thead><tbody>' + rows.join('') + '</tbody>';
    badge();
    draw();
  }

  // Badge: demo mode, or how old the data is when it stops updating.
  function badge() {
    const el = $('demoBadge');
    if (Data.demo) { el.textContent = 'Demo data'; el.hidden = false; return; }
    const age = last ? Date.now() - Date.parse(last.updated) : Infinity;
    if (!last) { el.textContent = failing ? 'Offline' : 'Loading…'; el.hidden = false; return; }
    if (age > CONFIG.STALE_AFTER_MS || failing) {
      const mins = Math.round(age / 60000);
      el.textContent = (failing ? 'Offline · ' : '') + (mins >= 120 ? `data ${Math.round(mins / 60)} h old` : `data ${mins} min old`);
      el.hidden = false;
    } else el.hidden = true;
  }

  function draw() {
    if (!last) return;
    Charts.dayChart($('dayChart'), last.today.points);
    Charts.weekChart($('weekChart'), last.week);
  }

  function refresh() {
    Data.energy().then(d => { failing = false; render(d); })
      .catch(() => { failing = true; badge(); /* keep the last good reading on screen */ });
  }

  window.Energy = { refresh, draw };
})();
