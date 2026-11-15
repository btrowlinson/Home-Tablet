// Screen 1: home energy.
(function () {
  const $ = id => document.getElementById(id);
  let last = null;
  const kw = v => Math.abs(v) < 0.05 ? '0.0' : Math.abs(v).toFixed(1);

  function tile(name, colour, value, sub, extra) {
    return `<div class="tile"><div class="name"><i style="background:var(${colour})"></i>${name}</div>` +
      `<div class="val">${value}<small>kW</small></div><div class="sub">${sub}</div>${extra || ''}</div>`;
  }

  function render(d) {
    last = d;
    const l = d.live, idle = v => Math.abs(v) < 0.05;
    $('demoBadge').hidden = !d.demo;
    $('buy').textContent = d.price.buy.toFixed(1);
    $('sell').textContent = d.price.sell.toFixed(1);
    $('tiles').innerHTML =
      tile('Solar', '--solar', kw(l.solar), idle(l.solar) ? 'Not producing' : 'Producing') +
      tile('Home', '--home', kw(l.home), 'Using now') +
      tile('Battery', '--battery', kw(l.battery),
        `${l.soc}% · ${idle(l.battery) ? 'Idle' : l.battery > 0 ? 'Charging' : 'Discharging'}`,
        `<div class="meter"><b style="width:${l.soc}%"></b></div>`) +
      tile('Grid', '--grid', kw(l.grid), idle(l.grid) ? 'No flow' : l.grid > 0 ? 'Importing' : 'Exporting') +
      tile('EV charger', '--ev', kw(l.ev), idle(l.ev) ? 'Not charging' : 'Charging');

    const t = d.today.totals, n = d.week.length || 1;
    const avg = k => d.week.reduce((s, x) => s + x[k], 0) / n;
    const self = x => x.load > 0 ? Math.max(0, Math.min(100, (1 - x.import / x.load) * 100)) : 0;
    const avgSelf = d.week.reduce((s, x) => s + self(x), 0) / n;
    const money = v => (v < 0 ? '−$' : '$') + Math.abs(v).toFixed(2);
    const rows = [
      ['Solar generated', t.solar, avg('solar'), 'kWh'],
      ['Home use', t.load, avg('load'), 'kWh'],
      ['Grid import', t.import, avg('import'), 'kWh'],
      ['Grid export', t.export, avg('export'), 'kWh'],
      ['4–9pm import', t.peakImport, avg('peakImport'), 'kWh'],
      ['Battery charged', t.charge, avg('charge'), 'kWh'],
      ['Battery discharged', t.discharge, avg('discharge'), 'kWh'],
    ].map(r => `<tr><td>${r[0]}</td><td class="today">${r[1].toFixed(1)}<small>${r[3]}</small></td><td>${r[2].toFixed(1)}<small>${r[3]}</small></td></tr>`);
    rows.push(`<tr><td>Self-sufficiency</td><td class="today">${self(t).toFixed(0)}<small>%</small></td><td>${avgSelf.toFixed(0)}<small>%</small></td></tr>`);
    rows.push(`<tr><td>Net energy cost</td><td class="today">${money(t.cost)}</td><td>${money(avg('cost'))}</td></tr>`);
    $('totals').innerHTML = '<thead><tr><th></th><th>Today so far</th><th>7-day avg</th></tr></thead><tbody>' + rows.join('') + '</tbody>';
    draw();
  }

  function draw() {
    if (!last) return;
    Charts.dayChart($('dayChart'), last.today.points);
    Charts.weekChart($('weekChart'), last.week);
  }

  function refresh() {
    Data.energy().then(render).catch(() => { /* keep the last good reading on screen */ });
  }

  window.Energy = { refresh, draw };
})();
