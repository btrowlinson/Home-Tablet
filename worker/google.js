// Google Calendar + Tasks client. The refresh token lives in Durable Object storage.
import { TZ, localDate, localDateTime, localToMs } from './time.js';

export const SCOPES = [
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/tasks',
];

export function authUrl(env, redirectUri, state) {
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code',
    scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent', state,
  });
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + q;
}

async function tokenRequest(params) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Google sign-in: ${json.error || res.status} ${json.error_description || ''}`.trim());
  return json;
}

export function exchangeCode(env, code, redirectUri) {
  return tokenRequest({
    code, redirect_uri: redirectUri, grant_type: 'authorization_code',
    client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
  });
}

export class Google {
  constructor(env, refreshToken) {
    this.env = env; this.refreshToken = refreshToken;
    this.token = null; this.expires = 0; this.calendarId = null; this.listId = null;
  }

  async call(url, opts = {}) {
    if (!this.refreshToken) throw new Error('Google is not connected yet');
    if (!this.token || Date.now() > this.expires - 60000) {
      const t = await tokenRequest({
        refresh_token: this.refreshToken, grant_type: 'refresh_token',
        client_id: this.env.GOOGLE_CLIENT_ID, client_secret: this.env.GOOGLE_CLIENT_SECRET,
      });
      this.token = t.access_token; this.expires = Date.now() + t.expires_in * 1000;
    }
    const res = await fetch(url, {
      ...opts, headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
    });
    if (!res.ok) throw new Error(`Google ${new URL(url).pathname}: HTTP ${res.status} ${(await res.text()).slice(0, 160)}`);
    return res.status === 204 ? {} : res.json();
  }

  async calendar() {
    if (this.calendarId) return this.calendarId;
    const name = this.env.HOME_CALENDAR_NAME || 'Home';
    const r = await this.call('https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=250');
    const cal = (r.items || []).find(c => (c.summaryOverride || c.summary) === name);
    if (!cal) throw new Error(`No Google calendar named "${name}"`);
    return (this.calendarId = cal.id);
  }

  async taskList() {
    if (this.listId) return this.listId;
    const name = this.env.TASKLIST_NAME || 'Brain';
    const r = await this.call('https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=100');
    const list = (r.items || []).find(l => l.title === name);
    if (!list) throw new Error(`No Google Tasks list named "${name}"`);
    return (this.listId = list.id);
  }

  async events(from, to) {
    const id = await this.calendar();
    const q = new URLSearchParams({
      timeMin: new Date(localToMs(from)).toISOString(), timeMax: new Date(localToMs(to)).toISOString(),
      singleEvents: 'true', orderBy: 'startTime', timeZone: TZ, maxResults: '250',
    });
    const r = await this.call(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(id)}/events?${q}`);
    return (r.items || []).filter(e => e.status !== 'cancelled').map(e => {
      const allDay = !!e.start.date;
      return {
        id: e.id, title: e.summary || '(no title)', allDay,
        start: allDay ? e.start.date : localDateTime(Date.parse(e.start.dateTime)),
        end: allDay ? e.end.date : localDateTime(Date.parse(e.end.dateTime)),
      };
    });
  }

  async addEvent(ev) {
    const id = await this.calendar();
    const when = v => ev.allDay ? { date: v } : { dateTime: v.length === 16 ? v + ':00' : v, timeZone: TZ };
    const e = await this.call(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(id)}/events`, {
      method: 'POST', body: JSON.stringify({ summary: ev.title, start: when(ev.start), end: when(ev.end) }),
    });
    return { id: e.id, title: ev.title, start: ev.start, end: ev.end, allDay: !!ev.allDay };
  }

  async todos() {
    const id = await this.taskList();
    const items = [];
    let page = '';
    do {
      const q = new URLSearchParams({ showCompleted: 'false', showHidden: 'false', maxResults: '100' });
      if (page) q.set('pageToken', page);
      const r = await this.call(`https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(id)}/tasks?${q}`);
      items.push(...(r.items || []));
      page = r.nextPageToken;
    } while (page);
    return items
      .filter(t => !t.parent && t.title && t.status !== 'completed')
      .sort((a, b) => (a.position < b.position ? -1 : 1))
      .map(t => ({ id: t.id, title: t.title, due: t.due ? t.due.slice(0, 10) : null }));
  }

  async completeTodo(taskId) {
    const id = await this.taskList();
    await this.call(`https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(id)}/tasks/${encodeURIComponent(taskId)}`, {
      method: 'PATCH', body: JSON.stringify({ status: 'completed' }),
    });
    return {};
  }
}

export { localDate };
