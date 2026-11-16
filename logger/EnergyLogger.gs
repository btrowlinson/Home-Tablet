/**
 * 312 Moreland Rd — Energy data logger (Google Apps Script, bound to the Energy Logger sheet).
 *
 * Each morning it logs the previous day's 5-minute FoxESS data, re-pulls the last 7 days of
 * Amber metered usage and weather, rebuilds the daily summary rows and flags anything odd.
 * It emails when grid import between 6 and 9pm exceeds the ZeroHero threshold.
 *
 * Tabs it owns (existing tabs are never touched):
 *   "5min YYYY-Qn"  one per quarter, a row per 5 minutes
 *   "Amber 30min"   metered usage and prices
 *   "Weather"       hourly sunshine, temperature, cloud (Open-Meteo)
 *   "Daily log"     one row per day
 *   "Flags"         one row per flagged event
 *
 * Install: see logger/README.md. Keys live in Script Properties, set from the sheet menu.
 */

// ---------------------------------------------------------------- settings
var CFG = {
  TZ: 'Australia/Melbourne',
  LAT: -37.76, LON: 144.94,           // suburb-level, for weather only
  ARRAY_KWP: 10.45,
  PERFORMANCE_RATIO: 0.78,            // expected kWh = sunshine (kWh/m2) x kWp x this
  BATTERY_USABLE_KWH: 37.6,
  EXPORT_LIMIT_KW: 5,
  INVERTER_KW: 10,
  // 6-9pm rule (GloBird ZeroHero): import must stay at or under this in every hour
  PEAK_START_H: 18, PEAK_END_H: 21, PEAK_HOUR_LIMIT_KWH: 0.03,
  // flag thresholds
  SOC_AT_6PM_MIN: 50,                 // %
  FULL_BY_H: 16,                      // battery expected full by 4pm on a sunny day
  SUNNY_DAY_KWH: 30,                  // expected solar above this counts as sunny
  CHEAP_START_H: 11, CHEAP_END_H: 16, // imports outside this window count as "off-window"
  OFF_WINDOW_IMPORT_KWH: 3,
  PRICE_SPIKE_C: 100,
  SOLAR_LOW_RATIO: 0.6,
  STANDBY_CREEP_RATIO: 1.3,
  MIN_INTERVALS: 270,                 // of 288
  // tariffs for the comparison columns
  AMBER_FIXED_PER_DAY: 1.34,          // network + metering (inc GST) + $25/month subscription
  ZH: { SUPPLY: 1.41, PEAK_C: 40.7, OTHER_C: 30.8, PEAK_FROM_H: 16, PEAK_TO_H: 23,
        FREE_FROM_H: 12, FREE_TO_H: 15, SUPER_EXPORT_C: 10, SUPER_EXPORT_KWH: 15, CREDIT: 1 }
};

var FOX_BASE = 'https://www.foxesscloud.com';
var AMBER_BASE = 'https://api.amber.com.au/v1';
var FOX_CORE = ['pvPower', 'loadsPower', 'gridConsumptionPower', 'feedinPower', 'batChargePower', 'batDischargePower', 'SoC'];
var FOX_EXTRA = ['pv1Power', 'pv2Power', 'pv3Power', 'pv4Power', 'batTemperature', 'invTemperation', 'RVolt'];

var FIVE_HEAD = ['Time', 'Solar kW', 'Load kW', 'Import kW', 'Export kW', 'Batt charge kW', 'Batt discharge kW', 'Battery %',
  'PV1 kW', 'PV2 kW', 'PV3 kW', 'PV4 kW', 'Batt temp C', 'Inverter temp C', 'Grid V'];
var FIVE_KEYS = ['solar', 'load', 'imp', 'exp', 'chg', 'dis', 'soc', 'pv1', 'pv2', 'pv3', 'pv4', 'bt', 'it', 'v'];
var AMBER_HEAD = ['Time', 'Channel', 'kWh', 'Cost $', 'Price c/kWh', 'Spot c/kWh', 'Renewables %', 'Quality'];
var WEATHER_HEAD = ['Time', 'Sunshine W/m2', 'Temp C', 'Cloud %'];
var FLAG_HEAD = ['Date', 'Flag', 'Detail'];
var DAILY_COLS = [
  ['date', 'Date'], ['intervals', '5-min intervals (of 288)'],
  ['solar', 'Solar kWh'], ['load', 'Load kWh'], ['imp', 'Import kWh (Fox)'], ['exp', 'Export kWh (Fox)'],
  ['chg', 'Batt charge kWh'], ['dis', 'Batt discharge kWh'],
  ['aImp', 'Import kWh (Amber)'], ['aExp', 'Export kWh (Amber)'], ['aCost', 'Net energy $ (Amber)'], ['aTotal', 'Amber cost incl. fixed $'],
  ['zhCost', 'ZeroHero cost $ (same usage)'], ['zhCredit', 'ZeroHero credit earned'],
  ['p1', '6-7pm import kWh'], ['p2', '7-8pm import kWh'], ['p3', '8-9pm import kWh'], ['pSrc', '6-9pm source'],
  ['pPeakKw', '6-9pm peak import kW (Fox)'], ['pExp', '6-9pm export kWh'],
  ['soc18', 'Battery % at 6pm'], ['soc21', 'Battery % at 9pm'], ['socMin', 'Lowest battery %'], ['socMinAt', 'Lowest at'], ['fullAt', 'Battery full at'],
  ['offImp', 'Off-window import kWh'], ['clipMin', 'Minutes at export limit'],
  ['expSolar', 'Expected solar kWh'], ['solarPct', 'Solar % of expected'],
  ['pv1', 'PV1 kWh'], ['pv2', 'PV2 kWh'], ['pv3', 'PV3 kWh'], ['pv4', 'PV4 kWh'],
  ['base', 'Overnight base load kW'], ['btMax', 'Max batt temp C'], ['vMax', 'Max grid V'],
  ['selfSuff', 'Self-sufficiency %'], ['cycles', 'Battery cycles'], ['maxBuy', 'Max buy c/kWh'],
  ['flags', 'Flags'], ['updated', 'Updated']
];

