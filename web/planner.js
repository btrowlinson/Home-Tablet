// Screen 2: week planner with a month outlook and quick add.
(function () {
  const $ = id => document.getElementById(id);
  const ymd = Data.ymd;
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const monday = d => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); return addDays(x, -((x.getDay() + 6) % 7)); };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const time = iso => { const [h, m] = iso.slice(11, 16).split(':').map(Number); return (h % 12 || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? 'am' : 'pm'); };

  let weekStart = monday(new Date());
  let monthStart = new Date(weekStart.getFullYear(), weekStart.getMonth(), 1);
  let events = [];

  // does the event fall on this YYYY-MM-DD?
  const onDay = (e, day) => e.allDay ? e.start <= day && day < e.end : e.start.slice(0, 10) <= day && day <= e.end.slice(0, 10);
  const sortKey = e => (e.allDay ? '0' : '1') + e.start;

  function render() {
    const today = ymd(new Date());
    const end = addDays(weekStart, 6);
    $('weekTitle').textContent = weekStart.getMonth() === end.getMonth()
      ? `${weekStart.getDate()} – ${end.getDate()} ${MONTHS[end.getMonth()]}`
      : `${weekStart.getDate()} ${MONTHS[weekStart.getMonth()].slice(0, 3)} – ${end.getDate()} ${MONTHS[end.getMonth()].slice(0, 3)}`;
    $('weekSub').textContent = ymd(monday(new Date())) === ymd(weekStart) ? 'This week' : String(end.getFullYear());

    $('week').innerHTML = DAYS.map((name, i) => {
      const d = addDays(weekStart, i), key = ymd(d);
      const list = events.filter(e => onDay(e, key)).sort((a, b) => sortKey(a) < sortKey(b) ? -1 : 1);
      return `<div class="day${key === today ? ' today' : key < today ? ' past' : ''}" data-date="${key}">` +
        `<div class="day-head"><b>${d.getDate()}</b><span>${name}</span></div>` +
        list.map(e => e.allDay ? `<div class="ev allday">${esc(e.title)}</div>`
          : `<div class="ev"><time>${e.start.slice(0, 10) === key ? time(e.start) : 'cont.'}</time>${esc(e.title)}</div>`).join('') +
        '</div>';
    }).join('');

    // month outlook
    $('monthTitle').textContent = `${MONTHS[monthStart.getMonth()]} ${monthStart.getFullYear()}`;
    const first = monday(monthStart), wkKey = ymd(weekStart), wkEnd = ymd(end);
    let html = DAYS.map(n => `<span>${n[0]}</span>`).join('');
    for (let i = 0; i < 42; i++) {
      const d = addDays(first, i), key = ymd(d);
      const cls = [d.getMonth() !== monthStart.getMonth() && 'other', key >= wkKey && key <= wkEnd && 'inweek',
        key === today && 'today', events.some(e => onDay(e, key)) && 'has'].filter(Boolean).join(' ');
      html += `<button class="${cls}" data-date="${key}">${d.getDate()}</button>`;
    }
    $('month').innerHTML = html;
  }

  function refresh() {
    // one fetch covers the visible week, the visible month grid and "coming up"
    const starts = [monday(monthStart), weekStart, monday(new Date())];
    const from = new Date(Math.min(...starts)), to = addDays(new Date(Math.max(...starts)), 63);
    return Data.events(ymd(from), ymd(to)).then(list => { events = list; render(); }).catch(render);
  }

  function goto(date) {
    weekStart = monday(date);
    monthStart = new Date(date.getFullYear(), date.getMonth(), 1);
    refresh();
  }

  $('prevWeek').onclick = () => goto(addDays(weekStart, -7));
  $('nextWeek').onclick = () => goto(addDays(weekStart, 7));
  $('thisWeek').onclick = () => goto(new Date());
  $('prevMonth').onclick = () => { monthStart = new Date(monthStart.getFullYear(), monthStart.getMonth() - 1, 1); refresh(); };
  $('nextMonth').onclick = () => { monthStart = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 1); refresh(); };
  $('month').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const [y, m, d] = b.dataset.date.split('-').map(Number); goto(new Date(y, m - 1, d));
  };

  // ---- add appointment ----
  const dlg = $('addDialog');
  function openAdd(date) {
    $('addForm').reset();
    $('fDate').value = date || ymd(new Date());
    $('timeRow').hidden = false; $('fError').hidden = true;
    dlg.showModal(); $('fTitle').focus();
  }
  $('addBtn').onclick = () => openAdd();
  $('week').onclick = e => { const d = e.target.closest('.day'); if (d) openAdd(d.dataset.date); };
  $('fCancel').onclick = () => dlg.close();
  $('fAllDay').onchange = e => { $('timeRow').hidden = e.target.checked; };
  $('addForm').onsubmit = e => {
    e.preventDefault();
    const date = $('fDate').value, allDay = $('fAllDay').checked, err = $('fError');
    const [y, m, d] = date.split('-').map(Number);
    const ev = { title: $('fTitle').value.trim(), allDay };
    if (allDay) { ev.start = date; ev.end = ymd(new Date(y, m - 1, d + 1)); }
    else {
      const s = $('fStart').value, f = $('fEnd').value;
      if (!s || !f || f <= s) { err.textContent = 'The end time needs to be after the start time.'; err.hidden = false; return; }
      ev.start = date + 'T' + s; ev.end = date + 'T' + f;
    }
    Data.addEvent(ev).then(() => { dlg.close(); goto(new Date(y, m - 1, d)); })
      .catch(() => { err.textContent = "Couldn't save the appointment. Check the connection and try again."; err.hidden = false; });
  };

  // ---- to-do list: top 10 open items; tap to tick off, tap again within 4s to undo ----
  const pending = {};
  const dueLabel = d => { const [y, m, dd] = d.split('-').map(Number); return d === ymd(new Date()) ? 'Today' : `${dd} ${MONTHS[m - 1].slice(0, 3)}`; };
  function renderTodos(list) {
    $('todos').innerHTML = list.length ? list.slice(0, 10).map(t =>
      `<li data-id="${esc(t.id)}"${pending[t.id] ? ' class="done"' : ''}><i></i><span>${esc(t.title)}</span>${t.due ? `<em class="${t.due <= ymd(new Date()) ? 'due' : ''}">${dueLabel(t.due)}</em>` : ''}</li>`).join('')
      : '<li class="muted">Nothing to do</li>';
    $('todoMore').textContent = list.length > 10 ? `+${list.length - 10} more` : '';
  }
  function refreshTodos() { return Data.todos().then(renderTodos).catch(() => { /* keep the last list */ }); }
  $('todos').onclick = e => {
    const li = e.target.closest('li[data-id]'); if (!li) return;
    const id = li.dataset.id;
    if (pending[id]) { clearTimeout(pending[id]); delete pending[id]; li.classList.remove('done'); return; }
    li.classList.add('done');
    pending[id] = setTimeout(() => {
      Data.completeTodo(id).catch(() => { /* reappears on refresh */ }).then(() => { delete pending[id]; refreshTodos(); });
    }, 4000);
  };

  window.Planner = { refresh, goto, refreshTodos };
})();
