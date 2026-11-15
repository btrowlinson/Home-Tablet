// Amber Electric API client.
import { localDate, localMinutes } from './time.js';

const BASE = 'https://api.amber.com.au/v1';

async function get(env, path) {
  if (!env.AMBER_TOKEN) throw new Error('AMBER_TOKEN secret is not set');
  const res = await fetch(BASE + path, { headers: { Authorization: `Bearer ${env.AMBER_TOKEN}`, Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Amber ${path.split('?')[0]}: HTTP ${res.status} ${(await res.text()).slice(0, 120)}`);
  return res.json();
}

export async function siteId(env) {
  if (env.AMBER_SITE_ID) return env.AMBER_SITE_ID;
  const sites = await get(env, '/sites');
  const site = sites.find(s => s.status === 'active') || sites[0];
  if (!site) throw new Error('Amber: no sites on this account');
  return site.id;
}

/** Current prices in c/kWh. sell is what you are paid to export (negative = you pay). */
export async function prices(env, site) {
  const list = await get(env, `/sites/${site}/prices/current`);
  const general = list.find(p => p.channelType === 'general');
  const feedIn = list.find(p => p.channelType === 'feedIn');
  return {
    buy: general ? general.perKwh : null,
    sell: feedIn ? -feedIn.perKwh : null,
    descriptor: general ? general.descriptor : null,
  };
}

/** Per local day: { 'YYYY-MM-DD': { peakImport kWh (6–9pm), cost $, intervals } } */
export async function usage(env, site, startDate, endDate) {
  const list = await get(env, `/sites/${site}/usage?startDate=${startDate}&endDate=${endDate}`);
  const days = {};
  for (const iv of list) {
    const ms = Date.parse(iv.startTime);
    const day = localDate(ms);
    const d = days[day] || (days[day] = { peakImport: 0, cost: 0, intervals: 0 });
    d.cost += (iv.cost || 0) / 100;
    if (iv.channelType === 'general') {
      d.intervals++;
      const min = localMinutes(ms);
      if (min >= 18 * 60 && min < 21 * 60) d.peakImport += iv.kwh || 0;
    }
  }
  return days;
}