// ---------------------------------------------------------------- pure logic (no Apps Script calls; unit-tested in Node)

function pad2_(n) { return (n < 10 ? '0' : '') + n; }
function hhmm_(min) { return pad2_(Math.floor(min / 60)) + ':' + pad2_(min % 60); }
function round_(v, dp) { if (v === null || v === undefined || isNaN(v)) return ''; var f = Math.pow(10, dp); return Math.round(v * f) / f; }
function addDays_(date, n) {
  var p = date.split('-'); var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n));
  return d.toISOString().slice(0, 10);
}
function quarterTab_(date) { return '5min ' + date.slice(0, 4) + '-Q' + (Math.floor((+date.slice(5, 7) - 1) / 3) + 1); }
function median_(a) {
  if (!a.length) return null;
  var s = a.slice().sort(function (x, y) { return x - y; }), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** FoxESS history result -> [{min, solar, load, ...}] in 5-minute buckets for one local date. */
function parseFoxHistory_(result, date) {
  var map = { pvPower: 'solar', loadsPower: 'load', gridConsumptionPower: 'imp', feedinPower: 'exp', batChargePower: 'chg',
    batDischargePower: 'dis', SoC: 'soc', pv1Power: 'pv1', pv2Power: 'pv2', pv3Power: 'pv3', pv4Power: 'pv4',
    batTemperature: 'bt', invTemperation: 'it', RVolt: 'v' };
  var buckets = {};
  var row = Array.isArray(result) ? result[0] : result;
  ((row && row.datas) || []).forEach(function (series) {
    var key = map[series.variable]; if (!key) return;
    (series.data || []).forEach(function (pt) {
      var m = /^(\d{4}-\d\d-\d\d) (\d\d):(\d\d)/.exec(pt.time || '');
      if (!m || m[1] !== date) return;
      var v = Number(pt.value); if (isNaN(v)) return;
      var min = (+m[2]) * 60 + (+m[3]); min -= min % 5;
      var b = buckets[min] || (buckets[min] = { min: min, _n: {} });
      b[key] = (b[key] || 0) + v; b._n[key] = (b._n[key] || 0) + 1;
    });
  });
  return Object.keys(buckets).map(Number).sort(function (a, b) { return a - b; }).map(function (min) {
    var b = buckets[min], out = { min: min };
    FIVE_KEYS.forEach(function (k) { out[k] = b._n[k] ? b[k] / b._n[k] : null; });
    return out;
  });
}

/** What the day would have cost on ZeroHero with the same grid flows. flows: [{min, len (minutes), imp kWh, exp kWh}] */
function zeroHeroCost_(flows, hourImports) {
  var z = CFG.ZH, cost = z.SUPPLY, superExp = 0;
  flows.forEach(function (f) {
    var h = f.min / 60;
    if (f.imp) cost += f.imp * (h >= z.FREE_FROM_H && h < z.FREE_TO_H ? 0 : h >= z.PEAK_FROM_H && h < z.PEAK_TO_H ? z.PEAK_C : z.OTHER_C) / 100;
    if (f.exp && h >= CFG.PEAK_START_H && h < CFG.PEAK_END_H) superExp += f.exp;
  });
  cost -= Math.min(superExp, z.SUPER_EXPORT_KWH) * z.SUPER_EXPORT_C / 100;
  var credit = hourImports.every(function (x) { return x <= CFG.PEAK_HOUR_LIMIT_KWH; });
  if (credit) cost -= z.CREDIT;
  return { cost: cost, credit: credit };
}

/**
 * Build one day's summary and flags.
 * fox: [{min, solar, load, imp, exp, chg, dis, soc, pv1..4, bt, it, v}] (kW / %), amber: [{min, channel, kwh, cost (c), price, quality}],
 * weather: [{min, ghi}], baseHistory: previous days' overnight base loads (kW).
 */
function computeDaily_(date, fox, amber, weather, baseHistory) {
  var E = 5 / 60, r = { date: date, intervals: fox.length }, flags = [];
  var sum = function (k, from, to) {
    var s = 0, n = 0;
    fox.forEach(function (x) { if (x[k] !== null && x[k] !== undefined && (from === undefined || (x.min >= from && x.min < to))) { s += x[k] * E; n++; } });
    return n ? s : null;
  };
  var has = fox.length > 0;
  ['solar', 'load', 'imp', 'exp', 'chg', 'dis', 'pv1', 'pv2', 'pv3', 'pv4'].forEach(function (k) { r[k] = has ? sum(k) : null; });

  // ---- Amber (metered, authoritative for money)
  var general = amber.filter(function (a) { return a.channel !== 'feedIn'; });
  var feedIn = amber.filter(function (a) { return a.channel === 'feedIn'; });
  var amberOk = amber.filter(function (a) { return a.channel === 'general'; }).length >= 40;
  if (amberOk) {
    r.aImp = general.reduce(function (s, a) { return s + a.kwh; }, 0);
    r.aExp = feedIn.reduce(function (s, a) { return s + a.kwh; }, 0);
    r.aCost = amber.reduce(function (s, a) { return s + a.cost; }, 0) / 100;
    r.aTotal = r.aCost + CFG.AMBER_FIXED_PER_DAY;
    r.maxBuy = Math.max.apply(null, general.map(function (a) { return a.price; }));
  }

  // ---- 6-9pm, hour by hour
  var P0 = CFG.PEAK_START_H * 60, P1 = CFG.PEAK_END_H * 60, hours = [];
  for (var h = CFG.PEAK_START_H; h < CFG.PEAK_END_H; h++) {
    var a0 = h * 60, a1 = a0 + 60;
    if (amberOk) hours.push(general.filter(function (a) { return a.min >= a0 && a.min < a1; }).reduce(function (s, a) { return s + a.kwh; }, 0));
    else hours.push(sum('imp', a0, a1));
  }
  var peakKnown = hours.every(function (x) { return x !== null; });
  r.p1 = hours[0]; r.p2 = hours[1]; r.p3 = hours[2];
  r.pSrc = amberOk ? 'Amber meter' : peakKnown ? 'FoxESS (provisional)' : '';
  var peakRows = fox.filter(function (x) { return x.min >= P0 && x.min < P1; });
  r.pPeakKw = peakRows.length ? Math.max.apply(null, peakRows.map(function (x) { return x.imp || 0; })) : null;
  r.pExp = amberOk ? feedIn.filter(function (a) { return a.min >= P0 && a.min < P1; }).reduce(function (s, a) { return s + a.kwh; }, 0) : sum('exp', P0, P1);

  if (peakKnown) {
    hours.forEach(function (kwh, i) {
      if (kwh <= CFG.PEAK_HOUR_LIMIT_KWH) return;
      var hh = CFG.PEAK_START_H + i, rows = fox.filter(function (x) { return x.min >= hh * 60 && x.min < hh * 60 + 60; });
      var socs = rows.map(function (x) { return x.soc; }).filter(function (v) { return v !== null; });
      var maxLoad = rows.length ? Math.max.apply(null, rows.map(function (x) { return x.load || 0; })) : 0;
      var avgDis = rows.length ? rows.reduce(function (s, x) { return s + (x.dis || 0); }, 0) / rows.length : 0;
      var cause = !rows.length ? 'no inverter data for this hour'
        : socs.length && Math.min.apply(null, socs) <= 12 ? 'battery was empty (' + Math.round(Math.min.apply(null, socs)) + '%)'
        : maxLoad >= CFG.INVERTER_KW * 0.95 ? 'load reached ' + round_(maxLoad, 1) + ' kW, above what the inverter can supply'
        : avgDis < 0.1 ? 'battery had charge but was not discharging: check work mode and schedules'
        : kwh < 0.15 ? 'small trickle while the battery was discharging'
        : 'battery was discharging but did not cover the load';
      flags.push({ flag: '6-9pm import', peak: true,
        detail: (hh - 12) + '-' + (hh - 11) + 'pm: ' + round_(kwh, 2) + ' kWh (limit ' + CFG.PEAK_HOUR_LIMIT_KWH + '). Likely cause: ' + cause + '. Source: ' + r.pSrc + '.' });
    });
  }

  // ---- battery
  var socRows = fox.filter(function (x) { return x.soc !== null && x.soc !== undefined; });
  var at = function (min) { var c = socRows.filter(function (x) { return x.min >= min && x.min < min + 15; }); return c.length ? c[0].soc : null; };
  r.soc18 = at(P0); r.soc21 = at(P1);
  if (socRows.length) {
    var lo = socRows.reduce(function (a, b) { return b.soc < a.soc ? b : a; });
    r.socMin = lo.soc; r.socMinAt = hhmm_(lo.min);
    var full = socRows.filter(function (x) { return x.soc >= 99; });
    r.fullAt = full.length ? hhmm_(full[0].min) : '';
  }
  r.cycles = r.dis !== null ? r.dis / CFG.BATTERY_USABLE_KWH : null;
  if (r.soc18 !== null && r.soc18 < CFG.SOC_AT_6PM_MIN) flags.push({ flag: 'Battery low at 6pm', detail: Math.round(r.soc18) + '% at 6pm (want ' + CFG.SOC_AT_6PM_MIN + '% or more).' });

  // ---- solar vs sunshine
  r.clipMin = has ? fox.filter(function (x) { return (x.exp || 0) >= CFG.EXPORT_LIMIT_KW * 0.97; }).length * 5 : null;
  if (weather.length >= 20) {
    r.expSolar = weather.reduce(function (s, w) { return s + (w.ghi || 0); }, 0) / 1000 * CFG.ARRAY_KWP * CFG.PERFORMANCE_RATIO;
    if (r.solar !== null && r.expSolar > 0) r.solarPct = r.solar / r.expSolar * 100;
    if (r.solar !== null && r.intervals >= CFG.MIN_INTERVALS && r.expSolar >= 10 && r.clipMin < 30 && r.solar < r.expSolar * CFG.SOLAR_LOW_RATIO)
      flags.push({ flag: 'Solar below expected', detail: round_(r.solar, 1) + ' kWh against about ' + round_(r.expSolar, 1) + ' kWh expected from the day\'s sunshine.' });
    if (r.expSolar >= CFG.SUNNY_DAY_KWH && socRows.length && (!r.fullAt || r.fullAt > hhmm_(CFG.FULL_BY_H * 60)))
      flags.push({ flag: 'Battery not full by ' + (CFG.FULL_BY_H - 12) + 'pm', detail: 'Sunny day (about ' + round_(r.expSolar, 0) + ' kWh expected) but the battery ' + (r.fullAt ? 'only filled at ' + r.fullAt : 'never filled') + '.' });
  }

  // ---- grid use
  var C0 = CFG.CHEAP_START_H * 60, C1 = CFG.CHEAP_END_H * 60;
  if (amberOk) r.offImp = general.filter(function (a) { return a.min < C0 || a.min >= C1; }).reduce(function (s, a) { return s + a.kwh; }, 0);
  else if (has) r.offImp = (sum('imp', 0, C0) || 0) + (sum('imp', C1, 1440) || 0);
  if (r.offImp > CFG.OFF_WINDOW_IMPORT_KWH) flags.push({ flag: 'Off-window grid import', detail: round_(r.offImp, 1) + ' kWh imported outside ' + CFG.CHEAP_START_H + ':00-' + CFG.CHEAP_END_H + ':00.' });
  var spikes = general.filter(function (a) { return a.price > CFG.PRICE_SPIKE_C && a.kwh > 0.1; });
  if (spikes.length) flags.push({ flag: 'Import during price spike', detail: round_(spikes.reduce(function (s, a) { return s + a.kwh; }, 0), 2) + ' kWh bought above ' + CFG.PRICE_SPIKE_C + ' c/kWh (peak ' + round_(Math.max.apply(null, spikes.map(function (a) { return a.price; })), 0) + ' c).' });

  var impBest = amberOk ? r.aImp : r.imp;
  r.selfSuff = r.load > 0 && impBest !== null && impBest !== undefined ? Math.max(0, Math.min(100, (1 - impBest / r.load) * 100)) : null;

  // ---- ZeroHero comparison (same grid flows; the battery would behave differently on that plan)
  var flows = null;
  if (amberOk) {
    var byMin = {};
    amber.forEach(function (a) { var f = byMin[a.min] || (byMin[a.min] = { min: a.min, imp: 0, exp: 0 }); if (a.channel === 'feedIn') f.exp += a.kwh; else f.imp += a.kwh; });
    flows = Object.keys(byMin).map(function (k) { return byMin[k]; });
  } else if (r.intervals >= CFG.MIN_INTERVALS) {
    flows = fox.map(function (x) { return { min: x.min, imp: (x.imp || 0) * E, exp: (x.exp || 0) * E }; });
  }
  if (flows && peakKnown) { var zh = zeroHeroCost_(flows, hours); r.zhCost = zh.cost; r.zhCredit = zh.credit ? 'Yes' : 'No'; }

  // ---- baseline and health
  var night = fox.filter(function (x) { return x.min >= 60 && x.min < 240 && x.load !== null; }).map(function (x) { return x.load; });
  r.base = night.length >= 20 ? median_(night) : null;
  var prior = median_((baseHistory || []).filter(function (v) { return typeof v === 'number' && v > 0; }));
  if (r.base !== null && prior !== null && (baseHistory || []).length >= 7 && r.base > prior * CFG.STANDBY_CREEP_RATIO && r.base - prior > 0.1)
    flags.push({ flag: 'Overnight load up', detail: round_(r.base, 2) + ' kW at 1-4am against a usual ' + round_(prior, 2) + ' kW.' });
  var mx = function (k) { var v = fox.map(function (x) { return x[k]; }).filter(function (v) { return v !== null && v !== undefined; }); return v.length ? Math.max.apply(null, v) : null; };
  r.btMax = mx('bt'); r.vMax = mx('v');

  // ---- data quality
  if (!has) flags.push({ flag: 'No inverter data', detail: 'FoxESS returned no 5-minute data for this day.' });
  else if (r.intervals < CFG.MIN_INTERVALS) flags.push({ flag: 'Gaps in inverter data', detail: r.intervals + ' of 288 intervals logged.' });
  else if (!r.solar && !r.load && !r.imp) flags.push({ flag: 'Inverter data all zero', detail: 'FoxESS returned zeros all day.' });
  if (amberOk && r.imp !== null && r.intervals >= CFG.MIN_INTERVALS && Math.abs(r.imp - r.aImp) > Math.max(1, r.aImp * 0.1))
    flags.push({ flag: 'FoxESS and meter disagree', detail: 'Import ' + round_(r.imp, 1) + ' kWh on FoxESS against ' + round_(r.aImp, 1) + ' kWh on the Amber meter.' });

  r.flags = flags.map(function (f) { return f.flag; }).filter(function (f, i, a) { return a.indexOf(f) === i; }).join('; ');
  return { row: r, flags: flags };
}

// ---------------------------------------------------------------- Apps Script plumbing

function props_() { return PropertiesService.getScriptProperties(); }
function dkey_(v) { return v instanceof Date ? Utilities.formatDate(v, CFG.TZ, 'yyyy-MM-dd') : String(v).slice(0, 10); }
function localMin_(d) { var p = Utilities.formatDate(d, CFG.TZ, 'HH:mm').split(':'); return +p[0] * 60 + +p[1]; }
function localDate_(date, min) { return Utilities.parseDate(date + ' ' + hhmm_(min || 0), CFG.TZ, 'yyyy-MM-dd HH:mm'); }
function today_() { return Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd'); }

function sheet_(name, head) {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name, ss.getNumSheets());
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
    sh.setFrozenRows(1);
    if (head[0] === 'Time') sh.getRange('A:A').setNumberFormat('yyyy-mm-dd hh:mm');
    else sh.getRange('A:A').setNumberFormat('yyyy-mm-dd');
    if (sh.getMaxColumns() > head.length) sh.deleteColumns(head.length + 1, sh.getMaxColumns() - head.length);
  }
  return sh;
}

