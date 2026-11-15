// FoxESS Open API client.
import { TZ } from './time.js';

const BASE = 'https://www.foxesscloud.com';

async function md5(s) {
  const buf = await crypto.subtle.digest('MD5', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// The official docs build the signature with the literal characters \r\n; some accounts
// accept a real CR LF instead. Try literal first and remember whichever works.
let sigMode = null;

export async function foxPost(env, path, body) {
  if (!env.FOX_API_KEY) throw new Error('FOX_API_KEY secret is not set');
  const modes = sigMode ? [sigMode] : ['literal', 'crlf'];
  let firstError;
  for (const mode of modes) {
    const ts = String(Date.now());
    const sep = mode === 'literal' ? '\\r\\n' : '\r\n';
    const signature = await md5(path + sep + env.FOX_API_KEY + sep + ts);
    const res = await fetch(BASE + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (home-tablet dashboard)',
        token: env.FOX_API_KEY, timestamp: ts, signature, lang: 'en', timezone: TZ,
      },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch {
      throw new Error(`FoxESS ${path}: HTTP ${res.status} ${text.slice(0, 120)}`);
    }
    if (json.errno === 0) { sigMode = mode; return json.result; }
    const err = new Error(`FoxESS ${path}: errno ${json.errno} ${json.msg || ''}`.trim());
    err.errno = json.errno;
    if (json.errno === 40400) throw err; // too many requests: don't retry
    firstError = firstError || err;
  }
  throw firstError;
}

export async function deviceSn(env) {
  if (env.FOX_SN) return env.FOX_SN;
  const r = await foxPost(env, '/op/v0/device/list', { currentPage: 1, pageSize: 10 });
  const list = (r && (r.data || r)) || [];
  if (!list.length) throw new Error('FoxESS: no devices on this account');
  return list[0].deviceSN;
}

const LIVE_VARS = ['pvPower', 'loadsPower', 'SoC', 'gridConsumptionPower', 'feedinPower', 'batChargePower', 'batDischargePower'];

export async function live(env, sn) {
  const r = await foxPost(env, '/op/v0/device/real/query', { sn, variables: LIVE_VARS });
  const row = Array.isArray(r) ? r[0] : r;
  const v = {};
  for (const d of (row && row.datas) || []) v[d.variable] = Number(d.value) || 0;
  return {
    solar: v.pvPower || 0,
    home: v.loadsPower || 0,
    battery: (v.batChargePower || 0) - (v.batDischargePower || 0),
    soc: Math.round(v.SoC || 0),
    grid: (v.gridConsumptionPower || 0) - (v.feedinPower || 0),
    ev: null, // not known to be exposed by the Open API yet
    time: row && row.time,
  };
}

/** 5-min history for one local day: { variable: [[minutes, value], ...] } */
export async function history(env, sn, date, beginMs, endMs) {
  const r = await foxPost(env, '/op/v0/device/history/query', {
    sn, variables: ['pvPower', 'loadsPower', 'gridConsumptionPower'], begin: beginMs, end: endMs,
  });
  const row = Array.isArray(r) ? r[0] : r;
  const out = {};
  for (const s of (row && row.datas) || []) {
    out[s.variable] = (s.data || []).map(p => {
      const m = /^(\d{4}-\d\d-\d\d) (\d\d):(\d\d)/.exec(p.time || '');
      return m && m[1] === date ? [Number(m[2]) * 60 + Number(m[3]), Number(p.value) || 0] : null;
    }).filter(Boolean);
  }
  return out;
}

export const REPORT_VARS = ['generation', 'loads', 'gridConsumption', 'feedin', 'chargeEnergyToTal', 'dischargeEnergyToTal'];

/** Daily totals for one month: { variable: [day1, day2, ...] } */
export async function monthReport(env, sn, year, month) {
  const r = await foxPost(env, '/op/v0/device/report/query', {
    sn, year, month, dimension: 'month', variables: REPORT_VARS,
  });
  const out = {};
  for (const s of r || []) out[s.variable] = (s.values || []).map(x => Number(x) || 0);
  return out;
}
