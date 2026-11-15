// Shell: clock, page dots, refresh timers.
(function () {
  const pages = document.getElementById('pages');
  const dots = document.querySelectorAll('.dots i');

  pages.addEventListener('scroll', () => {
    const i = Math.round(pages.scrollLeft / pages.clientWidth);
    dots.forEach((d, n) => d.classList.toggle('on', n === i));
  }, { passive: true });

  let day = '';
  function tick() {
    const now = new Date();
    const h = now.getHours(), m = String(now.getMinutes()).padStart(2, '0');
    document.getElementById('clock').textContent = `${h % 12 || 12}:${m} ${h < 12 ? 'am' : 'pm'}`;
    document.getElementById('date').textContent = now.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' });
    // roll the planner over at midnight
    if (day && day !== now.toDateString()) Planner.goto(now);
    day = now.toDateString();
  }
  tick(); setInterval(tick, 10 * 1000);

  Energy.refresh(); setInterval(Energy.refresh, CONFIG.ENERGY_REFRESH_MS);
  Planner.refresh(); setInterval(Planner.refresh, CONFIG.CALENDAR_REFRESH_MS);
  Planner.refreshTodos(); setInterval(Planner.refreshTodos, CONFIG.CALENDAR_REFRESH_MS);

  let t; window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(Energy.draw, 150); });
})();