/** Replace all rows for the given dates (column A) with new rows, keeping the tab sorted by time. */
function replaceDays_(sh, dates, rows) {
  var want = {}; dates.forEach(function (d) { want[d] = true; });
  var last = sh.getLastRow(), prevLast = null;
  if (last > 1) {
    var col = sh.getRange(2, 1, last - 1, 1).getValues(), end = -1;
    for (var i = col.length - 1; i >= -1; i--) {
      var hit = i >= 0 && want[dkey_(col[i][0])];
      if (hit && end < 0) end = i;
      if (!hit && end >= 0) { sh.deleteRows(i + 3, end - i); end = -1; }
    }
    last = sh.getLastRow();
    if (last > 1) prevLast = sh.getRange(last, 1).getValue();
  }
  if (!rows.length) return;
  if (sh.getMaxRows() < last + rows.length) sh.insertRowsAfter(sh.getMaxRows(), last + rows.length - sh.getMaxRows());
  sh.getRange(last + 1, 1, rows.length, rows[0].length).setValues(rows);
  if (prevLast instanceof Date && rows[0][0] instanceof Date && rows[0][0] < prevLast)
    sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).sort(1);
}

/** Rows of a tab grouped by local date: {date: [[...row]]}, only for the wanted dates. */
function readDays_(name, dates) {
  var sh = SpreadsheetApp.getActive().getSheetByName(name), out = {};
  if (!sh || sh.getLastRow() < 2) return out;
  var want = {}; dates.forEach(function (d) { want[d] = true; });
  sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues().forEach(function (row) {
    var d = dkey_(row[0]); if (want[d]) (out[d] || (out[d] = [])).push(row);
  });
  return out;
}

