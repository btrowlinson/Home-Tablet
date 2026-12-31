// Entry point: access check, API routes, setup pages, then the static dashboard from web/.
import { Hub } from './hub.js';
import { authUrl, exchangeCode } from './google.js';
import { parseReading } from './ev.js';
import { setupPage, lockedPage, privacyPage } from './pages.js';

export { Hub };

const DATE = /^\d{4}-\d\d-\d\d$/;
const DATETIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/;

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
const html = (body, status = 200, headers = {}) => new Response(body, {
  status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
});

async function same(a, b) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  return x.byteLength === y.byteLength && crypto.subtle.timingSafeEqual(x, y);
}

function cookie(req, name) {
  const m = (req.headers.get('Cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : null;
}

async function authed(req, env) {
  const auth = req.headers.get('Authorization') || '';
  if (auth.startsWith('Bearer ') && await same(auth.slice(7), env.ACCESS_KEY)) return true;
  const c = cookie(req, 'hk');
  return c !== null && await same(c, env.ACCESS_KEY);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    // Public pages Google's consent screen links to.
    if (url.pathname === '/privacy' || url.pathname === '/terms') return html(privacyPage());
    if (!env.ACCESS_KEY) return html(lockedPage('Add the ACCESS_KEY secret to this Worker in the Cloudflare dashboard, then reload.'), 503);

    // One-off sign-in for a device: /?key=<ACCESS_KEY> stores a long-lived cookie.
    const key = url.searchParams.get('key');
    if (key !== null) {
      if (!(await same(key, env.ACCESS_KEY))) return html(lockedPage('That key is not right.'), 401);
      url.searchParams.delete('key');
      return new Response(null, {
        status: 302,
        headers: {
          Location: url.pathname + url.search,
          'Set-Cookie': `hk=${encodeURIComponent(key)}; Path=/; Max-Age=315360000; HttpOnly; Secure; SameSite=Lax`,
        },
      });
    }
    if (!(await authed(req, env))) {
      return url.pathname.startsWith('/api/') ? json({ error: 'Not signed in' }, 401)
        : html(lockedPage('Open this page once with ?key=… on the end of the address to sign this device in.'), 401);
    }

    const hub = env.HUB.get(env.HUB.idFromName('home'));
    const p = url.pathname;
    try {
      if (p === '/api/energy' && req.method === 'GET') return json(await hub.energy());

      if (p === '/api/ev' && req.method === 'POST') {
        const reading = parseReading(await req.json().catch(() => null));
        return reading ? json(await hub.addEvReading(reading)) : json({ error: 'Invalid EV reading' }, 400);
      }

      if (p === '/api/events' && req.method === 'GET') {
        const from = url.searchParams.get('from'), to = url.searchParams.get('to');
        if (!DATE.test(from || '') || !DATE.test(to || '')) return json({ error: 'from and to must be YYYY-MM-DD' }, 400);
        return json(await hub.events(from, to));
      }
      if (p === '/api/events' && req.method === 'POST') {
        const b = await req.json().catch(() => null);
        const fmt = b && (b.allDay ? DATE : DATETIME);
        if (!b || typeof b.title !== 'string' || !b.title.trim() || b.title.length > 200
          || !fmt.test(b.start || '') || !fmt.test(b.end || '') || b.end <= b.start) return json({ error: 'Invalid appointment' }, 400);
        return json(await hub.addEvent({ title: b.title.trim(), start: b.start, end: b.end, allDay: !!b.allDay }));
      }

      if (p === '/api/todos' && req.method === 'GET') return json(await hub.todos());
      const done = p.match(/^\/api\/todos\/([^/]+)\/complete$/);
      if (done && req.method === 'POST') return json(await hub.completeTodo(decodeURIComponent(done[1])));

      if (p === '/setup') return html(setupPage(await hub.status(), url.origin));
      if (p === '/setup/google') {
        if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return html(lockedPage('Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET first.'), 400);
        const state = crypto.randomUUID();
        return new Response(null, {
          status: 302,
          headers: {
            Location: authUrl(env, url.origin + '/setup/google/callback', state),
            'Set-Cookie': `gstate=${state}; Path=/setup; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
          },
        });
      }
      if (p === '/setup/google/callback') {
        const code = url.searchParams.get('code');
        if (url.searchParams.get('error')) return html(lockedPage('Google sign-in was cancelled: ' + url.searchParams.get('error')), 400);
        if (!code || url.searchParams.get('state') !== cookie(req, 'gstate')) return html(lockedPage('Google sign-in expired. Try again from /setup.'), 400);
        const t = await exchangeCode(env, code, url.origin + '/setup/google/callback');
        if (!t.refresh_token) return html(lockedPage('Google did not return a refresh token. Remove the app at myaccount.google.com/permissions and try again.'), 400);
        await hub.setGoogleRefreshToken(t.refresh_token);
        return new Response(null, { status: 302, headers: { Location: '/setup', 'Set-Cookie': 'gstate=; Path=/setup; Max-Age=0' } });
      }

      if (p.startsWith('/api/')) return json({ error: 'Not found' }, 404);
    } catch (e) {
      return json({ error: e.message }, 502);
    }
    return env.ASSETS.fetch(req);
  },
};
