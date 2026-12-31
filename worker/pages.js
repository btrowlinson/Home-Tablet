// Small server-rendered pages for setup and sign-in.
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const shell = (title, body) => `<!doctype html><html lang="en-AU"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>
<style>
:root{color-scheme:dark}body{margin:0;background:#111110;color:#f0efec;font:16px/1.5 system-ui,sans-serif}
main{max-width:720px;margin:0 auto;padding:24px 16px}h1{font-size:1.5rem;margin:0 0 16px}h2{font-size:1.05rem;margin:28px 0 8px;color:#c3c2b7}
.row{display:flex;gap:12px;align-items:flex-start;background:#1a1a19;border-radius:12px;padding:12px 14px;margin:8px 0}
.row b{min-width:180px}.ok{color:#5fd35f}.bad{color:#f08080}.muted{color:#8f8e85}code{background:#252523;padding:2px 6px;border-radius:6px;word-break:break-all}
a.btn{display:inline-block;background:#3987e5;color:#fff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:10px;margin-top:8px}
@media(max-width:560px){.row{flex-direction:column;gap:2px}.row b{min-width:0}}
</style></head><body><main>${body}</main></body></html>`;

export const lockedPage = msg => shell('Home Tablet', `<h1>Home Tablet</h1><p>${esc(msg)}</p>`);

export function setupPage(s, origin) {
  const mark = ok => ok ? '<span class="ok">✓</span>' : '<span class="bad">✗</span>';
  const secrets = Object.entries(s.secrets).map(([k, v]) =>
    `<div class="row"><b>${mark(v)} ${k}</b><span class="muted">${v ? 'Set' : 'Not set yet'}</span></div>`).join('');
  const check = (name, c) => `<div class="row"><b>${mark(c.ok)} ${name}</b><span class="${c.ok ? '' : 'bad'}">${esc(c.detail)}</span></div>`;
  const redirect = origin + '/setup/google/callback';
  return shell('Home Tablet setup', `<h1>Home Tablet setup</h1>
<h2>Secrets</h2>${secrets}
<h2>Connections</h2>
${check('FoxESS', s.fox)}${check('Amber', s.amber)}${check('EV charger', s.ev)}
<div class="row"><b>${mark(s.googleConnected)} Google sign-in</b><span>${s.googleConnected ? 'Connected' : 'Not connected'}</span></div>
${s.googleConnected ? check('Home calendar', s.calendar) + check('Brain task list', s.tasks) : ''}
<h2>Google</h2>
<p>In Google Cloud, the OAuth client needs this authorised redirect URI:<br><code>${esc(redirect)}</code></p>
<a class="btn" href="/setup/google">${s.googleConnected ? 'Reconnect Google' : 'Connect Google'}</a>
<h2>Dashboard</h2><p><a class="btn" href="/">Open the dashboard</a></p>
<p class="muted">Reload this page to re-run the checks.</p>`);
}

export const privacyPage = () => shell('Home Tablet privacy', `<h1>Home Tablet privacy</h1>
<p>Home Tablet is a private dashboard used by one household. It is not offered to anyone else.</p>
<p>When the owner connects Google, the app reads and adds events on their "Home" calendar and reads and completes items on their "Brain" task list, only to show them on the household's own dashboard. Energy data comes from the household's FoxESS and Amber accounts.</p>
<p>No data is sold, shared or used for anything else. The Google connection is stored only in this app's private storage and can be removed at any time at myaccount.google.com/permissions.</p>`);