// ---- FoxESS
function md5_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, s, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}
function foxPost_(path, body) {
  var key = props_().getProperty('FOX_API_KEY');
  if (!key) throw new Error('FoxESS key is not set (Energy Logger menu > Set keys).');
  var saved = props_().getProperty('FOX_SIG_MODE'), modes = saved ? [saved] : ['literal', 'crlf'], firstErr;
  for (var i = 0; i < modes.length; i++) {
    var ts = String(Date.now()), sep = modes[i] === 'literal' ? '\\r\\n' : '\r\n';
    var res = UrlFetchApp.fetch(FOX_BASE + path, {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true, payload: JSON.stringify(body),
      headers: { token: key, timestamp: ts, signature: md5_(path + sep + key + sep + ts), lang: 'en', timezone: CFG.TZ }
    });
    var json; try { json = JSON.parse(res.getContentText()); } catch (e) { throw new Error('FoxESS ' + path + ': HTTP ' + res.getResponseCode()); }
    if (json.errno === 0) { if (!saved) props_().setProperty('FOX_SIG_MODE', modes[i]); return json.result; }
    var err = new Error('FoxESS ' + path + ': errno ' + json.errno + ' ' + (json.msg || ''));
    if (json.errno === 40400) throw err;   // rate limited: do not retry
    firstErr = firstErr || err;
    Utilities.sleep(1500);
  }
  throw firstErr;
}
function foxSn_() {
  var sn = props_().getProperty('FOX_SN'); if (sn) return sn;
  var r = foxPost_('/op/v0/device/list', { currentPage: 1, pageSize: 10 }), list = (r && (r.data || r)) || [];
  if (!list.length) throw new Error('FoxESS: no devices on this account.');
  props_().setProperty('FOX_SN', list[0].deviceSN); return list[0].deviceSN;
}
function foxDay_(date) {
  var sn = foxSn_(), begin = localDate_(date, 0).getTime(), body = { sn: sn, begin: begin, end: begin + 24 * 3600 * 1000 };
  var coreOnly = props_().getProperty('FOX_CORE_ONLY') === '1', result;
  if (!coreOnly) {
    try { body.variables = FOX_CORE.concat(FOX_EXTRA); result = foxPost_('/op/v0/device/history/query', body); }
    catch (e) { if (/40400/.test(e.message)) throw e; props_().setProperty('FOX_CORE_ONLY', '1'); coreOnly = true; Utilities.sleep(2000); }
  }
  if (coreOnly) { body.variables = FOX_CORE; result = foxPost_('/op/v0/device/history/query', body); }
  return parseFoxHistory_(result, date);
}
function logFoxDay_(date) {
  var rows = foxDay_(date).map(function (x) {
    return [localDate_(date, x.min)].concat(FIVE_KEYS.map(function (k) { return x[k] === null ? '' : round_(x[k], 3); }));
  });
  if (rows.length) replaceDays_(sheet_(quarterTab_(date), FIVE_HEAD), [date], rows);
  return rows.length;
}

