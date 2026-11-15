// Small dependency-free SVG charts (light enough for the old tablet).
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const tip = document.getElementById('tip');
  const el = (name, attrs, parent) => {
    const n = document.createElementNS(NS, name);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  };
  const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

  function showTip(html, x, y) {
    tip.innerHTML = html; tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, x - w / 2)) + 'px';
    tip.style.top = Math.max(8, y - h - 14) + 'px';
  }
  function hideTip() { tip.hidden = true; }
  document.getElementById('pages').addEventListener('scroll', hideTip, { passive: true });

  function frame(host, yMax, pad) {
    const W = host.clientWidth, H = host.clientHeight;
    host.textContent = '';
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img' }, host);
    const step = yMax <= 4 ? 1 : yMax <= 10 ? 2 : yMax <= 30 ? 5 : yMax <= 60 ? 10 : 20;
    const top = Math.ceil(yMax / step) * step || step;
    const y = v => pad.t + (H - pad.t - pad.b) * (1 - v / top);
    for (let v = 0; v <= top; v += step) {
      el('line', { class: 'gridline', x1: pad.l, x2: W - pad.r, y1: y(v), y2: y(v) }, svg);
      el('text', { x: pad.l - 8, y: y(v) + 4, 'text-anchor': 'end' }, svg).textContent = v;
    }
    return { svg, W, H, y, top };
  }

  // points: [{t (minutes since midnight), solar, home}]
  function dayChart(host, points) {
    if (!host.clientWidth || !points.length) return;
    const pad = { l: 34, r: 12, t: 8, b: 22 };
    const max = Math.max(1, ...points.map(p => Math.max(p.solar, p.home)));
    const { svg, W, H, y } = frame(host, max, pad);
    const x = t => pad.l + (W - pad.l - pad.r) * t / 1440;
    for (let h = 0; h <= 24; h += 3)
      el('text', { x: x(h * 60), y: H - 5, 'text-anchor': h === 0 ? 'start' : h === 24 ? 'end' : 'middle' }, svg)
        .textContent = h === 0 || h === 24 ? '12am' : h === 12 ? '12pm' : h < 12 ? h + 'am' : (h - 12) + 'pm';
    const path = k => points.map((p, i) => (i ? 'L' : 'M') + x(p.t).toFixed(1) + ' ' + y(p[k]).toFixed(1)).join('');
    const last = points[points.length - 1];
    el('path', { d: path('solar') + `L${x(last.t)} ${y(0)}L${x(points[0].t)} ${y(0)}Z`, fill: css('--solar'), opacity: .14 }, svg);
    [['solar', '--solar'], ['home', '--home']].forEach(([k, c]) =>
      el('path', { d: path(k), fill: 'none', stroke: css(c), 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg));
    const cross = el('line', { y1: pad.t, y2: H - pad.b, stroke: css('--muted'), 'stroke-width': 1, visibility: 'hidden' }, svg);
    const move = e => {
      const r = host.getBoundingClientRect();
      const t = (e.clientX - r.left - pad.l) / (W - pad.l - pad.r) * 1440;
      let p = points[0];
      for (const q of points) if (Math.abs(q.t - t) < Math.abs(p.t - t)) p = q;
      cross.setAttribute('x1', x(p.t)); cross.setAttribute('x2', x(p.t)); cross.setAttribute('visibility', 'visible');
      const hh = Math.floor(p.t / 60), mm = String(p.t % 60).padStart(2, '0');
      showTip(`<div class="muted">${hh % 12 || 12}:${mm}${hh < 12 ? 'am' : 'pm'}</div>` +
        `<div><i style="background:var(--solar)"></i>Solar <b>${p.solar.toFixed(1)} kW</b></div>` +
        `<div><i style="background:var(--home)"></i>Home use <b>${p.home.toFixed(1)} kW</b></div>`, r.left + x(p.t), r.top + pad.t + 10);
    };
    const leave = () => { cross.setAttribute('visibility', 'hidden'); hideTip(); };
    svg.addEventListener('pointerdown', move); svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerleave', leave); svg.addEventListener('pointercancel', leave);
  }

  // days: [{date:'YYYY-MM-DD', solar, load}]
  function weekChart(host, days) {
    if (!host.clientWidth || !days.length) return;
    const pad = { l: 34, r: 12, t: 8, b: 22 };
    const max = Math.max(1, ...days.map(d => Math.max(d.solar, d.load)));
    const { svg, W, H, y } = frame(host, max, pad);
    const band = (W - pad.l - pad.r) / days.length;
    const bw = Math.min(26, band * 0.3);
    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const bar = (cx, v, c) => {
      const top = y(v), h = Math.max(0, y(0) - top), r = Math.min(4, h);
      el('path', { fill: css(c), d: `M${cx} ${y(0)}V${top + r}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}V${y(0)}Z` }, svg);
    };
    days.forEach((d, i) => {
      const mid = pad.l + band * (i + 0.5);
      bar(mid - bw - 1, d.solar, '--solar');
      bar(mid + 1, d.load, '--home');
      const [yy, mo, dd] = d.date.split('-').map(Number);
      const name = names[new Date(yy, mo - 1, dd).getDay()];
      el('text', { x: mid, y: H - 5, 'text-anchor': 'middle' }, svg).textContent = name;
      const hit = el('rect', { x: mid - band / 2, y: pad.t, width: band, height: H - pad.t - pad.b, fill: 'transparent' }, svg);
      const show = () => {
        const r = host.getBoundingClientRect();
        showTip(`<div class="muted">${name} ${dd}/${mo}</div>` +
          `<div><i style="background:var(--solar)"></i>Solar <b>${d.solar.toFixed(1)} kWh</b></div>` +
          `<div><i style="background:var(--home)"></i>Home use <b>${d.load.toFixed(1)} kWh</b></div>`, r.left + mid, r.top + y(Math.max(d.solar, d.load)));
      };
      hit.addEventListener('pointerdown', show); hit.addEventListener('pointerenter', show);
      hit.addEventListener('pointerleave', hideTip);
    });
  }

  window.Charts = { dayChart, weekChart, hideTip };
})();
