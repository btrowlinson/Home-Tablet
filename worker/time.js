// Melbourne local-time helpers (the Worker itself runs in UTC).
export const TZ = 'Australia/Melbourne';

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export function parts(ms) {
  const o = {};
  for (const p of fmt.formatToParts(new Date(ms))) o[p.type] = p.value;
  return o;
}

/** 'YYYY-MM-DD' in Melbourne for an epoch ms. */
export function localDate(ms) {
  const p = parts(ms);
  return `${p.year}-${p.month}-${p.day}`;
}

/** Minutes since Melbourne midnight. */
export function localMinutes(ms) {
  const p = parts(ms);
  return Number(p.hour) * 60 + Number(p.minute);
}

/** 'YYYY-MM-DDTHH:MM' in Melbourne. */
export function localDateTime(ms) {
  const p = parts(ms);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

function offsetMinutes(ms) {
  const p = parts(ms);
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
}

/** Epoch ms for a Melbourne wall-clock time. */
export function localToMs(date, hh = 0, mm = 0) {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const first = guess - offsetMinutes(guess) * 60000;
  return guess - offsetMinutes(first) * 60000;
}

export function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