// ---- Amber
function amberGet_(path) {
  var token = props_().getProperty('AMBER_TOKEN');
  if (!token) throw new Error('Amber token is not set (Energy Logger menu > Set keys).');
  var res = UrlFetchApp.fetch(AMBER_BASE + path, { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('Amber ' + path.split('?')[0] + ': HTTP ' + res.getResponseCode());
  return JSON.parse(res.getContentText());
}
function amberSite_() {
  var id = props_().getProperty('AMBER_SITE_ID'); if (id) return id;
  var sites = amberGet_('/sites'), site = sites.filter(function (s) { return s.status === 'active'; })[0] || sites[0];
  if (!site) throw new Error('Amber: no sites on this account.');
  props_().setProperty('AMBER_SITE_ID', site.id); return site.id;
}
/** Pull metered usage for [from, to] (max 7 days) and store it. Returns the dates that had data. */
function logAmber_(from, to) {
  var list = amberGet_('/sites/' + amberSite_() + '/usage?startDate=' + from + '&endDate=' + to), seen = {};
  var rows = list.map(function (u) {
    var t = new Date(u.startTime); seen[dkey_(t)] = true;
    return [t, u.channelType, u.kwh, round_((u.cost || 0) / 100, 4), round_(u.perKwh, 3), round_(u.spotPerKwh, 3), round_(u.renewables, 1), u.quality || ''];
  }).sort(function (a, b) { return a[0] - b[0]; });
  var dates = Object.keys(seen);
  if (rows.length) replaceDays_(sheet_('Amber 30min', AMBER_HEAD), dates, rows);
  return dates;
}

// ---- weather (Open-Meteo, no key)
function logWeather_(from, to) {
  var old = from < addDays_(today_(), -85);
  var url = (old ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast') +
    '?latitude=' + CFG.LAT + '&longitude=' + CFG.LON + '&hourly=shortwave_radiation,temperature_2m,cloud_cover' +
    '&timezone=' + encodeURIComponent(CFG.TZ) + '&start_date=' + from + '&end_date=' + to;
  var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('Weather: HTTP ' + res.getResponseCode());
  var h = JSON.parse(res.getContentText()).hourly, rows = [], seen = {};
  (h.time || []).forEach(function (t, i) {
    if (h.shortwave_radiation[i] === null) return;
    seen[t.slice(0, 10)] = true;
    rows.push([Utilities.parseDate(t, CFG.TZ, "yyyy-MM-dd'T'HH:mm"), h.shortwave_radiation[i], h.temperature_2m[i], h.cloud_cover[i]]);
  });
  if (rows.length) replaceDays_(sheet_('Weather', WEATHER_HEAD), Object.keys(seen), rows);
}

// ---- daily summary
function rebuildDaily_(dates) {
  dates = dates.slice().sort();
  var tabs = {}; dates.forEach(function (d) { tabs[quarterTab_(d)] = true; });
  var fox = {}; Object.keys(tabs).forEach(function (t) { var got = readDays_(t, dates); Object.keys(got).forEach(function (d) { fox[d] = got[d]; }); });
  var amber = readDays_('Amber 30min', dates), weather = readDays_('Weather', dates);
  var daily = sheet_('Daily log', DAILY_COLS.map(function (c) { return c[1]; }));
  var baseCol = DAILY_COLS.map(function (c) { return c[0]; }).indexOf('base'), baseByDate = {};
  if (daily.getLastRow() > 1) daily.getRange(2, 1, daily.getLastRow() - 1, baseCol + 1).getValues()
    .forEach(function (row) { baseByDate[dkey_(row[0])] = row[baseCol]; });

  var out = [], flagRows = [], peakFlags = {}, num = function (v) { return v === '' || v === null ? null : Number(v); };
  dates.forEach(function (date) {
    var f = (fox[date] || []).map(function (row) {
      var o = { min: localMin_(row[0]) }; FIVE_KEYS.forEach(function (k, i) { o[k] = num(row[i + 1]); }); return o;
    });
    var a = (amber[date] || []).map(function (row) { return { min: localMin_(row[0]), channel: row[1], kwh: Number(row[2]) || 0, cost: (Number(row[3]) || 0) * 100, price: Number(row[4]) || 0, quality: row[7] }; });
    var w = (weather[date] || []).map(function (row) { return { min: localMin_(row[0]), ghi: Number(row[1]) || 0 }; });
    var hist = []; for (var i = 1; i <= 30; i++) { var b = baseByDate[addDays_(date, -i)]; if (typeof b === 'number') hist.push(b); }
    var res = computeDaily_(date, f, a, w, hist), r = res.row;
    baseByDate[date] = r.base === null ? '' : r.base;
    r.updated = new Date();
    out.push(DAILY_COLS.map(function (c) {
      var v = r[c[0]];
      if (c[0] === 'date') return localDate_(date, 0);
      return typeof v === 'number' ? round_(v, 3) : (v === null || v === undefined ? '' : v);
    }));
    res.flags.forEach(function (fl) { flagRows.push([localDate_(date, 0), fl.flag, fl.detail]); if (fl.peak) (peakFlags[date] || (peakFlags[date] = [])).push(fl.detail); });
  });
  replaceDays_(daily, dates, out);
  replaceDays_(sheet_('Flags', FLAG_HEAD), dates, flagRows);
  return peakFlags;
}

function emailPeak_(peakFlags) {
  var sent = JSON.parse(props_().getProperty('EMAILED') || '{}'), cutoff = addDays_(today_(), -40), lines = [];
  Object.keys(peakFlags).sort().forEach(function (d) {
    var sig = peakFlags[d].join('|');
    if (sent[d] === sig) return;
    sent[d] = sig; lines.push(d + ':\n  ' + peakFlags[d].join('\n  '));
  });
  Object.keys(sent).forEach(function (d) { if (d < cutoff) delete sent[d]; });
  props_().setProperty('EMAILED', JSON.stringify(sent));
  if (!lines.length) return;
  var to = props_().getProperty('ALERT_EMAIL') || Session.getEffectiveUser().getEmail();
  MailApp.sendEmail(to, 'Energy logger: grid import between 6 and 9pm',
    'Grid import above ' + CFG.PEAK_HOUR_LIMIT_KWH + ' kWh in an hour between 6 and 9pm:\n\n' + lines.join('\n\n') +
    '\n\nDetails are in the Flags and Daily log tabs:\n' + SpreadsheetApp.getActive().getUrl());
}

// ---------------------------------------------------------------- entry points

/** Daily job: yesterday's 5-minute data, last 7 days of Amber and weather, then summaries and flags. */
function runDaily() {
  var y = addDays_(today_(), -1), from = addDays_(y, -6), errors = [];
  var step = function (name, fn) { try { fn(); } catch (e) { errors.push(name + ': ' + e.message); } };
  // fetch yesterday, plus any of the 6 days before it that are missing or incomplete
  var dates = []; for (var i = 6; i >= 0; i--) dates.push(addDays_(y, -i));
  var have = {}, tabs = {}; dates.forEach(function (d) { tabs[quarterTab_(d)] = true; });
  Object.keys(tabs).forEach(function (t) { var got = readDays_(t, dates); Object.keys(got).forEach(function (d) { have[d] = got[d]; }); });
  dates.forEach(function (d) {
    if ((have[d] || []).length >= CFG.MIN_INTERVALS) return;
    step('FoxESS ' + d, function () { logFoxDay_(d); }); Utilities.sleep(2000);
  });
  step('Amber', function () { logAmber_(from, y); });
  step('Weather', function () { logWeather_(from, y); });
  var peak = rebuildDaily_(dates);
  step('Email', function () { emailPeak_(peak); });
  if (errors.length) { console.error(errors.join('\n')); props_().setProperty('LAST_ERRORS', new Date().toISOString() + ' ' + errors.join(' | ')); }
  else props_().deleteProperty('LAST_ERRORS');
  return errors;
}

/** Load history from a start date up to yesterday. Continues by itself if it runs out of time. */
function backfill(start) {
  start = start || props_().getProperty('BACKFILL_NEXT'); if (!start) return;
  var t0 = Date.now(), y = addDays_(today_(), -1), d = start, done = [];
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'backfill') ScriptApp.deleteTrigger(t); });
  while (d <= y && Date.now() - t0 < 200 * 1000) {
    var to = addDays_(d, 6) > y ? y : addDays_(d, 6), chunk = [];
    for (var x = d; x <= to; x = addDays_(x, 1)) chunk.push(x);
    try { logAmber_(d, to); } catch (e) { console.error(e.message); }
    try { logWeather_(d, to); } catch (e) { console.error(e.message); }
    chunk.forEach(function (c) { try { logFoxDay_(c); } catch (e) { console.error(c + ' ' + e.message); } Utilities.sleep(2500); });
    rebuildDaily_(chunk); done = done.concat(chunk); d = addDays_(to, 1);
  }
  if (d <= y) { props_().setProperty('BACKFILL_NEXT', d); ScriptApp.newTrigger('backfill').timeBased().after(60 * 1000).create(); }
  else props_().deleteProperty('BACKFILL_NEXT');
}

// ---------------------------------------------------------------- menu

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Energy Logger')
    .addItem('1. Set keys', 'menuSetKeys').addItem('2. Test connections', 'menuTest')
    .addItem('3. Turn on daily logging', 'menuInstall').addSeparator()
    .addItem('Run now', 'menuRunNow').addItem('Backfill from a date…', 'menuBackfill').addToUi();
}
function menuSetKeys() {
  var ui = SpreadsheetApp.getUi();
  [['FOX_API_KEY', 'FoxESS API key (FoxCloud > Profile > API Management)'], ['AMBER_TOKEN', 'Amber token (app.amber.com.au/developers)']].forEach(function (k) {
    var has = !!props_().getProperty(k[0]);
    var r = ui.prompt(k[1], has ? 'Already set. Leave blank to keep it.' : 'Paste the key.', ui.ButtonSet.OK_CANCEL);
    var v = r.getResponseText().trim();
    if (r.getSelectedButton() === ui.Button.OK && v) { props_().setProperty(k[0], v); if (k[0] === 'FOX_API_KEY') { props_().deleteProperty('FOX_SIG_MODE'); props_().deleteProperty('FOX_SN'); } else props_().deleteProperty('AMBER_SITE_ID'); }
  });
  ui.alert('Saved. Next: Energy Logger > Test connections.');
}
function menuTest() {
  var out = [], y = addDays_(today_(), -1);
  try { var rows = foxDay_(y); out.push('FoxESS: OK, ' + rows.length + ' five-minute intervals for ' + y + (props_().getProperty('FOX_CORE_ONLY') === '1' ? ' (core readings only; per-string, temperature and voltage were refused)' : '')); }
  catch (e) { out.push('FoxESS: FAILED. ' + e.message); }
  try { var u = amberGet_('/sites/' + amberSite_() + '/usage?startDate=' + addDays_(y, -2) + '&endDate=' + y); out.push('Amber: OK, ' + u.length + ' usage intervals in the last 3 days'); }
  catch (e) { out.push('Amber: FAILED. ' + e.message); }
  SpreadsheetApp.getUi().alert(out.join('\n\n'));
}
function menuInstall() {
  SpreadsheetApp.getActive().setSpreadsheetTimeZone(CFG.TZ);
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'runDaily') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('runDaily').timeBased().everyDays(1).atHour(6).inTimezone(CFG.TZ).create();
  SpreadsheetApp.getUi().alert('Daily logging is on. It runs between 6 and 7am and emails ' + Session.getEffectiveUser().getEmail() + ' about any 6-9pm import.');
}
function menuRunNow() {
  var errors = runDaily();
  SpreadsheetApp.getUi().alert(errors.length ? 'Finished with problems:\n\n' + errors.join('\n') : 'Done. See the Daily log and Flags tabs.');
}
function menuBackfill() {
  var ui = SpreadsheetApp.getUi(), r = ui.prompt('Backfill', 'Start date (YYYY-MM-DD):', ui.ButtonSet.OK_CANCEL), v = r.getResponseText().trim();
  if (r.getSelectedButton() !== ui.Button.OK) return;
  if (!/^\d{4}-\d\d-\d\d$/.test(v) || v > today_()) { ui.alert('That is not a valid past date.'); return; }
  props_().setProperty('BACKFILL_NEXT', v);
  ScriptApp.newTrigger('backfill').timeBased().after(5 * 1000).create();
  ui.alert('Backfill started in the background. It works through about a week per run and carries on by itself; rows appear as it goes.');
}
