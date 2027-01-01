import { sheetPdf, sheetHtml } from './pdf.js';
import { Yahoo, BENCH, MARKET, NASDAQ } from './yahoo.js';
import * as calc from './stats.js';
import { analysis, comparison, tested, folded, FINE, FINE1, PRIVATE } from './analysis.js';
import { unlock } from './locked.js';

// In the browser extension Yahoo is read directly, and in the iPhone version (tools/phone.mjs) through PHONE. On the web page the saved copy is shown.
const EXTENSION = !!globalThis.chrome?.runtime?.id, LIVE = EXTENSION || !!globalThis.PHONE;
const POLL = 15000, FAST = 5000, HOUR = 3600e3;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`);
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

/* ---------- formatting ---------- */
const num = (v, d = 2) => v == null || !isFinite(v) ? '–' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const usd = (v, d = 2) => v == null || !isFinite(v) ? '–' : (v < 0 ? '−$' : '$') + num(Math.abs(v), d);
const tone = v => v == null || !isFinite(v) || Math.abs(v) < 1e-9 ? '' : v > 0 ? 'up' : 'down';
const sign = (v, f) => v == null || !isFinite(v) ? '–' : `<span class="${tone(v)}">${v > 0 ? '+' : v < 0 ? '−' : ''}${f(Math.abs(v))}</span>`;
const pct = v => sign(v, x => num(x * 100) + '%');
const chg = (v, d = 0) => sign(v, x => '$' + num(x, x > 0 && x < 9.995 ? 2 : d));
const cur = (v, c, d = 2) => v == null ? '–' : c === 'USD' ? usd(v, d) : `${num(v, d)} ${esc(c)}`;
const big = (v, c) => {
  if (v == null) return '–';
  const [n, u] = Math.abs(v) >= 1e12 ? [1e12, 'T'] : Math.abs(v) >= 1e9 ? [1e9, 'B'] : [1e6, 'M'];
  return c === 'USD' ? `$${num(v / n, 1)}${u}` : `${num(v / n, 1)}${u} ${esc(c)}`;
};
const when = t => new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';

/* ---------- numbers ---------- */
let allDrawn = null; // the combined account, as last drawn
let folios = [], years = {}, ref = { sectors: {}, tbill: 0, spyDividends: [] }, group = 'Returns', past = {}, sub = 'now', names = {}, data = null, sel = null, tab = 'Performance', sort = { k: 'value', dir: -1 }, editing = null, db = null;

const label = p => names[p.id] || p.name;
// What is personal (whose accounts are combined, notes about them) comes from settings.json, never from this code, because the code is public.
let own = { ours: [], oursName: 'My accounts' }, OURS = new Set();
const allFolio = () => {
  const m = new Map(), real = folios.filter(p => OURS.has(p.id));
  for (const p of real) for (const h of p.h) {
    const x = m.get(h.s) || { s: h.s, q: 0 };
    x.c = h.c == null || x.c === null ? null : (x.c || 0) + h.c; x.q += h.q; m.set(h.s, x);
  }
  return { id: 'all', name: `${own.oursName} together`, cash: real.reduce((a, p) => a + p.cash, 0), h: [...m.values()], other: real.flatMap(p => p.other || []), today: { d: real.map(p => p.today?.d || '').sort().at(-1), t: real.flatMap(p => p.today?.d === session() ? p.today.t : []) } };
};
// One-year beta against SPY, for funds that Yahoo gives no beta.
function betaOf(c, m) {
  const x = [], y = [];
  for (let i = 1; i < c.length; i++) if (c[i] && c[i - 1]) { y.push(c[i] / c[i - 1] - 1); x.push(m[i] / m[i - 1] - 1); }
  if (x.length < 30) return null;
  const mx = x.reduce((a, b) => a + b, 0) / x.length, my = y.reduce((a, b) => a + b, 0) / y.length;
  return x.reduce((a, v, i) => a + (v - mx) * (y[i] - my), 0) / x.reduce((a, v) => a + (v - mx) ** 2, 0);
}
// Standard deviation of daily returns over one year, annualised.
function stdev(c) {
  const r = [];
  for (let i = 1; i < c.length; i++) if (c[i] && c[i - 1]) r.push(c[i] / c[i - 1] - 1);
  if (r.length < 30) return null;
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  return Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1) * 252);
}
// YTD starts from the last close of the previous calendar year, so on January 1 it goes back to zero.
// Asked thousands of times while a screen is drawn, and the date in New York is slow to work out, so it is kept for a few seconds.
let nyYear = 0, nyAt = 0;
const thisYear = () => { const now = Date.now(); if (!nyYear || Math.abs(now - nyAt) > 5e3) { nyYear = +new Date(now).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).slice(0, 4); nyAt = now; } return Math.max(nyYear, +data.hist.dates.at(-1).slice(0, 4)); };
const baseIndex = () => {
  const d = data.hist.dates, y = String(thisYear()), i = d.findIndex(x => x >= y);
  return i < 0 ? d.length - 1 : Math.max(0, i - 1);
};
// The latest trading day, by New York date.
const session = () => new Date((data.quotes[BENCH]?.t || 0) * 1000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const price = s => data.quotes[s]?.p ?? data.hist.last[s]?.p ?? null;
// Closes with the latest price in place of the last bar.
const closes = s => { const c = data.hist.c[s]; if (!c) return null; const x = c.slice(); x[x.length - 1] = price(s) ?? x.at(-1); return x; };

function stock(h, b) {
  const q = data.quotes[h.s] || {}, c = closes(h.s), f = data.fund[h.s] || {}, p = price(h.s);
  const base = c?.[b] ?? null, own = f.beta ? f.beta : c && betaOf(c, closes(BENCH));
  // Pre-market is measured against the close before it, post-market against the close just made.
  const m = data.pre?.[h.s], waiting = data.quotes[BENCH]?.state === 'PRE', pre = waiting ? q.pre ?? null : m?.d === session() ? m.p : null, from = waiting ? p : q.prev;
  return { ...f, pre, prePct: pre && from ? pre / from - 1 : null, post: q.post ?? null, postPct: q.post && p ? q.post / p - 1 : null, beta: own, ownBeta: !f.beta && own != null, s: h.s, name: data.hist.names[h.s] || '', q: h.q, p, value: p == null ? null : p * h.q,
    dayUsd: p != null && q.prev ? (p - q.prev) * h.q : null, dayPct: p != null && q.prev ? p / q.prev - 1 : null,
    ytd: base ? p / base - 1 : null, base, c, sd: c && stdev(c), gain: h.c && p != null ? p * h.q - h.c : null, gainPct: h.c && p != null ? p * h.q / h.c - 1 : null,
    up: f.tm && p ? f.tm / p - 1 : null };
}
// This year's gain in dollars, without the money added, and the part of it already taken by selling.
function earned(p, value, ytd) {
  const y = thisYear(), f = [p.flow, p.flowGuess].find(f => f?.year === y);
  return { ytdUsd: ytd == null ? null : f ? value - f.start - f.added - (f.moved || 0) : value - value / (1 + ytd), sold: p.gains?.year === y ? p.gains.realized : p.gains?.year < y && p.real && !p.real.est ? 0 : null }; // nothing sold yet in a new year
}
// Money borrowed from the broker shows as cash below zero.
const cashName = x => x.cash < 0 ? 'Margin loan' : 'Cash', loan = x => x.cash < 0 ? `<small>margin loan ${usd(-x.cash, 0)}</small>` : '';
function summary(p) {
  const b = baseIndex(), rows = p.h.map(h => stock(h, b));
  const other = (p.other || []).reduce((a, o) => a + o.value, 0);
  const shares = rows.reduce((a, r) => a + (r.value || 0), 0), value = shares + p.cash + other;
  // Gain on what is still held, against what it cost, whenever it was bought. Only where every cost is known.
  const costs = [...p.h.map(h => h.c), ...(p.other || []).map(o => o.cost)];
  const paper = costs.length && costs.every(c => c != null) ? shares + other - costs.reduce((a, c) => a + c, 0) : null;
  // Shares bought today earn from the price paid, and shares sold today up to the price received.
  let day = 0;
  for (const t of p.today?.d === session() ? p.today.t : []) {
    const prev = data.quotes[t.s]?.prev, r = rows.find(r => r.s === t.s), d = prev ? t.q * (prev - t.p) : 0;
    if (r?.dayUsd != null) r.dayUsd += d; else day += d;
  }
  day += rows.reduce((a, r) => a + (r.dayUsd || 0), 0);
  const ok = rows.filter(r => r.c && r.base != null);
  const line = data.hist.dates.map((_, i) => ok.reduce((a, r) => a + r.q * (r.c[i] ?? 0), 0));
  const withBeta = rows.filter(r => r.beta != null && r.value);
  rows.forEach(r => r.w = r.value / value);
  const dates = data.hist.dates, total = i => p.cash + other + rows.reduce((a, r) => a + r.q * (r.c?.[i] ?? r.p ?? 0), 0);
  // Where the account's own line ends. After a trade since then, base is what the old holdings were worth there, plus money added.
  const from = i => p.real.base?.d === dates[i] ? p.real.base.v : total(i);
  let ytdLine = line[b] ? line.slice(b).map(v => v / line[b] - 1) : [], real = false;
  // From 2027 on, an account starts the year with its saved year-end holdings, so its cash counts too.
  if (thisYear() > 2026 && total(b)) ytdLine = dates.slice(b).map((_, i) => total(b + i) / total(b) - 1);
  // The account's value index over the past year for the Statistics screen: its own line, then today's holdings.
  const own = p.real && new Map(p.real.line), lastOwn = own ? dates.findLastIndex(d => own.has(d)) : -1, open = own ? dates.findLastIndex(d => own.get(d) === 1 && p.real.since) : -1;
  const track = own && lastOwn >= 0 ? dates.map((d, i) => i > lastOwn ? own.get(dates[lastOwn]) * total(i) / from(lastOwn) : i < open ? null : own.get(d) ?? null) : !line[0] ? [] : p.cash < 0 ? dates.map((_, i) => total(i)) : line; // with a loan, the account moves more than its stocks
  // Rebuilt from the account's own trades: measured from the last close of the year before, so a new year stays real too.
  const at0 = track[b] ?? own?.get(dates[b]);
  if (own && at0 && (lastOwn > b || thisYear() > 2026)) { let v = at0; real = open > b ? p.real : { ...p.real, since: undefined }; ytdLine = track.map(t => (v = t ?? v) / at0 - 1).slice(b); }
  if (p.ytdUnknown === thisYear()) ytdLine = []; // no files yet, so no figure rather than a misleading one
  // Trade to date: against what was paid on the day of the trade, for portfolios that began with one.
  const paid = p.traded && p.h.every(h => h.c > 0) ? p.h.reduce((a, h) => a + h.c, p.cash) : null;
  const i0 = paid ? Math.min(b, Math.max(0, dates.findIndex(d => d >= p.traded) - 1)) : b; // where the line begins
  if (paid) ytdLine = dates.slice(i0).map((d, i) => d < p.traded ? 0 : i + i0 === dates.length - 1 ? value / paid - 1 : total(i0 + i) / paid - 1);
  // Last year's result: the saved one, carried to the final close of that year if it was saved a few days before.
  const past = years[thisYear() - 1], kept = past?.accounts[p.id], at = past ? dates.indexOf(past.asof) : -1;
  const lastYear = kept?.ytd == null ? null : at >= 0 && at < b && total(at) ? (1 + kept.ytd) * total(b) / total(at) - 1 : kept.ytd;
  return { p, rows, value, shares, cash: p.cash, other, day, dayPct: value - day ? day / (value - day) : null,
    ytd: ytdLine.at(-1) ?? null, line: ytdLine, real: real || null, lastYear, lastReal: kept?.real, open: paper,
    ...earned(p, value, ytdLine.at(-1) ?? null), ...(paid && { ytdUsd: value - paid, traded: p.traded }),
    track, i0,
    // Of the whole account: cash and the bond count as not moving with the market.
    beta: withBeta.length ? withBeta.reduce((a, r) => a + r.beta * r.value, 0) / value : null, sd: calc.deviation(rows, value) };
}

/* ---------- drawing ---------- */
const outside = (v, d) => v == null ? '–' : `${usd(v)}<small>${pct(d)}</small>`;
const COLS = {
  p: ['Price', r => usd(r.p)], prePct: ['Pre-market', r => outside(r.pre, r.prePct)], postPct: ['Post-market', r => outside(r.post, r.postPct)], dayPct: ['Today', r => pct(r.dayPct)], dayUsd: ['Today, $', r => chg(r.dayUsd)], since: ['Since bought', r => r.gainPct == null ? '<small>cost not known</small>' : pct(r.gainPct)],
  q: ['Shares', r => num(r.q, r.q % 1 ? 2 : 0)], value: ['Value', r => usd(r.value, 0)], w: ['Weight', r => num(r.w * 100, 1) + '%'],
  gain: ['Since bought, $', r => chg(r.gain)],
  beta: ['Beta', r => num(r.beta) + (r.ownBeta ? '*' : '')], sd: ['Std deviation', r => r.sd == null ? '–' : num(r.sd * 100, 1) + '%'],
  tpe: ['Trailing PE', r => r.tpe != null ? num(r.tpe, 1) : r.teps < 0 ? 'Loss' : '–'], fpe: ['Forward PE', r => r.fpe == null ? '–' : r.fpe < 0 ? 'Loss' : num(r.fpe, 1)],
  eps0: ['EPS, this year', r => cur(r.eps0, r.epsCur)], eps1: ['EPS, next year', r => cur(r.eps1, r.epsCur)],
  rev0: ['Revenue, this year', r => big(r.rev0, r.revCur)], rev1: ['Revenue, next year', r => big(r.rev1, r.revCur)], fy0: ['This year ends', r => r.fy0 ? esc(r.fy0.slice(0, 7)) : '–'],
  tl: ['Low target', r => usd(r.tl)], tm: ['Average target', r => usd(r.tm)], th: ['High target', r => usd(r.th)], up: ['Average vs. price', r => pct(r.up)],
  rng: ['Low to high', range], n: ['Analysts', r => num(r.n, 0)],
};
const TABS = {
  'Performance': ['since', 'p', 'dayPct', 'dayUsd', 'q', 'value', 'w', 'gain'],
  'Risk and PE': ['since', 'p', 'beta', 'sd', 'tpe', 'fpe', 'value', 'w'],
  'EPS and revenue': ['since', 'p', 'eps0', 'eps1', 'rev0', 'rev1', 'fy0', 'fpe'],
  'Price targets': ['since', 'p', 'tl', 'tm', 'th', 'up', 'rng', 'n'],
  'Everything': ['since', 'p', 'dayPct', 'dayUsd', 'q', 'value', 'w', 'beta', 'sd', 'tpe', 'fpe', 'eps0', 'eps1', 'rev0', 'rev1', 'tl', 'tm', 'th', 'up', 'n'],
};
function range(r) {
  if (r.tl == null || r.th == null || r.p == null) return '–';
  const lo = Math.min(r.tl, r.p), w = Math.max(r.th, r.p) - lo || 1, at = v => (v - lo) / w * 100;
  return `<span class="rng" title="White dot: price now. Blue mark: average target."><i style="left:${at(r.tm)}%"></i><em style="left:${at(r.p)}%"></em></span>`;
}

// Why there is no gain in dollars: the files do not say what the shares cost.
const unknown = (x, k) => x.traded ? '–' : `<small>${k === 'open' ? 'some costs not known' : 'not known yet'}</small>`;
// Rebuild an element only when its content changed, so a price update never swallows a click.
const last = {};
const fill = (id, html) => { if (SORTED[id]) html = sorted(id, html); if (last[id] !== html) $(id).innerHTML = last[id] = html; };
// Tables whose column titles sort the rows: a click puts the highest first, a second click the lowest. The total and the market funds stay at the bottom.
const SORTED = { accts: 'table', statTable: 'table', riskAll: 'table', riskShare: 'table', grown: 'table', traded: 'table', stockOwn: 'table', months: 'table', turns: 'table', anaBody: '.side,.mv,.drive,.same' }, picked = {};
const orderKey = (id, i) => `${id}|${id === 'statTable' ? group : ''}|${i}`;
function cellValue(td) { // the figure in a cell, its text, or null where there is none
  if (!td) return null;
  const c = td.cloneNode(true), small = [...c.querySelectorAll('small')].map(x => { x.remove(); return x.textContent; }).join(' '), t = c.textContent.replace(/−/g, '-').replace(/[✎,$]/g, '').trim();
  const n = t.match(/^[+-]?\d+(\.\d+)?/) || t.match(/[\d.]+(?=%$)/) || (t && t !== '–' && small.match(/[\d.]+(?=%)/));
  return n ? +n[0] : !t || t === '–' ? null : t;
}
function sorted(id, html) {
  const box = document.createElement('template'); box.innerHTML = id === 'anaBody' || id === 'stockOwn' ? html : `<table>${html}</table>`;
  box.content.querySelectorAll(SORTED[id]).forEach((t, n) => {
    const key = orderKey(id, n), o = picked[key], body = t.tBodies[0];
    if (!body || body.rows.length < 3) return;
    [...t.tHead.rows[0].cells].forEach((th, i) => {
      if (!th.textContent.trim() && i || th.querySelector('.ends')) return;
      const b = document.createElement('button'), on = o?.i === i, q = th.querySelector('.q');
      b.className = 'by'; b.dataset.by = i; b.dataset.table = key;
      b.append(...[...th.childNodes].filter(x => x !== q)); if (!b.textContent.trim()) b.textContent = 'Name';
      if (on) b.append(o.dir > 0 ? ' ↑' : ' ↓');
      th.prepend(b); th.setAttribute('aria-sort', on ? o.dir > 0 ? 'ascending' : 'descending' : 'none');
    });
    if (!o) return;
    const pinned = r => r.dataset.id === 'all' || r.querySelector('[data-id=all]') || /^(SPY|QQQ|IWM|S&P 500|\d+ others)/.test(r.cells[0].textContent.trim()), rows = [...body.rows].map(r => ({ r, v: o.i ? cellValue(r.cells[o.i]) : r.cells[0].textContent.trim() || null, end: pinned(r) }));
    rows.sort((x, y) => x.end - y.end || (x.end ? 0 : x.v == null ? (y.v == null ? 0 : 1) : y.v == null ? -1 : o.dir * (typeof x.v === 'number' && typeof y.v === 'number' ? x.v - y.v : String(x.v).localeCompare(String(y.v), 'en', { numeric: true }))));
    body.append(...rows.map(x => x.r));
  });
  return id === 'anaBody' || id === 'stockOwn' ? box.innerHTML : box.content.firstChild.innerHTML;
}
document.addEventListener('click', e => {
  const b = !e.target.closest('.q') && e.target.closest('th')?.querySelector('.by'); if (!b) return; // anywhere in the title's box
  const i = +b.dataset.by, k = b.dataset.table, o = picked[k];
  picked[k] = { i, dir: o?.i === i ? -o.dir : i ? -1 : 1 }; render();
});
// Each menu entry is its own screen. The browser's Back button returns to the one before.
let view = 'overview', trouble = false;
// One screen that cannot be drawn never takes the others down with it.
const part = fn => { try { return fn(); } catch (e) { console.error(e); return null; } };
function go(v, id = sel, push = true) {
  help(); if (id !== sel || v !== 'portfolio') sub = 'now'; view = v; sel = id; store.set('sel', id);
  if (push) try { history.pushState({ view, sel }, ''); } catch {}
  $('screens').dataset.view = v;
  render(); scrollTo(0, 0);
  if (['live', 'extended', 'stock'].includes(v)) hurry(); // fresh prices at once, not at the next turn
}
function menu(list, all) {
  const items = [['overview', 'Overview'], ['live', 'Live Prices'], ['extended', 'Extended hours'], ['risk', 'Portfolio risk'], ['analysis', 'Analysis'], ['stats', 'Statistics'], ['growth', 'Total growth'], ['trading', 'Trading']].filter(([id]) => !$(id)?.hidden);
  fill('menu', items.map(([id, t]) => `<button data-go="${id}"${view === id ? ' aria-current="page"' : ''}>${t}</button>`).join(''));
  const groups = [[esc(own.oursName), [...list.filter(x => OURS.has(x.p.id)), all]], ['Other accounts', list.filter(x => !OURS.has(x.p.id) && !x.p.compare)], ['Semi portfolios', list.filter(x => x.p.compare)]];
  fill('pick', `<option value="" disabled hidden>Choose a portfolio</option>${groups.filter(g => g[1].length).map(([t, l]) => `<optgroup label="${t}">${l.map(x => `<option value="${esc(x.p.id)}">${esc(label(x.p))}</option>`).join('')}</optgroup>`).join('')}`);
  // Off the portfolio screen nothing is chosen, so picking the same portfolio again still opens it.
  const on = ['portfolio', 'live', 'extended', 'risk', 'analysis', 'stock'].includes(view), v = on ? sel || 'all' : '';
  if ($('pick').value !== v) $('pick').value = v;
  $('pick').classList.toggle('on', on);
}

function render() {
  if (!data) return;
  try { draw(); globalThis.appReady = true; if (trouble) trouble = false; }
  catch (e) { // saved prices that cannot be drawn are thrown away, and the ones that came with the app are used
    console.error(e); store.set('data', null);
    if (!trouble) { trouble = true; saved().catch(() => {}); }
  }
}
function draw() {
  const all = summary(allFolio()), list = folios.map(p => part(() => summary(p))).filter(Boolean), on = sel === 'all' ? all : list.find(x => x.p.id === sel) || all;
  // The total follows the accounts' own YTD lines, weighted by what each was worth at the start.
  const parts = list.filter(l => OURS.has(l.p.id) && l.line.length).map(l => ({ l, w: l.value / (1 + l.ytd) })), start = parts.reduce((s, x) => s + x.w, 0);
  allDrawn = all;
  const had = parts.filter(x => x.l.lastYear != null);
  if (had.length) { const w = had.map(x => x.l.value / (1 + x.l.ytd) / (1 + x.l.lastYear)); all.lastYear = w.reduce((s, v, i) => s + v * (1 + had[i].l.lastYear), 0) / w.reduce((s, v) => s + v, 0) - 1; }
  if (start) { all.line = parts[0].l.line.map((_, i) => parts.reduce((s, x) => s + x.w * (1 + x.l.line[i]), 0) / start - 1); all.ytd = all.line.at(-1); }
  // Totals of the dollar columns, over the accounts where the figure is known.
  const total = k => { const l = list.filter(x => OURS.has(x.p.id) && x[k] != null); return l.length ? l.reduce((a, x) => a + x[k], 0) : null; };
  Object.assign(all, { ytdUsd: total('ytdUsd'), sold: total('sold'), open: total('open') });
  const b = baseIndex(), marks = MARKET.filter(m => data.hist.c[m]).map((m, i) => {
    const c = closes(m), q = data.quotes[m] || {}, t = fundIndex(m), f = t.slice(b).map(v => v / t[b] - 1);
    return { label: m, color: `var(--m${i})`, line: f, day: q.prev ? q.p / q.prev - 1 : null, beta: betaOf(c, closes(BENCH)), sd: stdev(c) };
  });
  const prior = years[thisYear() - 1];
  const benchLast = s => { const c = fundIndex(s), b = baseIndex(), i = data.hist.dates.indexOf(prior.asof); return i >= 0 && i < b ? (1 + prior.bench[s]) * c[b] / c[i] - 1 : prior.bench[s]; };
  const gainCell = (x, k) => x[k] == null ? unknown(x, k) : chg(x[k]) + (x === all && list.some(y => OURS.has(y.p.id) && y[k] == null) ? '<small>known accounts</small>' : '');
  // The S&P 500 (SPY with dividends) over the same dates as each account's own figure, and the plain difference between the two, in points.
  const lead = d => `<td class="lead">${d == null ? '<small>not known yet</small>' : sign(d, a => num(a * 100)) + '<small>points</small>'}</td>`;
  const bench = spyIndex(), market = x => {
    const dates = data.hist.dates, first = x.traded ? dates.findIndex(d => d >= x.traded) - 1 : x.real?.since ? x.track.findIndex(v => v != null) : b, i = x.traded ? Math.max(0, first) : Math.max(b, first), sp = bench.at(-1) / bench[i] - 1;
    return `<td class="sp">${pct(sp)}${i !== b ? `<small>since ${x.real?.since || new Date(dates[Math.min(i + 1, dates.length - 1)] + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</small>` : ''}</td>${lead(x.ytd == null ? null : x.ytd - sp)}`;
  };
  if (!editing) {
    const row = x => `<tr data-id="${esc(x.p.id)}" class=""><td class="name"><button class="pick">${esc(label(x.p))}</button>${x !== all ? `<button class="act" data-edit="${esc(x.p.id)}" aria-label="Rename ${esc(label(x.p))}" title="Rename">✎</button>` : ''}</td>
      <td>${pct(x.dayPct)}<small>${chg(x.day)}</small></td>${market(x)}<td>${pct(x.ytd)}<small>${x.traded ? 'since bought,<br>' + longDay(x.traded).replace('ember', '') : x.ytd == null ? 'not known yet' : x.real && !x.real.est ? 'real' : 'estimate'}${x.real?.since ? ',<br>since ' + x.real.since : ''}</small></td>${prior ? `<td>${pct(x.lastYear)}<small>${x.lastYear == null ? 'not known' : x.lastReal ? 'real' : 'estimate'}</small></td>` : ''}<td>${chg(x.ytdUsd)}</td><td>${gainCell(x, 'sold')}</td><td>${gainCell(x, 'open')}</td><td>${usd(x.value, 0)}</td><td><button class="act" data-sheet="${esc(x.p.id)}">Fact sheet</button></td></tr>`;
    const head = ['Account', session() === new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) || !LIVE ? 'Today' : 'Last day', 'S&amp;P 500<br>YTD', 'Lead over<br>S&amp;P 500', 'YTD', ...(prior ? [String(thisYear() - 1)] : []), 'YTD, $', `Realized ${thisYear()}`, 'Unrealized', 'Value', ''];
    fill('accts', `<thead><tr>${head.map((h, i) => `<th scope="col" class="${i ? '' : 'name'}" style="padding:9px 12px 9px ${i ? 12 : 10}px">${h}</th>`).join('')}</tr></thead><tbody>${list.map(row).join('')}
      ${marks.map(m => `<tr class="ref"><td class="name">${m.label}<small>with dividends</small></td><td>${pct(m.day)}</td><td class="sp">${pct(marks.find(y => y.label === BENCH).line.at(-1))}</td>${m.label === BENCH ? '<td class="lead"><small>is the index</small></td>' : lead(m.line.at(-1) - marks.find(y => y.label === BENCH).line.at(-1))}<td>${pct(m.line.at(-1))}</td>${prior ? `<td>${pct(benchLast(m.label))}</td>` : ''}${'<td>–</td>'.repeat(4)}<td></td></tr>`).join('')}${row(all)}</tbody>`);
  }
  part(() => growth(list));
  part(() => trading(list));
  menu(list, all);
  part(() => dips(list));
  // The combined account has no history of its own beyond this year's line and the saved one of the year before.
  const was = new Map(prior?.dates?.map((d, i) => [d, (1 + prior.all.line[i]) / (1 + prior.all.line.at(-1))]));
  all.track = data.hist.dates.map((d, i) => i < baseIndex() ? was.get(d) ?? null : all.line.length ? 1 + all.line[i - baseIndex()] : null);
  part(() => stats(list, all));
  if (view === 'risk') part(() => riskView(on, list, all));
  part(() => fill('spread', spread(on)));
  facts(on);
  part(() => longView(on));
  paperOf = id => { const x = id === 'all' ? all : list.find(y => y.p.id === id); return x && sheet(x, all, marks); };
  if (view === 'sheet') part(() => sheet(on, all, marks));
  privateOf = id => { const x = id === 'all' ? all : list.find(y => y.p.id === id); return x && privateSheet(x, list, all); };
  if (view === 'analysis') part(() => analysisView(on, list, all));
  if (view === 'private') part(() => privateSheet(on, list, all));
  part(() => board(['live', 'extended'].includes(view) ? on : null, marks));
  if (view === 'stock' && stockSel) part(() => stockView(on, list)); else shownStock = null;
  remember(list);
  $('chartTitle').textContent = on.traded ? 'Trade to date' : `YTD performance${on.ytd == null ? ' (not known yet)' : on.real && !on.real.est ? '' : ' (estimate)'}`;
  $('ytdNote').textContent = on.traded ? `Trade to date is today's price against what was paid on ${longDay(on.traded)}, and it moves with the live prices. The other semi portfolios, SPY, QQQ and IWM are in the graph from the close before that day.` : on === all ? (own.allNote || '').replace(/\bsix\b/, ['six', 'seven', 'eight', 'nine', 'ten'][OURS.size - 6] || OURS.size) : on.ytd == null ? "This account's YTD (year to date) is not known yet. It needs the December 2025 statement and the 2026 activity, or a recent statement." : on.real ? on.real.note : thisYear() > 2026 ? `YTD (year to date) started again from zero at the last close of ${thisYear() - 1}. It is what today's holdings and cash have returned since then, and becomes the real return once the account's ${thisYear()} trades and deposits are added.` : "This YTD (year to date) is an estimate: what today's holdings have returned since the last close of the previous year. It assumes no trades, and leaves out cash, the bond and dividends. It becomes the real return once the account's 2026 activity is added.";
  $('ytdNote').textContent += ' SPY, QQQ and IWM include their dividends.';
  const lines = [{ label: label(on.p), color: 'var(--ink)', line: on.line, main: true }, ...marks].filter(l => l.line.length);
  // The traded portfolios are compared with each other, from the close before the trade.
  const c0 = on.i0 ?? b, from = on.traded ? Math.max(0, data.hist.dates.slice(c0).findIndex(d => d >= on.traded) - 1) : 0;
  if (c0 < b) lines.slice(1).forEach((l, i) => l.line = lineFrom(l.label, c0));
  if (on.traded) { lines.splice(1, 0, ...list.filter(x => x.traded === on.traded && x !== on).map((x, i) => ({ label: label(x.p), short: label(x.p).split(' ').pop(), color: ['var(--up)', '#7ddb9b'][i % 2], line: x.line })));
    lines.forEach(l => { const z = 1 + l.line[from]; l.line = l.line.slice(from).map(v => (1 + v) / z - 1); }); }
  $('key').innerHTML = lines.map(l => `<i style="border-color:${l.color}"></i>${esc(l.label)}`).join('');
  drawChart(lines, data.hist.dates.slice(c0 + from));
  $('holdTitle').textContent = `${on.rows.length} stocks and funds`;
  fill('tabs', Object.keys(TABS).map(t => `<button data-tab="${t}" aria-pressed="${t === tab}">${t}</button>`).join(''));
  const cols = TABS[tab].filter(k => !k.startsWith('gain') || on.rows.some(r => r.gain != null)), key = { rng: 'up', since: 'gainPct' }[sort.k] || sort.k;
  const head = k => k === 'since' && on.traded ? 'Trade to date' : COLS[k][0];
  const rows = [...on.rows].sort((x, y) => key === 's' ? sort.dir * x.s.localeCompare(y.s) : x[key] == null ? 1 : y[key] == null ? -1 : sort.dir * (x[key] > y[key] ? 1 : x[key] < y[key] ? -1 : 0));
  const th = (k, l) => `<th scope="col" class="${k === 's' ? 'name' : ''}" aria-sort="${sort.k === k ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button data-sort="${k}">${l}${sort.k === k ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`;
  fill('holds', `<thead><tr>${th('s', 'Stock')}${cols.map(k => th(k, head(k))).join('')}</tr></thead><tbody>${rows.map(r => `<tr><td class="name"><b>${esc(r.s)}</b><small>${esc(r.name)}</small></td>${cols.map(k => `<td>${COLS[k][1](r)}</td>`).join('')}</tr>`).join('')}</tbody>`);
  const notes = on.p.note ? [on.p.note] : [];
  if (on.rows.some(r => r.gainPct == null)) notes.push('"Cost not known" means the files do not show what was paid for that stock.');
  if (on.other) notes.push(`${on.p.other.map(o => `${o.label}: $${num(o.face, 0)} face at ${o.price} is ${usd(o.value, 0)}. Yahoo has no price for it, so it stays at the ${o.asof} price from the account file.`).join(' ')}`);
  const late = on.rows.filter(r => r.base == null).map(r => r.s);
  if (late.length) notes.push(`${late.join(', ')} was not trading at the end of last year, so it has no YTD figure and is left out of the account's.`);
  notes.push('Beta, PE, estimates and targets are as Yahoo Finance reports them. EPS and revenue are the average analyst estimate for the current and next fiscal year. Standard deviation is one year of daily returns, annualised. Account beta is the value-weighted average of its stocks.');
  if (on.rows.some(r => r.ownBeta)) notes.push('* Yahoo gives no beta for these, so it is worked out here from one year of daily returns against SPY.');
  if (data.fundAt) notes.push(`Analyst data read ${when(data.fundAt)}.`);
  $('foot').textContent = notes.join(' ');
}

// The last balances in plain words, for boot.js to show if a later start fails.
function remember(list) { store.set('last', { t: quoteTime(), rows: list.map(x => [label(x.p), usd(x.value, 0)]) }); }

/* ---------- Nasdaq alerts ---------- */
// The plan (which falls from the peak, and what part of the cash) is ref.dips, which comes with the holdings, never from this code.
// The device remembers in "dips": the peak in use, and each level reached with the cash of that moment, until the person says it is done.
const at100 = v => num(v * 100, 0) + '%', longDay = d => new Date(d + 'T12:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
const opened = Date.now();
function fallNow() {
  const plan = ref.dips, days = data.nasdaq;
  if (!plan?.steps?.length || !days?.length) return null;
  const last = days.at(-1), q = data.nasdaqNow, live = q?.p > 0 && Math.abs(q.p / last[1] - 1) < .25 ? q : null; // a price that jumps by a quarter is an error
  // The peak is the highest close of a finished day.
  const kept = store.get('dips') || {}, peak = [[plan.date, plan.peak], ...(kept.peak ? [kept.peak] : []), ...days.filter(d => d[0] !== session() || data.quotes[BENCH]?.state !== 'REGULAR')].reduce((a, d) => d[1] > a[1] ? [d[0], d[1]] : a, ['', 0]);
  const now = live?.p ?? last[1], since = days.filter(d => d[0] > peak[0]).map(d => [d[0], Math.min(d[1], d[2])]);
  if (live) since.push([session(), Math.min(live.p, live.lo > live.p * .75 ? live.lo : live.p)]);
  // The day of that price. When it is behind the stocks, Yahoo is not sending the Nasdaq, and the screen says so.
  const day = live ? new Date(live.t * 1000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) : last[0];
  return { plan, kept, peak, now, late: day < session() ? day : null, down: Math.max(0, 1 - now / peak[1]), since, first: peak[0] === plan.date };
}
function dips(list) {
  const f = fallNow();
  $('nasdaq').hidden = !f && !LIVE;
  // Alerts that cannot work must say so: an empty space would look like "no alert".
  if (!f) {
    const days = data.nasdaq, plan = ref.dips?.steps?.length, top = days?.length && days.reduce((a, d) => d[1] > a[1] ? d : a), now = data.nasdaqNow?.p ?? days?.at(-1)?.[1];
    $('dip').hidden = true;
    fill('nasdaq', `${top ? `<p>The Nasdaq is <b>${num(Math.max(0, 1 - now / top[1]) * 100, 1)}%</b> below its peak of ${longDay(top[0])}.</p>` : ''}<p>${Date.now() - opened < 20e3 ? 'Loading your Nasdaq alerts.' : `<b class="down">Your Nasdaq alerts are on hold: ${top ? plan ? 'something went wrong' : 'your plan has not reached this device yet' : 'Yahoo is not sending the Nasdaq now'}.</b> The app keeps trying by itself.`}</p>`);
    return;
  }
  // A new peak starts the plan again. What was reached before and not marked as done stays.
  let hits = (f.kept.hits || []).filter(h => h.peak[0] === f.peak[0] || !h.done);
  const own = list.filter(x => !x.p.compare && !x.p.partOf && x.cash > 0);
  for (const s of f.plan.steps) {
    const level = f.peak[1] * (1 - s.at), day = f.since.find(d => d[1] <= level);
    if (day && !hits.some(h => h.at === s.at && (h.peak[0] === f.peak[0] || !h.done))) hits.push({ at: s.at, day: day[0], peak: f.peak, cash: Object.fromEntries(own.map(x => [x.p.id, x.cash])) });
  }
  hits.sort((a, b) => a.at - b.at);
  const next = { peak: f.peak, hits };
  if (JSON.stringify(next) !== JSON.stringify(f.kept)) store.set('dips', next);
  // The alert itself. When two levels wait together, the second one counts what the first leaves.
  const open = hits.filter(h => !h.done); let left = 1;
  $('dip').hidden = !open.length || ['sheet', 'private'].includes(view);
  fill('dip', open.map(h => {
    const s = f.plan.steps.find(x => x.at === h.at) || { part: 0 }, part = left * s.part, whole = s.part === 1; left -= part;
    const rows = folios.filter(p => h.cash[p.id] > 0).map(p => [esc(label(p)), usd(h.cash[p.id], 0), usd(h.cash[p.id] * part, 0)]), sum = Object.values(h.cash).reduce((a, b) => a + b, 0);
    return `<div><h2>The Nasdaq is down ${at100(h.at)} from its peak</h2>
      <p>It reached that level, ${num(h.peak[1] * (1 - h.at), 0)}, on ${longDay(h.day)}. Your plan: deploy ${whole ? open.length > 1 ? 'the rest of your cash' : 'all the cash that is left' : `${s.part === .5 ? 'half' : at100(s.part)} of your cash`} in every account.</p>
      ${view === 'overview' ? `<table>${table(['Account', 'Cash', 'To deploy'], [...rows, ['All accounts', usd(sum, 0), usd(sum * part, 0)]])}</table>
      <p class="fine">Cash as the app knew it when this alert started. This is a reminder of your own plan. It stays here until you press the button.</p>
      <div class="bar"><button class="main" data-dip="${h.at}">I have done this</button></div>` : '<div class="bar"><button class="main" data-go="overview">See the amounts</button></div>'}</div>`;
  }).join(''));
  // Where the Nasdaq is now, on the Overview.
  const made = [...(f.first ? f.plan.done || [] : []), ...hits.filter(h => h.done && h.peak[0] === f.peak[0]).map(h => h.at)], steps = f.plan.steps.map(s => s.at), to = steps.find(a => !hits.some(h => h.at === a && h.peak[0] === f.peak[0]));
  const marks = [...new Set([...(f.first ? f.plan.done || [] : []), ...steps])].sort(), end = Math.max(...marks, f.down) * 1.12, undo = hits.filter(h => h.done).at(-1);
  fill('nasdaq', `<p>The Nasdaq is <b>${num(f.down * 100, 1)}%</b> below its peak of ${longDay(f.peak[0])}.</p>
    <div class="fall" aria-hidden="true"><u style="width:${(f.down / end * 100).toFixed(1)}%"></u>${marks.map(a => `<b style="left:${(a / end * 100).toFixed(1)}%"></b><span style="left:${(a / end * 100).toFixed(1)}%">${at100(a)}${made.includes(a) ? ' ✓' : ''}</span>`).join('')}</div>
    <p>${f.late ? `<b class="down">Yahoo is not sending the Nasdaq now, so this is from ${longDay(f.late)} and new alerts are on hold.</b> ` : ''}${to ? `It is at ${num(f.now, 0)}. Your next step, ${at100(to)} below the peak, is ${num(f.peak[1] * (1 - to), 0)}${f.now > f.peak[1] * (1 - to) ? `, another ${num((1 - f.peak[1] * (1 - to) / f.now) * 100, 1)}% down from here` : ''}.` : `It is at ${num(f.now, 0)}. Every level of your plan has been reached.`}${undo ? ` <button class="act" data-undo="${undo.at}">Bring back the ${at100(undo.at)} alert</button>` : ''}</p>`);
}
function markDip(at, done) {
  const k = store.get('dips'), h = k?.hits?.filter(x => x.at === +at && !x.done === done).at(-1);
  if (h) { h.done = done; store.set('dips', k); render(); }
}

/* ---------- live prices ---------- */
// Where a price sits between two others.
const between = (lo, hi, p, d = 2) => lo == null || hi == null || p == null || hi < lo ? '–' : `<span class="rng"><em style="left:${hi > lo ? Math.min(100, Math.max(0, (p - lo) / (hi - lo) * 100)) : 50}%"></em></span><span class="ends"><span>${num(lo, d)}</span><span>${num(hi, d)}</span></span>`;
const BOARD = {
  s: ['Stock', r => `<b>${esc(r.s)}</b><small>${esc(r.name)}</small>`],
  dayPct: ['Price, today', r => outside(r.p, r.dayPct)], prePct: COLS.prePct, postPct: COLS.postPct, gainPct: ['Since bought', COLS.since[1]], dayUsd: ['Today, $', r => chg(r.dayUsd)], q: ['Shares', r => num(r.q, r.q % 1 ? 2 : 0)], value: ['Value', r => usd(r.value, 0)], w: ['Weight', r => num(r.w * 100, 1) + '%'],
  dayAt: ['Day low to high', r => between(r.lo, r.hi, r.p)], yearAt: ['52-week low to high', r => between(r.lo52, r.hi52, r.p, 0)],
  vol: ['Volume', r => r.vol == null ? '–' : r.vol >= 1e6 ? num(r.vol / 1e6, 1) + 'M' : num(r.vol / 1e3, 0) + 'K'], beta: COLS.beta, fpe: COLS.fpe, up: ['Upside to target', r => pct(r.up)],
};
// Prices outside market hours have a screen of their own, so that Live Prices stays quiet.
const EXTENDED = ['s', 'dayPct', 'prePct', 'postPct', 'q', 'value'], QUIET = Object.keys(BOARD).filter(c => !['prePct', 'postPct'].includes(c));
// What the moves outside market hours come to for the whole account.
const moveOf = (x, k, base) => { const l = x.rows.filter(r => r[k] != null), d = l.reduce((a, r) => a + r.q * (r[k] - r[k] / (1 + r[k + 'Pct'])), 0); return l.length ? `${chg(d)}<small>${pct(base ? d / base : null)}</small>` : '–'; };
let liveSort = { k: 'value', dir: -1 }, shown = null, fetched = 0, hurry = () => {};
const marketOpen = () => { const q = data.quotes[BENCH] || {}; return LIVE && (q.state ? q.state === 'REGULAR' : Date.now() - quoteTime() < 20 * 60e3); };
// Prices also move before the open and after the close.
// True while Yahoo is not answering, so old prices are never shown as live.
const stale = () => LIVE && fetched > 0 && Date.now() - fetched > 60e3;
const phase = () => stale() ? 'Not updating' : marketOpen() ? 'Market open' : LIVE && { PRE: 'Pre-market', POST: 'After hours' }[data.quotes[BENCH]?.state] || 'Market closed';
const flash = (el, d) => el.animate([{ backgroundColor: d > 0 ? '#17935f' : '#c73152' }, { backgroundColor: d > 0 ? '#17935f' : '#c73152', offset: .3 }, { backgroundColor: 'transparent' }], { duration: 1600 });
function board(x, marks) {
  if (!x) { shown = null; return; }
  const rows = x.rows.map(r => { const { lo, hi, vol, lo52, hi52 } = data.quotes[r.s] || {}; const at = (a, b) => b > a ? (r.p - a) / (b - a) : null;
    return { ...r, lo, hi, vol, lo52, hi52, dayAt: at(lo, hi), yearAt: at(lo52, hi52) }; });
  const ext = view === 'extended', keys = ext ? EXTENDED : QUIET, { k, dir } = keys.includes(liveSort.k) ? liveSort : { k: 'value', dir: -1 };
  rows.sort((a, b) => k === 's' ? dir * a.s.localeCompare(b.s) : a[k] == null ? 1 : b[k] == null ? -1 : dir * (a[k] - b[k]));
  const open = marketOpen(), ny = t => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), today = ny(quoteTime()) === ny(Date.now());
  const day = today ? 'Today' : 'Last trading day, ' + new Date(quoteTime()).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' });
  $('liveName').textContent = label(x.p);
  fill('liveState', LIVE ? `<b class="${stale() ? 'stale' : open ? 'open' : ''}">${phase()}</b>${fetched ? `Prices checked at ${new Date(fetched).toLocaleTimeString('en-US', { timeZone: 'America/New_York' })} ET` : `Reading prices. These are from ${when(quoteTime())}`}` : `<b>Saved prices</b>From ${when(quoteTime())}. They move live only in the Chrome version.`);
  const n = d => rows.filter(r => Math.sign(r.dayUsd || 0) === d).length;
  const facts = ext ? [['Balance', usd(x.value, x.value < 1e6 ? 2 : 0), x.value], ['Pre-market', moveOf(x, 'pre', data.quotes[BENCH]?.state === 'PRE' ? x.value : x.value - x.day)], ['Post-market', moveOf(x, 'post', x.value)]] : [['Balance', usd(x.value, x.value < 1e6 ? 2 : 0), x.value], [day, `${chg(x.day)}<small>${pct(x.dayPct)}</small>`], ['Stocks up and down', `<span class="up">${n(1)} up</span>, <span class="down">${n(-1)} down</span>`],
    ...marks.map(m => [m.label, `${usd(price(m.label))}<small>${pct(m.day)}</small>`, price(m.label)])];
  // Only cells that changed are touched, so nothing jumps while you read or click.
  const row = r => keys.map(c => BOARD[c][1](r)), blank = o => keys.map(c => o[c] ?? '');
  const extra = ext ? [] : [...(x.p.other || []).map(o => blank({ s: `<b>${esc(o.label)}</b><small>No live price</small>`, value: usd(o.value, 0), w: num(o.value / x.value * 100, 1) + '%' })), blank({ s: `<b>${cashName(x)}</b>`, value: usd(x.cash, 0), w: num(x.cash / x.value * 100, 1) + '%' })];
  const cells = [...rows.map(row), ...extra], key = JSON.stringify([view, x.p.id, k, dir, rows.map(r => r.s)]), same = shown?.id === view + x.p.id;
  const prices = Object.fromEntries(rows.map(r => [r.s, ext ? [r.p, r.pre, r.post] : [r.p]]));
  if (shown?.key !== key) {
    $('liveTable').innerHTML = `<thead><tr>${keys.map(c => `<th scope="col" class="${c === 's' ? 'name' : ''}" aria-sort="${k === c ? (dir > 0 ? 'ascending' : 'descending') : 'none'}"><button data-sort="${c}">${c === 'gainPct' && x.traded ? 'Trade to date' : BOARD[c][0]}${k === c ? (dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`).join('')}</tr></thead><tbody>${cells.map((r, i) => `<tr${i < rows.length ? '' : ' class="sum"'}>${r.map((c, j) => `<td${j ? '' : ' class="name"'}>${c}</td>`).join('')}</tr>`).join('')}</tbody>`;
  } else cells.forEach((r, i) => r.forEach((c, j) => { if (c !== shown.cells[i][j]) $('liveTable').tBodies[0].rows[i].cells[j].innerHTML = c; }));
  if (same) facts.forEach((f, i) => { if (f[1] !== shown.facts[i][1]) $('liveFacts').children[i].lastElementChild.innerHTML = f[1]; if (f[0] !== shown.facts[i][0]) $('liveFacts').children[i].firstElementChild.textContent = f[0]; });
  else $('liveFacts').innerHTML = facts.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('');
  if (same) {
    rows.forEach((r, i) => prices[r.s].forEach((v, j) => { const old = shown.prices[r.s]?.[j], d = v - old; if (v && old && d) flash($('liveTable').tBodies[0].rows[i].cells[1 + j], d); }));
    facts.forEach((f, i) => { const d = f[2] - shown.facts[i][2]; if (Math.abs(d) >= .005) flash($('liveFacts').children[i].lastElementChild, d); });
  }
  shown = { id: view + x.p.id, key, cells, facts, prices };
  $('liveNote').textContent = `${LIVE ? 'Tap a stock to see everything about it. Prices are checked every 5 seconds, from pre-market to after hours, and flash green when they rise and red when they fall. ' : ''}${ext ? 'Pre-market is the last price before 9:30 AM, against the previous close. Post-market is the latest price after the close, against that close, and starts at 4:00 PM. A dash means no price for it yet. ' : ''}The balance uses the regular market price: the shares in the last files you sent, plus cash${x.other ? ' and the bond at its last file price' : ''}. After a trade or a deposit, send the new positions so that it matches your broker.${rows.some(r => r.ownBeta) ? ' * Beta worked out here from one year of daily returns.' : ''}`;
}

/* ---------- one stock ---------- */
// Read from Yahoo when a stock is opened, and kept while the app is open.
let stockSel = null, stockTab = 'Overview', stockFrom = 'live', companies = {}, books = {}, days = {}, ask1 = null, fig = {}, study = null;
// The newest copy kept of a stock: the one that came with the holdings, or the last one this device read itself.
const kept = s => { const a = fig[s], b = store.get('stocks')?.[s]; return b && b.at > (a?.at || 0) ? { ...a, ...b } : a; };
const keepStock = s => { const c = companies[s], b = books[s]; if (!c?.at || !b?.at || c.error || b.error || !price(s)) return; const { busy, at, longBusinessSummary, officers, ...x } = c, { busy: _, at: at2, ...y } = b, l = Object.entries({ ...store.get('stocks'), [s]: { at, p: price(s), c: x, b: y } }).sort((a, b) => b[1].at - a[1].at).slice(0, 40); store.set('stocks', Object.fromEntries(l)); };
const showStock = s => { stockFrom = view === 'stock' ? stockFrom : view; stockSel = s; stockTab = 'Overview'; loadStock(s); go('stock'); };
async function loadStock(s) {
  if (!ask1) return;
  const get = async (box, name) => { const b = box[s]; if (b && !b.error && Date.now() - b.at < 10 * 60e3 || b?.busy) return; box[s] = { ...b, busy: true };
    try { box[s] = { ...await ask1[name](s), at: Date.now() }; } catch (e) { console.info(name, s, e.message); box[s] = { ...b, busy: false, error: e.message || 'no answer', at: b?.at || 0 }; } keepStock(s); if (stockSel === s) render(); };
  await Promise.all([get(companies, 'company'), get(books, 'statements'), get(days, 'range')]);
}
const amount = (v, cur = 'USD') => { if (v == null || !isFinite(v)) return '–'; const a = Math.abs(v), [d, u] = a >= 1e12 ? [1e12, 'T'] : a >= 1e9 ? [1e9, 'B'] : a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'K'] : [1, '']; return (v < 0 ? '−' : '') + (cur === 'USD' ? '$' : '') + num(a / d, a / d >= 100 || d === 1 ? 0 : a / d >= 10 ? 1 : 2) + u; };
const share = (v, d = 1) => v == null ? '–' : (v < 0 ? '−' : '') + num(Math.abs(v) * 100, d) + '%', times = v => v == null || !(v > 0) ? '–' : num(v, 1), dayOf = t => t ? new Date(t * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '–';
const FACTS = l => `<dl class="facts">${l.filter(Boolean).map(([k, v, small]) => `<div><dt>${k}</dt><dd>${v}${small ? `<small>${small}</small>` : ''}</dd></div>`).join('')}</dl>`;
const bar3 = (name, lo, hi, p, note = '') => lo == null || hi == null ? '' : `<div class="bar3"><p>${name}<small>${note}</small></p>${between(lo, hi, p)}</div>`;
function stockView(on, list) {
  const s = stockSel, q = data.quotes[s] || {}, h = on.rows.find(r => r.s === s), r = h || stock({ s, q: 0 }, baseIndex()), own1 = companies[s] || {}, old = own1.at ? null : kept(s), day1 = days[s] || {}, info = own1.at || !old?.c ? own1 : { ...calc.atPrice(old.c, old.p, r.p), at: old.at }, f = { ...r, ...Object.fromEntries(Object.entries(info).filter(([, v]) => v != null)) }, p = r.p;
  const fund = ['ETF', 'MUTUALFUND'].includes(info.type) || !ref.people?.[s] && !f.eps0 && !info.type, since1 = old?.c ? `Figures of ${new Date(old.at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}. Market cap and PE follow the price above. ` : '', wait = own1.busy && !own1.at ? since1 + 'Asking Yahoo Finance for newer ones.' : own1.error && !own1.at ? `${since1}Yahoo Finance did not give newer ones to this device (${esc(own1.error)}).${old ? '' : ' Open the stock again in a moment.'}` : LIVE || since1 ? since1 : 'The full figures are read live in the Chrome and iPhone versions. This page shows the saved ones.';
  fill('stockName', `${esc(r.name || s)}<small>${esc(s)}${ref.industries?.[s] ? ' · ' + esc(ref.industries[s]) : ''}</small>`);
  const before = shownStock?.s === s ? shownStock.p : null;
  fill('stockPrice', `<p class="now1"><b>${usd(p)}</b> <span>${pct(r.dayPct)}</span></p><p class="note">${r.pre ? `Pre-market ${usd(r.pre)}, ${pct(r.prePct)}. ` : ''}${r.post ? `Post-market ${usd(r.post)}, ${pct(r.postPct)}. ` : ''}${LIVE ? phase() + '.' : 'Saved price.'}</p>`);
  if (before && p !== before && $('stockPrice').animate) flash($('stockPrice').querySelector('b'), p - before);
  shownStock = { s, p };
  fill('stockTabs', (fund ? ['Overview'] : ['Overview', 'Executives', 'Financials']).map(t => `<button data-stab="${t}" aria-pressed="${t === stockTab}">${t}</button>`).join(''));
  $('stockTabs').hidden = fund; $('stockMain').hidden = stockTab === 'Financials'; $('stockMoney').hidden = stockTab !== 'Financials';
  if (stockTab === 'Financials') return money(s, f);
  // Where it is held.
  const held = list.map(x => [x, x.rows.find(y => y.s === s)]).filter(x => x[1] && !x[0].p.partOf);
  fill('stockOwn', held.length ? `<h3>Your holding</h3><table>${table(['Account', 'Shares', 'Value', 'Since bought'], held.map(([x, y]) => [esc(label(x.p)), num(y.q, y.q % 1 ? 2 : 0), `${usd(y.value, 0)}<small>${share(y.w)} of it</small>`, y.gainPct == null ? '<small>cost not known</small>' : `${pct(y.gainPct)}<small>${chg(y.gain)}</small>`]))}</table>` : '');
  const c = closes(s), m = closes(BENCH), i0 = c ? c.findIndex(v => v > 0) : -1;
  const lines = i0 < 0 ? [] : [{ label: s, color: 'var(--ink)', line: c.slice(i0).map(v => v / c[i0] - 1), main: true }, { label: BENCH, color: 'var(--m0)', line: m.slice(i0).map(v => v / m[i0] - 1) }];
  fill('stockKey', lines.map(l => `<i style="border-color:${l.color}"></i>${esc(l.label)}`).join(''));
  if (lines.length) drawChart(lines, data.hist.dates.slice(i0), { ...YTD_CHART, id: 'stockChart' });
  const al = c && calc.alpha(c, m, ref.tbill), sure = al && Math.abs(al.alpha) > al.range, sp = stdev(m), t = c && calc.falls(data.hist.dates.slice(i0), c.slice(i0)), foreign = info.financialCurrency && info.financialCurrency !== 'USD' ? info.financialCurrency : null, bank = /Bank|Credit|Capital Markets|Insurance|Financ/i.test(info.industry || ref.industries?.[s] || '') && !/Credit Services/.test(info.industry || '') || ref.lenders?.includes(s);
  const past200 = c?.filter(v => v > 0).slice(-200), avg200 = past200?.length === 200 ? past200.reduce((a, v) => a + v, 0) / 200 : null, facts1 = l => FACTS(l.map(x => x && (x[1] === '–' && !x[2] ? [x[0], `<i class="nil">${info.at ? 'not reported' : 'not read yet'}</i>`] : x)));
  const rev = (a, b) => a == null || !b ? '' : `${pct(a / b - 1)} in 90 days`;
  fill('stockBody', `${wait ? `<p class="note">${wait}</p>` : ''}
    <h3>Where the price stands</h3>${bar3('Today', q.lo ?? day1.lo, q.hi ?? day1.hi, p)}${bar3('Past 52 weeks', q.lo52 ?? day1.lo52 ?? old?.q?.lo52, q.hi52 ?? day1.hi52 ?? old?.q?.hi52, p)}${bar3('Analyst targets', f.tl, f.th, p, f.tm ? `average ${usd(f.tm)}, ${pct(f.tm / p - 1)} from here, ${f.n} analysts` : '')}
    ${fund ? facts1([['Fund size', amount(info.totalAssets)], ['Yield', share(info.yield)], ['Yearly cost', share(info.annualReportExpenseRatio, 2)]]) : `<h3>What you pay for it</h3>${facts1([['Market cap', amount(info.marketCap)], ['PE, past 12 months', f.tpe > 0 ? times(f.tpe) : f.teps < 0 ? 'Loss' : '–', f.teps < 0 ? 'it lost money, so there is no PE' : ''], ['PE, next 12 months', f.fpe > 0 ? times(f.fpe) : f.fpe < 0 ? 'Loss' : '–', f.fpe < 0 ? 'a loss is expected' : ''], !foreign && ['Price to sales', times(info.priceToSalesTrailing12Months)], foreign ? null : bank ? ['Price to book', times(info.priceToBook)] : ['EV to EBITDA', times(info.enterpriseToEbitda)], !bank && !foreign && ['Free cash flow yield', share(over1(info.freeCashflow, info.marketCap))]])}
    <h3>What analysts expect</h3>${facts1([['EPS, this year', f.eps0 == null ? '–' : num(f.eps0), rev(info.eps0, info.then0)], ['EPS, next year', f.eps1 == null ? '–' : num(f.eps1), rev(info.eps1, info.then1)], ['Revenue, this year', amount(f.rev0, f.revCur), info.growth0 == null ? '' : pct(info.growth0) + ' on last year'], ['Revenue, next year', amount(f.rev1, f.revCur), info.growth1 == null ? '' : pct(info.growth1) + ' on this year']])}`}
    <h3>How risky it is</h3>${facts1([['Beta, 1 year', num(al?.beta), info.yearly == null ? '' : `Yahoo, 5 years: ${num(info.yearly)}`], ['Alpha, 1 year', al ? `<span class="${sure ? tone(al.alpha) : ''}">${al.alpha < 0 ? '−' : '+'}${num(Math.abs(al.alpha) * 100, 0)}%</span>` : '–', al ? `give or take ${num(al.range * 100, 0)} points` : ''], ['Standard deviation', share(r.sd), `SPY ${share(sp)}`], ['Biggest drop, 1 year', t ? share(t.max) : '–'], ['Against its 200-day average', avg200 ? pct(p / avg200 - 1) : '–', avg200 ? '' : 'it has traded for less than 200 days'], !fund && ['Sold short', share(info.shortPercentOfFloat), info.dateShortInterest ? 'of the shares that trade, ' + dayOf(info.dateShortInterest) : '']])}
    <p class="note">Alpha is what the stock earned beyond what its beta explains, in a year. ${al && !sure ? 'Here the uncertainty is larger than the figure, so it may be only luck.' : ''}</p>
    ${fund ? '' : `<h3>How the business is doing</h3>${facts1([['Revenue growth', share(info.revenueGrowth), 'latest quarter, on a year ago'], !bank && ['Gross margin', share(info.grossMargins)], !bank && ['Operating margin', share(info.operatingMargins)], ['Net margin', share(info.profitMargins)], ['Return on equity', share(info.returnOnEquity)], !bank && ['Free cash flow', amount(info.freeCashflow, foreign || 'USD')], !bank && (info.totalCash ?? info.totalDebt) != null && [(info.totalCash || 0) >= (info.totalDebt || 0) ? 'Cash beyond its debt' : 'Debt beyond its cash', amount(Math.abs((info.totalCash || 0) - (info.totalDebt || 0)), foreign || 'USD')], ['Dividend', info.dividendYield ? share(info.dividendYield, 2) : info.at ? 'None' : '–', info.dividendYield && info.payoutRatio ? share(info.payoutRatio, 0) + ' of profit' : '']])}${foreign ? `<p class="note">Its accounts are in ${esc(foreign)}, not dollars, so the ratios that would mix the two are left out.</p>` : ''}
    <h3>Dates and owners</h3>${facts1([['Next results', dayOf(info.nextEarnings), info.guess ? 'expected, not confirmed' : ''], ['Beat forecasts', info.reports ? `${info.beats} of ${info.reports}` : '–', 'last quarters'], ['Last surprise', info.beat == null ? '–' : pct(info.beat)], ['Held by insiders', share(info.heldPercentInsiders)], ['Held by funds', share(info.heldPercentInstitutions)]])}`}`);
  // The four jobs. The biographies were written from the companies' own pages and filings.
  const who = ref.people?.[s], RUNS = { CFO: 'Runs finance', COO: 'Runs operations', CIO: 'Runs technology' }, JOB = { CEO: 'Chief executive', CFO: 'Chief financial officer', COO: 'Chief operating officer', CIO: 'Chief information officer' };
  $('stockPeople').previousElementSibling.hidden = fund;
  fill('stockPeople', fund ? '' : who ? `${['CEO', 'CFO', 'COO', 'CIO'].map(j => { const l = who.p.filter(x => x.role === j); return l.length ? l.map(x => `<details><summary><span>${x.closest ? RUNS[j] : /investment/i.test(x.title) && j === 'CIO' ? 'Chief investment officer' : JOB[j]}</span><b>${esc(x.name)}</b></summary><p><b>${esc(x.title)}${x.since ? `, since ${esc(x.since)}` : ''}.</b> ${x.closest ? `The company names no ${JOB[j].toLowerCase()}. This is the person closest to that job. ` : ''}${x.bio ? esc(x.bio) : 'No reliable biography was found.'}</p></details>`).join('') : `<p class="none1"><span>${JOB[j]}</span>${who.why?.[j] ? esc(who.why[j]) : who.open?.includes(j) ? 'Still being looked up' : who.one?.includes(j) ? 'Nobody is named in the company list we could read' : who.unnamed?.includes(j) ? 'The company has this job but does not publish the name' : 'The company names nobody in this job'}</p>`; }).join('')}${who.note ? `<p class="note">${esc(who.note)}</p>` : ''}<p class="note">Tap a name to read the biography. Checked in late December 2026.</p>` : `${(info.officers || []).map(o => `<p class="none1"><span>${esc(o.title)}</span>${esc(o.name)}</p>`).join('') || '<p class="note">The names have not reached this device yet.</p>'}`);
}
let shownStock = null;
const over1 = (a, b) => a == null || !b ? null : a / b;
function money(s, f) {
  const live1 = books[s], old = live1?.annual?.length ? null : kept(s), b = old?.b ? { ...old.b, busy: live1?.busy } : live1;
  if (!b?.annual?.length) return fill('stockMoney', `<p class="note">${b?.busy ? 'Reading the statements from Yahoo Finance.' : LIVE ? 'Yahoo Finance has no statements for this stock right now. Open it again in a moment.' : 'The statements are read live in the Chrome and iPhone versions.'}</p>`);
  const staff = ref.staff?.[s] || {}, cols = calc.periods(b, staff, companies[s]?.fullTimeEmployees ?? kept(s)?.c?.fullTimeEmployees), R = cols.map(calc.ratios4), n = cols.length, cur = b.cur || 'USD';
  const head = ['', ...cols.map((c, i) => `${i === n - 1 ? 'Now' : (c?.ago ?? n - 1 - i) === 1 ? '1 year ago' : `${c?.ago ?? n - 1 - i} years ago`}<small>${c ? c.last12 ? '12 months to ' + new Date(c.d + 'T12:00').toLocaleDateString('en-US', { month: 'short', year: '2-digit' }).replace(' ', " '") : 'year to ' + new Date(c.d + 'T12:00').toLocaleDateString('en-US', { month: 'short', year: '2-digit' }).replace(' ', " '") : 'no data'}</small>`)];
  const line = (name, fn, show) => [name, ...cols.map((c, i) => c ? (v => v == null ? '–' : show(v))(fn(c, R[i])) : '–')], cash = v => amount(v, cur), x2 = v => num(v), pc1 = v => share(v);
  const block = (title, rows, note = '') => { const l = rows.filter(r => r.slice(1).some(v => v !== '–')); return l.length ? `<h3>${title}</h3><table class="four">${table(head, l)}</table>${note ? `<p class="note">${note}</p>` : ''}` : ''; };
  const short = R.every(r => r.current == null);
  fill('stockMoney', `${cur !== 'USD' ? `<p class="note">All money figures are in ${esc(cur)}, the currency of the company's accounts.</p>` : ''}
    ${short ? '<p class="note">This company does not split its balance sheet into current and long-term, as is usual for banks and lenders, so it has no current ratio or acid test.</p>' : ''}
    ${block('Can it pay its bills?', [line('Current ratio', (c, r) => r.current, x2), line('Acid test', (c, r) => r.acid, x2), line('Cash ratio', (c, r) => r.cash, x2), line('Working capital', (c, r) => r.working, cash)], 'Current ratio: what it can turn into cash within a year, divided by what it must pay within a year. Acid test: the same without the inventory. Above 1 means it is covered.')}
    ${block('How much does it owe?', [line('Debt to equity', (c, r) => r.debtEquity, x2), line('Liabilities to assets', (c, r) => r.liabAssets, pc1), line('Debt to EBITDA', (c, r) => r.debtEbitda, x2), line('Interest covered', (c, r) => r.cover, v => num(v, 1) + '×')], 'Interest covered: how many times the operating profit pays the interest.')}
    ${block('How much does it earn?', [line('Gross margin', (c, r) => r.gross, pc1), line('Operating margin', (c, r) => r.operating, pc1), line('Net margin', (c, r) => r.net, pc1), line('Return on equity', (c, r) => r.roe, pc1), line('Return on assets', (c, r) => r.roa, pc1), line('Sales to assets', (c, r) => r.turnover, x2)])}
    ${block('Per employee', [line('Net income', (c, r) => r.perHead, cash), line('Revenue', (c, r) => r.salesHead, cash), line('Employees', c => c.staff, v => num(v, 0))], Object.keys(staff).length ? 'Companies count their employees once a year, so "Now" uses the latest count. A dash means no count was found for that year.' : 'Past employee counts have not reached this device yet.')}
    ${block('Income statement', [line('Revenue', c => c.OperatingRevenue, cash), line('Gross profit', c => c.GrossProfit, cash), line('Operating income', c => c.OperatingIncome, cash), line('Net income', c => c.NetIncomeCommonStockholders, cash), line('Free cash flow', c => c.FreeCashFlow, cash)])}
    ${block('Balance sheet', [line('Cash and short-term', c => c.CashCashEquivalentsAndShortTermInvestments, cash), line('Receivables', c => c.AccountsReceivable, cash), line('Inventory', c => c.Inventory, cash), line('Current assets', c => c.CurrentAssets, cash), line('Total assets', c => c.TotalAssets, cash), line('Current liabilities', c => c.CurrentLiabilities, cash), line('Total debt', c => c.TotalDebt, cash), line('Total liabilities', c => c.TotalLiabilitiesNetMinorityInterest, cash), line('Equity', c => c.StockholdersEquity, cash)], cols.at(-1)?.sheetDay ? `The balance sheet under "Now" is the latest one, of ${longDay(cols.at(-1).sheetDay)}, ${cols.at(-1).sheetDay.slice(0, 4)}.` : '')}
    ${old ? `<p class="note">Statements read on ${new Date(old.at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}.${live1?.busy ? ' Asking Yahoo Finance for newer ones.' : live1?.error ? ` Yahoo Finance did not give newer ones to this device (${esc(live1.error)}).` : ''}</p>` : ''}<p class="note">The statements come from Yahoo Finance and the ratios are worked out here from them. A dash means the company does not report it, or that the ratio has no meaning, as when its debts are larger than everything it owns.</p>`);
}

// Money that went into the bond, for the portfolio shown without it: not a withdrawal, not a loss, so it always has its own words.
const rise = g => g.value - g.start - (g.moved || 0);
// Contributions and gains side by side. The YTD return never includes contributions; this table shows both.
const grown = x => x.p.flow?.year === thisYear() ? { ...x.p.flow, value: x.value, ytd: x.ytd } : null;
function growth(list) {
  let year = thisYear(), rows = list.map(x => ({ x, g: grown(x) })).filter(r => r.g);
  const past = years[year - 1], old = !rows.length && past;
  if (old) { year -= 1; rows = list.map(x => ({ x, g: past.accounts[x.p.id]?.growth })).filter(r => r.g); }
  $('growth').hidden = !rows.length;
  if (!rows.length) return;
  const ours = rows.filter(r => OURS.has(r.x.p.id)), sum = k => ours.reduce((a, r) => a + r.g[k], 0);
  const top = Math.max(...rows.map(r => Math.max(r.g.value, r.g.start + r.g.added)));
  $('growthTitle').textContent = `Total growth in ${year}, with contributions`;
  if (ours.length) {
    const g = { start: sum('start'), added: sum('added'), value: sum('value') }, up = rise(g);
    fill('growthSum', `<h3>${esc(own.oursName)} together</h3><dl>
      <div><dt><i class="b-start"></i>Dec 31, ${year - 1}</dt><dd>${usd(g.start, 0)}</dd></div>
      <div><dt><i class="b-add"></i>Money added</dt><dd>${plus(g.added)}</dd></div>
      <div><dt><i class="${up < g.added ? 'b-loss' : 'b-gain'}"></i>${up < g.added ? 'Investment loss' : 'Investment gain'}</dt><dd>${chg(up - g.added)}</dd></div>
      <div><dt>${old ? 'Year end' : 'Now'}</dt><dd>${usd(g.value, 0)}<small>${pct(up / g.start)} total growth</small></dd></div></dl>${stack(g, Math.max(g.value, g.start + g.added))}`);
  }
  fill('grown', table(['Account', '', `Dec 31, ${year - 1}`, 'Money added', 'Gain or loss', old ? 'Year end' : 'Now', 'Total growth', 'Return (YTD)'], rows.map(({ x, g }) => {
    const up = rise(g);
    return [esc(label(x.p)), stack(g, top), usd(g.start, 0), plus(g.added) + (g.moved ? `<small>${usd(-g.moved, 0)} moved into the bond</small>` : ''), chg(up - g.added), `<b>${usd(g.value, 0)}</b>`, `${chg(up)}<small>${g.start * 5 > g.added ? pct(up / g.start) : 'mostly new money'}</small>`, pct(g.ytd)];
  })));
  const out = list.filter(x => !x.p.compare && !rows.some(r => r.x === x)).map(x => label(x.p));
  $('growthNote').textContent = `Total growth is money added plus gains. Return counts only what the investments earned, so it is the one to compare with SPY. Money added is net of withdrawals and includes money moved from other accounts.${out.length ? ` Not shown, because their deposits are not known: ${out.join(', ')}.` : ''}`;
}
const plus = v => (v > 0 ? '+' : '') + usd(v, 0);
const table = (head, rows) => `<thead><tr>${head.map((h, i) => `<th scope="col" class="${i ? '' : 'name'}">${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${i ? '' : ' class="name"'}>${c}</td>`).join('')}</tr>`).join('')}</tbody>`;
// One bar: what was there, what was added, what was earned. A loss is the end of the bar that is gone.
function stack(g, top) {
  const gain = rise(g) - g.added, start = g.start + (g.moved || 0), w = v => (Math.max(0, v) / top * 100).toFixed(2) + '%';
  const base = gain < 0 && g.added < -gain ? [g.value, 0] : [start, g.added + Math.min(0, gain)];
  return `<span class="stack" aria-hidden="true"><i class="b-start" style="width:${w(base[0])}"></i><i class="b-add" style="width:${w(base[1])}"></i><i class="${gain < 0 ? 'b-loss' : 'b-gain'}" style="width:${w(Math.abs(gain))}"></i></span>`;
}
// Short explanations behind the question marks.
const HELP = {
  '1 month': 'What the investments earned over the last month. Money added or taken out is not counted.',
  '3 months': 'What the investments earned over the last three months. Money added or taken out is not counted.',
  'Since bought': 'What a stock has gained or lost against the average price paid for it, at the live price. Shares already sold are not in it.',
  'Trade to date': 'The same for a whole semi portfolio: its value now against what was paid on the day of the trade.',
  'YTD': 'Year to date: what the investments earned since the last close of the previous year, or since the account opened.',
  'Against SPY': 'Your return this year minus the return of SPY, the S&P 500 fund, over the same dates and with its dividends. Plus means you beat the market. One point is one percent.',
  'Best month': 'The best calendar month of the past year, or of the whole history where it is known. The current month counts so far.',
  'Worst month': 'The worst calendar month of the past year, or of the whole history where it is known. The current month counts so far.',
  'Biggest drop': 'Also called maximum drawdown: the largest fall from a high point to the low that followed, in the past year.',
  'Below the high': 'How far the account is now below its highest point of the past year, without counting deposits. Zero means it is at its high.',
  'Std deviation': 'How bumpy the ride is, for what you hold today. At 20%, a year within about 20 points above or below its average is normal. SPY is the yardstick. Cash and bonds count as not moving.',
  'Beta': 'How much the account tends to move when the market moves. At 1.5, a 10% fall in SPY would go with a fall of about 15%. Cash and bonds count as zero.',
  'Bad day': 'In the past year, 1 trading day in 20 would have lost this much or more with what you hold today. That is about one day a month. It is not the worst that can happen. Professionals call it value at risk.',
  'Average bad day': 'The average loss on those worst days, 1 in 20. It shows how bad it gets when a day goes wrong. Professionals call it expected shortfall.',
  'Follows the market': 'How much of your ups and downs come from the whole market. The rest comes from the stocks and sectors you chose. Professionals call it R-squared.',
  'Correlation': 'The average correlation between your stocks. At 1 they all move as one, at 0 each goes its own way. Lower means your stocks protect each other better.',
  'Market falls 20%': 'Your beta times a 20% fall in SPY. It is an estimate: your stocks can fall more or less than their beta says.',
  'Worst day': 'The largest loss in a single day in the past year.',
  'Sharpe': 'Return above a safe Treasury bill for each unit of ups and downs. Higher is better. Compare it with SPY beside it. Under one year or so of data it is only a rough guide.',
  'Sortino': 'Like Sharpe, but it counts only the downs, not the ups. Higher is better. Compare it with SPY beside it.',
  'SPY Sharpe': "SPY's Sharpe ratio over the same dates. If yours is higher, you were paid better for the risk you took.",
  'SPY Sortino': "SPY's Sortino ratio over the same dates.",
  'Forward PE': 'Price paid for each dollar of profit that analysts expect over the coming year. Lower is cheaper. Companies expected to lose money are left out.',
  'Trailing PE': 'Price paid for each dollar of profit already earned in the last 12 months. Companies that lost money are left out.',
  'Expected EPS growth': 'How much analysts expect the profits per share of your stocks to grow next fiscal year.',
  'Upside to target': "How far your stocks would rise if each reached the average Wall Street price target. It is analysts' opinion, and targets are often missed.",
  'Largest holding': 'The stock with the most money in it, as a share of the whole account. Above 10% in one stock is commonly seen as concentrated.',
  'Top 5': 'The five largest holdings together, as a share of the whole account.',
  'Behaves like': 'How many equal-sized stocks would be as spread out as yours. If you own 16 but it says 9, a few large ones dominate.',
  'Largest sector': 'The broad part of the economy with the most money in it, as a share of the whole account. Funds are split into the sectors they hold.',
  'Largest industry': 'A finer cut than the sector: for example, semiconductors and software are both in Technology. Funds are kept as one group.',
  'Cash and bonds': 'The share of the account that is not in stocks or stock funds.',
  'Positive months': 'The share of months that ended with a gain.',
  "Share of SPY's gains": 'In the months when SPY rose, how much the account rose for each dollar SPY gained. At 110%, it rose 1.10 times as much.',
  "Share of SPY's losses": 'In the months when SPY fell, how much the account fell for each dollar SPY lost. Below 100% means it lost less. Lower is better.',
  'Turnover': 'How much of the account was replaced in the year: the smaller of what was bought and what was sold, divided by the average value. At 100%, everything was replaced once.',
  'Costs': 'Commissions and fees on the trades of the year, and their share of the average value.',
};
const ask = k => HELP[k] ? `${k}<button class="q" data-help="${esc(k)}" aria-label="What is ${esc(k)}?">?</button>` : k;
const isReal = x => !!x.real && !x.real.est;
const GROUPS = {
  'Returns': 'Lines marked "estimate" are not rebuilt from every trade, so best and worst month are shown only for the others.',
  'Valuation': 'Stocks only, without cash and bonds, from the analyst data on Yahoo Finance. A small percentage under a figure is the part of the stocks it covers, when that is below 95%.',
  'Concentration': 'Shares of the whole account, cash and bonds included.',
};
// Percentages from before an account was really funded come from pocket money, so months, falls and ratios start there.
const from = x => x.p.real?.funded, solid = x => from(x) ? x.track.map((v, i) => data.hist.dates[i] < from(x) ? null : v) : x.track;
// A market fund with its dividends put back in, from one dollar on the first date.
const fundIndex = m => calc.withDividends(data.hist.dates, closes(m), data.hist.div?.[m] || (m === BENCH ? ref.spyDividends : []));
const spyIndex = () => fundIndex(BENCH);
const lineFrom = (m, i) => { const t = fundIndex(m); return t.slice(i).map(v => v / t[i] - 1); };
// Where the money is, by sector beside SPY, by industry group and by company size. Shares of the whole account.
function spread(x, paper) {
  const p0 = v => v == null ? '–' : v && Math.abs(v) < .005 ? '<1%' : num(v * 100, 0) + '%', rest = [[cashName(x), x.cash / x.value], ['Bonds', x.other / x.value]].filter(a => Math.abs(a[1]) > .0005);
  const by = map => calc.mix(x.rows, x.value, map)?.sectors || [], own = by(ref.sectors), spy = ref.sectors.SPY || {};
  let all = [...own, ...Object.keys(spy).filter(k => !own.some(o => o[0] === k)).map(k => [k, 0])].map(([k, w]) => [k, w, spy[k] || 0]);
  // On paper, sectors that are small in both go in one line.
  if (paper) { const tiny = all.filter(a => a[1] < .015 && a[2] < .05); if (tiny.length > 1) all = [...all.filter(a => !tiny.includes(a)), [`${tiny.length} smaller sectors`, ...[1, 2].map(k => tiny.reduce((t, a) => t + a[k], 0))]]; }
  const sectors = [...all, ...rest.map(([k, w]) => [k, w, 0])];
  let groups = by(ref.industries || {}).map(([k, w]) => [k.replace(' - ', ', '), w]);
  if (groups.length > 12) groups = [...groups.slice(0, 11), [`${groups.length - 11} smaller groups`, groups.slice(11).reduce((a, g) => a + g[1], 0)]];
  const size = Object.fromEntries(x.rows.map(r => { const b = ref.size?.[r.s]; return [r.s, b == null ? 'Funds' : b >= 200 ? 'Giant, over $200 billion' : b >= 10 ? 'Large, $10 to $200 billion' : b >= 2 ? 'Medium, $2 to $10 billion' : 'Small, under $2 billion']; }));
  const bars = (rows, two) => { const top = Math.max(...rows.map(r => Math.max(r[1], two ? r[2] : 0)), .01); return `<div class="mix${two ? ' two' : ''}">${two ? '<b>Sector</b><i></i><b>Account</b><b>SPY</b>' : ''}${rows.map(([k, w, v]) => `<span>${esc(k)}</span><i><u style="width:${(Math.max(0, w) / top * 100).toFixed(1)}%"></u></i><span>${p0(w)}</span>${two ? `<span class="vs">${p0(v)}</span>` : ''}`).join('')}</div>`; };
  const block = { sector: `<h3>Diversification by sector</h3>${bars(sectors, true)}`, industry: `<h3>Diversification by industry group</h3>${bars([...groups, ...rest])}`, size: `<h3>Diversification by company size</h3>${bars([...by(size), ...rest])}` };
  return paper ? block : `<div class="pair"><div>${block.sector}</div><div>${block.industry}</div></div>${block.size}`;
}
const tag = x => x.traded ? 'since ' + longDay(x.traded) : x.p.ytdUnknown === thisYear() ? 'not known yet' : isReal(x) ? x.real.since ? 'since ' + x.real.since : '' : 'estimate';
const fundedTag = x => from(x) ? 'since ' + x.p.real.fundedLabel : tag(x);
const nameCell = (x, note = '') => `<button class="pick" data-id="${esc(x.p.id)}">${esc(label(x.p))}</button>${note ? `<small>${note}</small>` : ''}`;

/* ---------- portfolio risk ---------- */
const SHOCKS = [-.1, -.2, -.35], ONE = -.3;
const p1 = v => v == null ? '–' : num(v * 100, 1) + '%';
// What the account itself went through, beside SPY over the same dates. Only where its own history is known.
function lived(x, all) {
  if (!x.p.real && x !== all) return null;
  const t = solid(x), spy = spyIndex().map((v, i) => t[i] == null ? null : v), days = t.filter(v => v != null).length;
  return { own: calc.falls(data.hist.dates, t), spy: calc.falls(data.hist.dates, spy), days, ...(isReal(x) && { ratio: calc.ratios(t, ref.tbill), spyRatio: calc.ratios(spy, ref.tbill) }) };
}
const onDay = d => d ? new Date(d + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';
function riskView(x, list, all) {
  const spy = closes(BENCH), r = calc.risk(x.rows, x.value, spy, true), m = calc.mix(x.rows, x.value, ref.sectors), l = lived(x, all), idx = calc.risk([{ s: BENCH, c: spy, value: 1 }], 1, spy);
  $('riskName').textContent = label(x.p);
  const hit = (v, d = 1) => v == null ? '–' : `${pct(v, d)}<small>${chg(v * x.value)}</small>`, vs = v => `<small>SPY ${v}</small>`;
  const cards = (id, c) => fill(id, c.map(([k, v]) => `<div><dt>${ask(k)}</dt><dd>${v}</dd></div>`).join(''));
  $('riskSum').innerHTML = x.beta == null ? '' : `If the market fell 20%, this portfolio would lose about <b class="down">${usd(Math.abs(x.beta * SHOCKS[1] * x.value), 0)}</b>, or ${p1(Math.abs(x.beta * SHOCKS[1]))}.`;
  cards('riskNow', [['Beta', num(x.beta) + vs('1.00')], ['Std deviation', p1(x.sd) + vs(p1(stdev(spy)))],
    ...(r ? [['Bad day', hit(r.bad) + vs(pct(idx.bad))], ['Average bad day', hit(r.tail) + vs(pct(idx.tail))], ['Follows the market', num(r.market * 100, 0) + '%'], ['Correlation', r.alike == null ? '–' : num(r.alike, 2)]] : []),
    ...(m ? [['Largest holding', `${p1(m.big[1])}<small>${esc(m.big[0])}</small>`], ['Behaves like', `${num(m.equal, 0)} stocks<small>owns ${m.n}</small>`]] : []), ['Cash and bonds', p1((x.cash + x.other) / x.value) + loan(x)]]);
  // With a margin loan the stocks are worth more than the account, so the loss can pass 100% and leave money owed.
  const most = -Math.max(1, x.shares / x.value);
  fill('riskFalls', table(['If this happens', 'Loss', 'Loss, $'], [...SHOCKS.map(s => [`The market falls ${-s * 100}%`, pct(x.beta == null ? null : Math.max(most, x.beta * s)), chg(x.beta == null ? null : Math.max(most, x.beta * s) * x.value)]),
    ...(m ? [[`Only ${esc(m.big[0])} falls ${-ONE * 100}%<small>your largest holding</small>`, pct(m.big[1] * ONE), chg(m.big[1] * ONE * x.value)]] : [])]));
  if (r) {
    const rows = r.share.slice(0, 10), rest = r.share.slice(10), top = Math.max(...rows.map(a => Math.max(a.w, a.part)), .01), add = k => rest.reduce((a, b) => a + b[k], 0);
    if (rest.length) rows.push({ s: `${rest.length} others`, w: add('w'), part: add('part') });
    const bar = (v, c) => `<i class="${c}" style="width:${(Math.min(1, Math.max(0, v) / top) * 100).toFixed(1)}%"></i>`;
    fill('riskShare', table(['Stock', '', 'Money', 'Risk'], rows.map(a => [esc(a.s), `<span class="duo" aria-hidden="true">${bar(a.w, 'b-start')}${bar(a.part, 'b-gain')}</span>`, p1(a.w), `<b>${p1(a.part)}</b>`])));
  } else fill('riskShare', '');
  $('riskPast').hidden = !l?.own;
  if (l?.own) cards('riskLived', [['Biggest drop', pct(l.own.max) + vs(pct(l.spy.max))], ['Below the high', pct(l.own.now) + vs(pct(l.spy.now))], ['Worst day', `${pct(l.own.worst[1])}<small>${onDay(l.own.worst[0])}</small>`],
    ...(l.ratio ? [['Sharpe', num(l.ratio.sharpe) + vs(num(l.spyRatio.sharpe))], ['Sortino', num(l.ratio.sortino) + vs(num(l.spyRatio.sortino))]] : [])]);
  const first = l?.own && data.hist.dates[solid(x).findIndex(v => v != null)], day = d => new Date(d + 'T12:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  $('riskPastNote').textContent = !l?.own ? '' : `Since ${day(first)}, with SPY over the same dates.${x === all || !isReal(x) ? ' These are estimates, because not every trade of the year is known.' : ''}${l.days < 240 ? ' That is less than a year, so read them only as a rough guide.' : ''}${past[x.p.id] ? ' The History tab covers more years, so its figures are different.' : ''}`;
  $('riskNote').textContent = `The first figures describe what you hold today, using the past year of prices. Beta uses Yahoo's 5 years of monthly prices. They are not what the account earned or lost.${x.other ? ' The bond has no daily price and counts as not moving, so the real risk is higher.' : ''}${l?.own ? '' : " This account's own drops are not shown, because its past trades are not known."} The market is SPY, the S&P 500 fund. Losses in a real fall can be larger.`;
  const day1 = v => v ? `${pct(v.worst[1])}<small>${onDay(v.worst[0])}</small>` : '–', fall = f => f ? [pct(f.max), pct(f.now), day1(f)] : ['–', '–', '–'];
  // SPY from the day the longest known account line starts, so its figures match the ones on the accounts' own screens.
  const start = Math.min(...list.filter(isReal).map(y => solid(y).findIndex(v => v != null)).filter(i => i >= 0), baseIndex()), line = spyIndex().map((v, i) => i < start ? null : v), whole = calc.falls(data.hist.dates, line), wr = calc.ratios(line, ref.tbill);
  fill('riskAll', table(['Portfolio', ...['Beta', 'Std deviation', 'Market falls 20%', 'Bad day', 'Biggest drop', 'Below the high', 'Worst day', 'Sharpe', 'Sortino'].map(ask)], [...[...list, all].map(y => { const q = calc.risk(y.rows, y.value, spy), w = part(() => lived(y, all)), big = y.beta == null ? null : y.beta * SHOCKS[1];
    return [nameCell(y, y.p.real || y === all ? fundedTag(y) : 'past not known'), num(y.beta), p1(y.sd), big == null ? '–' : `${pct(big)}<small>${chg(big * y.value)}</small>`, q ? pct(q.bad) : '–', ...fall(w?.own), num(w?.ratio?.sharpe), num(w?.ratio?.sortino)]; }),
    ['SPY', '1.00', p1(stdev(spy)), pct(SHOCKS[1]), pct(idx.bad), ...fall(whole), num(wr?.sharpe), num(wr?.sortino)]]));
}
/* ---------- private analysis, never part of a client sheet ---------- */
let privateOf = () => null, shownStudy = null, allFigures = false; const unfolded = new Set();
function analysisParts(x, list, all) {
  const F = { num, usd, esc, table, onDay }, spy = closes(BENCH), f = fallNow();
  const held = study?.accounts?.[x.p.id]?.q, now = Object.fromEntries(x.rows.map(r => [r.s, r.q])), moved = held && [...new Set([...Object.keys(held), ...Object.keys(now)])].reduce((t, s) => t + Math.abs((now[s] || 0) - (held[s] || 0)) * (price(s) || 0), 0) / x.value > .02;
  const c = y => ({ x: y, saved: study, spy, dates: data.hist.dates, name: label(y.p) });
  return { one: analysis(F, { ...c(x), moved, year: thisYear(), now: quoteTime(), funded: from(x) && x.p.real.fundedLabel, fall: calc.yearOf(x.rows, x.value, data.hist.dates), companies: s => companies[s]?.at ? { ...kept(s)?.c, ...companies[s] } : { ...kept(s)?.c, at: kept(s)?.at }, plan: f && { steps: f.plan.steps, peak: f.peak[1], down: f.down } }),
    all: () => comparison(F, [...list, all].map(c)), test: () => tested(F, study) };
}
// A saved part that cannot be read never leaves another account's page on the screen: the live part is shown without it.
function analysisOf(...v) { try { const a = analysisParts(...v); return { one: a.one, all: a.all(), test: a.test() }; } catch (e) { console.error(e); const kept1 = study; study = null; try { const a = analysisParts(...v); return { one: a.one, all: a.all(), test: a.test() }; } finally { study = kept1; } } }
function analysisView(x, list, all) {
  $('anaName').textContent = label(x.p); $('anaSheet').dataset.id = x.p.id; for (const k of ['anaBody', 'anaAll', 'anaTest']) if (shownStudy !== x.p.id) { fill(k, ''); unfolded.clear(); } shownStudy = x.p.id;
  const a = analysisOf(x, list, all);
  fill('anaBody', a.one.plain.join('') + '<h2 class="more2">The figures behind it</h2><p class="small">Only if you want them. Tap a line to open it.</p>' + folded(a.one, unfolded));
  fill('anaAll', folded(a.all, unfolded)); fill('anaTest', folded(a.test, unfolded) + FINE);
}
// The accounts side by side only go on the sheet of the combined portfolio, so a sheet of one account never shows another's.
function privateSheet(x, list, all) {
  const a = analysisOf(x, list, all), date = new Date(quoteTime()).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric', year: 'numeric' });
  fill('privPaper', `<p class="private">${PRIVATE}</p><div class="head"><h2>${esc(label(x.p))}: ${allFigures ? 'analysis' : 'analysis in simple words'}</h2><p class="small">${date}</p></div>${a.one.plain.join('')}${allFigures ? `<section class="blk keep"><h2>The figures behind it</h2></section>${a.one.join('')}${x === all ? a.all.join('') : ''}${a.test.join('')}` : ''}${allFigures ? FINE : FINE1}`);
  return label(x.p);
}
function stats(list, all) {
  const dates = data.hist.dates, b = baseIndex(), spy = spyIndex(), rows = [...list, all];
  const month = m => m ? `${pct(m[1])}<small>${monthName(m[0])}</small>` : '–';
  // With several years of history, the best and worst month come from all of it, so they carry the year.
  const ends = (x, r) => {
    const l = longRun(x)?.sort((a, b) => b[1] - a[1]), full = m => `${pct(m[1])}<small>${monthName(m[0])}</small>`;
    return l ? [full(l[0]), full(l.at(-1))] : [month(r.best), month(r.worst)];
  };
  const pts = v => sign(v, a => num(a * 100, 1) + ' pts'), p0 = (v, d = 1) => v == null ? '–' : num(v * 100, d) + '%';
  const part = (o, f) => o.v == null ? '–' : f(o.v) + (o.part < .95 ? `<small>${num(o.part * 100, 0)}% covered</small>` : '');
  let head, body;
  if (group === 'Returns') {
    head = ['1 month', '3 months', 'YTD', 'Against SPY', 'Best month', 'Worst month'];
    body = rows.map(x => { if (x.traded) { const i = Math.max(0, dates.findIndex(d => d >= x.traded) - 1), a = spy.at(-1) / spy[i] - 1; return [nameCell(x, 'trade to date, ' + tag(x)), '–', '–', pct(x.ytd), pts(x.ytd - a), '–', '–']; } const r = x.p.ytdUnknown === thisYear() ? null : calc.returns(dates, x.track, spy, b, isReal(x)); if (r && from(x)) { const m = calc.returns(dates, solid(x), spy, b, true); r.best = m?.best; r.worst = m?.worst; } return [nameCell(x, tag(x)), ...(r ? [pct(r.m1), pct(r.m3), pct(r.ytd), pts(r.ahead), ...ends(x, r)] : head.map(() => '–'))]; });
    const s = calc.returns(dates, spy, spy, b, true);
    body.push(['SPY<small>with dividends</small>', pct(s.m1), pct(s.m3), pct(s.ytd), '–', month(s.best), month(s.worst)]);
  } else if (group === 'Valuation') {
    head = ['Forward PE', 'Trailing PE', 'Expected EPS growth', 'Upside to target'];
    body = rows.map(x => { const v = calc.valuation(x.rows); return [nameCell(x), part(v.fpe, a => num(a, 1)), part(v.tpe, a => num(a, 1)), part(v.growth, a => pct(a)), part(v.up, a => pct(a))]; });
    if (ref.sp500) { const m = ref.sp500; body.push(['S&amp;P 500', num(m.fpe, 1), num(m.tpe, 1), pct(m.growth), pct(m.up)]); }
  } else {
    head = ['Largest holding', 'Top 5', 'Behaves like', 'Largest sector', 'Largest industry', 'Cash and bonds'];
    body = rows.map(x => { const m = calc.mix(x.rows, x.value, ref.sectors), g = calc.mix(x.rows, x.value, ref.industries || {}).sector; return [nameCell(x), `${esc(m.big[0])}<small>${p0(m.big[1])}</small>`, p0(m.top5, 0), `${num(m.equal, 0)} stocks<small>owns ${m.n}</small>`, `${esc(m.sector[0])}<small>${p0(m.sector[1], 0)}</small>`, `${esc(g[0].replace(' - ', ', '))}<small>${p0(g[1], 0)}</small>`, p0((x.cash + x.other) / x.value, 0) + loan(x)]; });
  }
  fill('groups', Object.keys(GROUPS).map(g => `<button data-group="${g}" aria-pressed="${g === group}">${g}</button>`).join('') + '<button data-go="risk">Portfolio risk ›</button>');
  fill('statTable', table(['Account', ...head.map(ask)], body));
  $('statNote').textContent = group === 'Returns' && own.returnsNote || GROUPS[group];
}
// One help bubble for the page, placed next to the question mark in use.
function help(q) {
  const box = $('help');
  box.hidden = !q;
  if (!q) return;
  box.innerHTML = `<b>${q.dataset.help}</b>${HELP[q.dataset.help]}`;
  const r = q.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight, below = r.bottom + 8 + h < innerHeight;
  box.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  box.style.top = (below ? r.bottom + 8 : r.top - h - 8) + 'px';
}
const monthName = (m, month = 'long') => new Date(m + '-15T12:00').toLocaleDateString('en-US', { month, year: 'numeric' });
const longRun = x => past[x.p.id] && calc.extend(past[x.p.id].months, data.hist.dates, x.track, spyIndex(), ref.tbill);
// The deepest fall on daily values, where the long record has them. Month-ends alone hide part of a fall.
const deepest = (x, l) => { const o = past[x.p.id]?.daily, t = o && calc.falls(data.hist.dates, x.track), m = o && calc.falls(data.hist.dates, spyIndex().map((v, i) => x.track[i] == null ? null : v)); return o ? [Math.min(o.own, t?.max ?? 0), Math.min(o.spy, m?.max ?? 0)] : [1, 2].map(k => calc.drops(l, k)[0].depth); };
// Rolling returns count full months only, so the running month waits until it ends.
const fullMonths = l => l.at(-1)[0] === new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).slice(0, 7) ? l.slice(0, -1) : l;
// Value of one dollar at each month-end, starting the month before the first.
function growthPath(l) {
  const [y, m] = l[0][0].split('-').map(Number), start = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  return { ends: [start, ...l.map(x => x[0])].map(x => x + '-28'), path: k => l.reduce((a, x) => [...a, a.at(-1) * (1 + x[k])], [1]).map(v => v - 1) };
}
// The History tab, for an account with several years of monthly returns.
function longView(x) {
  const l = longRun(x), on = !!l && sub === 'past';
  $('subs').hidden = !l;
  $('screens').dataset.sub = on ? 'past' : 'now';
  if (!l) return;
  fill('subs', [['now', 'This year'], ['past', 'History']].map(([k, t]) => `<button data-sub="${k}" aria-pressed="${(sub === 'past') === (k === 'past')}">${t}</button>`).join(''));
  if (!on) return;
  const me = esc(label(x.p)), n = l.length, p1 = v => v == null ? '–' : sign(v, a => num(a * 100, 1) + '%'), p0 = v => num(v * 100, 0) + '%', first = monthName(l[0][0]);
  const total = [1, 2].map(k => l.reduce((a, m) => a * (1 + m[k]), 1)), s = [1, 2].map(k => calc.monthly(l, k)), d = [1, 2].map(k => calc.drops(l, k));
  const since = [1, 2].map(k => calc.perYear(l, n, k));
  fill('longFacts', [[`Total return since ${first}`, `${p1(total[0] - 1)}<small>SPY ${p1(total[1] - 1)}</small>`], ['Return a year', `${p1(since[0])}<small>SPY ${p1(since[1])}</small>`],
    ['Best month', (m => `${p1(m[1])}<small>${monthName(m[0])}</small>`)([...l].sort((a, b) => b[1] - a[1])[0])], ['Worst month', (m => `${p1(m[1])}<small>${monthName(m[0])}</small>`)([...l].sort((a, b) => a[1] - b[1])[0])],
    ['Biggest drop', (e => `${p1(e[0])}<small>SPY ${p1(e[1])}</small>`)(deepest(x, l))]].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join(''));
  const { ends, path } = growthPath(l);
  $('longKey').innerHTML = [[me, '#fff'], ['SPY', 'var(--m0)']].map(([t, c]) => `<i style="border-color:${c}"></i>${t}`).join('');
  drawChart([{ label: label(x.p), color: '#fff', line: path(1), main: true }, { label: 'SPY', color: 'var(--m0)', line: path(2) }], ends,
    { ...KCHART, id: 'longChart' });
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], ys = calc.byYear(l);
  fill('months', table(['Year', ...MON, 'Year', 'SPY'], ys.map(y => [y.y, ...MON.map((_, i) => p1(y.ms.find(m => +m[0].slice(5) === i + 1)?.[1])), `<b>${p1(y.own)}</b>`, p1(y.spy)])));
  const spans = [[12, '1 year'], [36, '3 years, a year'], [60, '5 years, a year'], [n, `Since ${first}, a year`]].filter(([m]) => m <= n);
  fill('spans', table(['', me, 'SPY', 'Difference'], spans.map(([m, t]) => { const a = calc.perYear(l, m, 1), b = calc.perYear(l, m, 2); return [t, `<b>${p1(a)}</b>`, p1(b), sign(a - b, v => num(v * 100, 1) + ' pts')]; })));
  const stretch = w => `${p1(w.own)}<small>to ${monthName(w.to, 'short')}</small>`;
  const done = fullMonths(l), beside = (a, b) => `${p1(a)}<small>SPY ${p1(b)}</small>`;
  const wins = [[12, '1 year'], [24, '2 years'], [36, '3 years'], [60, '5 years']].map(([m, t]) => [t, calc.rolling(done, m)]).filter(r => r[1]);
  fill('rolls', table(['', ...wins.map(([t, r]) => `${t}<small>${r.n} periods</small>`)], [['Latest', r => beside(r.last.own, r.last.spy)], ['Average', r => beside(r.mean, r.spyMean)], ['Best', r => stretch(r.best)], ['Worst', r => stretch(r.worst)], ['With a gain', r => p0(r.up)], ['Ahead of SPY', r => p0(r.won)]].map(([k, f]) => [k, ...wins.map(([, r]) => f(r))])));
  const run = calc.rolling(done, 12)?.all || [];
  $('rollBox').hidden = run.length < 2;
  if (run.length > 1) {
    $('rollKey').innerHTML = $('longKey').innerHTML;
    drawChart([{ label: label(x.p), color: '#fff', line: run.map(w => w.own), main: true }, { label: 'SPY', color: 'var(--m0)', line: run.map(w => w.spy) }], run.map(w => w.to + '-28'), { ...YTD_CHART, id: 'rollChart', part: KCHART.part, axis: KCHART.axis, day: KCHART.day });
  }
  $('rollNote').textContent = `Every possible start, one each month, through ${monthName(done.at(-1)[0])}. Two years and longer are returns a year. Only full months count.`;
  const two = (t, f) => [ask(t), f(s[0]), f(s[1])];
  fill('risks', table(['', me, 'SPY'], [two('Std deviation', a => num(a.sd * 100, 2) + '%'), two('Sharpe', a => num(a.sharpe)), two('Sortino', a => num(a.sortino)), two('Beta', a => num(a.beta)), two('Positive months', a => p0(a.up)),
    [ask("Share of SPY's gains"), p0(s[0].upCatch), '–'], [ask("Share of SPY's losses"), p0(s[0].downCatch), '–']]));
  fill('falls', table(['High', 'Low', 'Drop', 'Back to the high', 'Months'], d[0].slice(0, 4).map(f => [f.from ? monthName(f.from, 'short') : 'Start', monthName(f.low, 'short'), p1(f.depth), f.back ? monthName(f.back, 'short') : 'Not yet', String(f.months)])));
  fill('turns', table(['Year', 'Bought', 'Sold', ask('Turnover'), ask('Costs')], [...past[x.p.id].years].reverse().map(y => [String(y.year), usd(y.bought, 0), usd(y.sold, 0), p0(Math.min(y.bought, y.sold) / y.average), `${usd(y.costs, 0)}<small>${num(y.costs / y.average * 100, 1)}%</small>`])));
  $('pastNote').textContent = `Returns are after trading costs and leave out money added or withdrawn. ${past[x.p.id].note} SPY includes its dividends. The latest month is still running. ${past[x.p.id].daily ? `The biggest drop at the top uses daily values since ${monthName(past[x.p.id].daily.since)}. The table of drops` : 'Drops are'} ${past[x.p.id].daily ? 'goes' : 'measured'} from one month-end to another, so ${past[x.p.id].daily ? 'it shows smaller falls' : 'the largest fall within a month can be deeper'}. Past results do not predict future ones.`;
}
// Draws the sheet of one account, seen or not, and says its title. Set again at every drawing, so that it uses the latest prices.
let paperOf = () => null, paperChart = null;
// A page to print or send: one portfolio, in dark ink on white. An account with a long history shows it, under a neutral
// name and without dollar amounts, because that sheet is meant for people outside.
// Where the account's own figures came from, named on every sheet. The holdings file carries only a number, 1 to 5:
// the names of the firms are read from the texts that are already on this device, and are never in the public code or in that file.
function sourceOf(list) {
  const say = t => `The account information used to prepare this sheet came straight from ${t}.`, find = (t, r) => (t || '').match(r)?.[1], join = l => l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0];
  const main = own.sources?.[1] || find(own.sheetIntro, /statements from (\w+)/), own2 = p => own.sources?.[2] || p.id.split('-')[0].replace(/^./, c => c.toUpperCase()), first = p => own.sources?.[3] || find(p.real?.note, /transaction at (\w+) and/);
  const firms = p => p.src === 1 ? [main] : p.src === 2 ? [own2(p)] : p.src === 3 ? [first(p), main] : [], all = list.flatMap(firms), k = list[0]?.src;
  if (all.length) return all.some(n => !n) ? say('the brokerage firm') : list.length === 1 && k === 3 ? say(`${esc(all[0])} and, since November 25, 2026, from ${esc(all[1])}`) : say(esc(join([...new Set(all)].sort())));
  return k === 4 ? 'The account information used to prepare this sheet came from screenshots of the brokerage account.' : k === 5 ? 'The holdings on this sheet came from the daily chip portfolio email.' : '';
}
const drawPaper = (lines, dates, o) => { paperChart = box => drawChart(lines, dates, { ...o, box }); drawChart(lines, dates, o); };
function sheet(x, all, marks) {
  const h = past[x.p.id], l = h?.sheet && longRun(x), p1 = v => v == null ? '–' : sign(v, a => num(a * 100, 1) + '%'), pc = v => num(v * 100, 1) + '%', spy = marks[0];
  // An account opened during the year is compared from its first day, not from January.
  // Through January the sheet shows the full year that just ended, from its saved lines, because the new year has almost nothing to show yet.
  const last = years[thisYear() - 1], keep = !x.traded && new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).slice(5, 7) === '01' && last?.final && last.dates && (x === all ? last.all : last.accounts[x.p.id]), old = keep?.line?.length ? keep : null, year = old ? thisYear() - 1 : thisYear(), upTo = old ? `, to December 31` : '';
  const base = x.traded ? x.i0 : baseIndex(), from0 = old ? old.line : x.line, made = old ? old.ytd : x.ytd, days = old ? last.dates : data.hist.dates.slice(base), since = old ? x.p.real?.since : x.real?.since;
  const open = x.traded ? Math.max(0, days.findIndex(d => d >= x.traded) - 1) : since ? Math.max(0, from0.findIndex(v => v !== 0) - 1) : 0, cut = a => a.slice(open).map(v => (1 + v) / (1 + a[open]) - 1), lines = marks.map(y => ({ ...y, line: cut(old ? last.lines[y.label] : x.traded ? lineFrom(y.label, base) : y.line) }));
  const title = l ? h.sheet : label(x.p), v = calc.valuation(x.rows), m = calc.mix(x.rows, x.value, ref.sectors), known = made != null, exact = old ? old.real : isReal(x);
  const cell = ([k, a, b]) => `<div><dt>${k}</dt><dd>${a}${b ? `<small>${b}</small>` : ''}</dd></div>`, vs = a => `SPY ${p1(a)}`;
  const date = new Date(data.hist.dates.at(-1) + 'T12:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const ytd = [x.traded ? 'Since ' + longDay(x.traded) : `Return in ${year}${since ? `, since ${since}` : ''}`, known ? p1(made) : 'Not known yet', known ? `${exact ? '' : 'estimate, '}${vs(lines[0].line.at(-1))}` : ''];
  let stats, middle = '', plain = '';
  if (l) {
    const s = [1, 2].map(k => calc.monthly(l, k)), t = [1, 2].map(k => l.reduce((a, y) => a * (1 + y[k]), 1) - 1), d = deepest(x, l), n = l.length, first = monthName(l[0][0]), ys = calc.byYear(l), a = [1, 2].map(k => calc.perYear(l, n, k));
    stats = [[`Total return since ${first}`, p1(t[0]), vs(t[1])], ['Return a year', p1(a[0]), vs(a[1])], ['Biggest drop', p1(d[0]), vs(d[1])], ['Sharpe ratio', num(s[0].sharpe), 'SPY ' + num(s[1].sharpe)], ['Beta', num(s[0].beta), 'SPY 1.00']];
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], ends = k => { const o = [...l].sort((y, z) => z[k] - y[k]); return [o[0], o.at(-1)].map(m => `${p1(m[k])}<small>${monthName(m[0], 'short')}</small>`); };
    const two = (a, b) => `This account ${a}, S&amp;P 500 ${b}`, cents = v => num(v * 100, 0) + ' cents', roll = calc.rolling(fullMonths(l), 36), w = calc.valuation(x.rows), sp5 = ref.sp500;
    plain = `<div class="plain"><h2>What the numbers mean</h2><p class="small">In plain words, with this account's own figures.</p><dl>${[
      ['Standard deviation', 'How bumpy the ride is. A low number is a smooth highway, a high number is a dirt road.', two(num(s[0].sd * 100, 2) + '%', num(s[1].sd * 100, 2) + '%')],
      ['Sharpe ratio', 'How much ice cream you got home with, for all the jumping around on the way. Every bump counts, up or down. Higher is better.', two(num(s[0].sharpe), num(s[1].sharpe))],
      ['Sortino ratio', 'The same idea, but only the trips and falls count. Jumping for joy is not a bad thing. Higher is better.', two(num(s[0].sortino), num(s[1].sortino))],
      ['Beta', `The market is a person walking a dog. At 1, the dog takes the same steps. At ${num(s[0].beta)}, when the market moves 10%, this account tends to move about ${num(s[0].beta * 10, 1)}%.`, two(num(s[0].beta), '1.00')],
      ['Alpha', 'The market is the wind that pushes the boat. Alpha is the rowing: the extra return that the wind does not explain.', `This account ${p1(s[0].alpha)} a year`],
      ['Correlation', 'How much two people dance to the same song. At 1 they make every step together, at 0 each does their own thing.', `This account with the S&amp;P 500: ${num(s[0].corr)}`],
      ['Share of gains and losses', `In months when the market made a dollar, this account made ${cents(s[0].upCatch)}. In months when it lost a dollar, this account lost ${cents(s[0].downCatch)}.`, `Gains ${num(s[0].upCatch * 100, 0)}%, losses ${num(s[0].downCatch * 100, 0)}%`],
      ['Biggest drop', 'The deepest hole on the road: the fall from a high point to the lowest point after it.', two(p1(d[0]), p1(d[1]))],
      ['Positive months', 'Out of every 100 months, how many ended with a gain.', two(num(s[0].up * 100, 0), num(s[1].up * 100, 0))],
      ...(roll ? [['Rolling returns', 'What you would have earned whichever month you started, not only on a lucky day.', `Any 3 years, on average: ${two(p1(roll.mean), p1(roll.spyMean)).replace('This', 'this')} a year`]] : []),
      ['PE ratio', 'A lemonade stand earns $1 a year. The PE is how many dollars you pay to buy it. Forward PE uses the profit expected next.', w.fpe.v && sp5 ? 'Forward: ' + two(num(w.fpe.v, 1), num(sp5.fpe, 1)).replace('This', 'this') : ''],
      ['Expected EPS growth', 'How much more lemonade money analysts think the stands will make next year. They can be wrong.', w.growth.v != null && sp5 ? two(p1(w.growth.v), p1(sp5.growth)) : ''],
      ['Upside to average target', 'How far the stocks would rise if analysts were right about their prices. Often they are not.', w.up.v != null && sp5 ? two(p1(w.up.v), p1(sp5.up)) : ''],
      ['Diversification', 'Not carrying all your eggs in one basket.', `${x.rows.length} stocks and funds, plus cash and bonds`],
    ].map(([k, t, v]) => `<div><dt>${k}</dt><dd>${t}<b>${v}</b></dd></div>`).join('')}</dl></div>`;
    middle = `<h3>Monthly returns</h3><table class="tight months">${table(['', ...MON, 'Year'], ys.flatMap(y => [['', 1, y.own], ['S&amp;P 500', 2, y.spy]].map(([t, k, all]) => [k === 1 ? `<b>${y.y}</b>` : t, ...MON.map((_, i) => p1(y.ms.find(z => +z[0].slice(5) === i + 1)?.[k])), `<b>${p1(all)}</b>`])))}</table>
      <div class="pair"><div><h3>Risk</h3><table class="inline">${table(['', 'Account', 'SPY'], [['Standard deviation', num(s[0].sd * 100, 2) + '%', num(s[1].sd * 100, 2) + '%'], ['Sharpe ratio', num(s[0].sharpe), num(s[1].sharpe)], ['Sortino ratio', num(s[0].sortino), num(s[1].sortino)], ['Positive months', num(s[0].up * 100, 0) + '%', num(s[1].up * 100, 0) + '%'], ["Share of SPY's gains", num(s[0].upCatch * 100, 0) + '%', '100%'], ["Share of SPY's losses", num(s[0].downCatch * 100, 0) + '%', '100%'], ['Correlation with SPY', num(s[0].corr), '1.00'], ['Alpha, a year', p1(s[0].alpha), '–'], ['Best month', ends(1)[0], ends(2)[0]], ['Worst month', ends(1)[1], ends(2)[1]]])}</table></div><div>${[['Biggest drops by month-end, portfolio', 1], ['Biggest drops by month-end, S&amp;P 500', 2]].map(([t, k]) => `<h3>${t}</h3><table>${table(['High', 'Low', 'Drop', 'Back to the high', 'Months'], calc.drops(l, k).slice(0, 3).map(f => [f.from ? monthName(f.from, 'short') : 'Start', monthName(f.low, 'short'), p1(f.depth), f.back ? monthName(f.back, 'short') : 'Not yet', String(f.months)]))}</table>`).join('')}</div></div>
      <h3>Rolling returns</h3><table class="wide inline">${table(['', 'Best', 'Worst', 'Account avg.', 'SPY avg.', 'With a gain', 'Ahead of SPY'], [[12, 'Every 12 months'], [24, 'Every 2 years, a year'], [36, 'Every 3 years, a year'], [60, 'Every 5 years, a year']].map(([k, t]) => [t, calc.rolling(fullMonths(l), k)]).filter(r => r[1]).map(([t, r]) => [`${t}<small>${r.n} periods</small>`, `${p1(r.best.own)}<small>to ${monthName(r.best.to, 'short')}</small>`, `${p1(r.worst.own)}<small>to ${monthName(r.worst.to, 'short')}</small>`, p1(r.mean), p1(r.spyMean), num(r.up * 100, 0) + '%', num(r.won * 100, 0) + '%']))}</table>`;
  }
  // The same figures as on the Statistics and Portfolio risk screens.
  const dates = data.hist.dates, sp = spyIndex(), b = baseIndex(), S = '<small>', why = t => `${S}${t}</small>`, pts = v => v == null ? '–' : sign(v, a => num(a * 100, 1) + ' pts'), pair = (a, c) => `<div class="pair"><div>${a}</div><div>${c}</div></div>`, q = t => `<h3 class="part">${t}</h3>`;
  const past1 = lived(x, all), t = solid(x), i0 = base + open, mine = known && (x.traded ? { ytd: x.ytd, ahead: x.ytd - (sp.at(-1) / sp[i0] - 1) } : calc.returns(dates, x.track, sp, b, exact) || { ytd: x.ytd }), full = exact && !x.traded && calc.returns(dates, t, sp, b, true);
  const spyOver = known && !x.traded && calc.returns(dates, sp.map((v, i) => x.track[i] == null ? null : v), sp, b, true) || { ytd: sp.at(-1) / sp[i0] - 1 }, fullSpy = full && calc.returns(dates, sp.map((v, i) => t[i] == null ? null : v), sp, b, true);
  if (old) { const o = lines[0].line.at(-1); Object.assign(mine, { ytd: made, ahead: made - o }); spyOver.ytd = o; }
  // The best and worst month come from the whole history where it is known, as on the Statistics screen.
  if (full && !l && h) { const m = longRun(x), pick = k => [...m].sort((y, z) => y[k] - z[k]), [mine2, spy2] = [pick(1), pick(2)]; [full.worst, full.best, fullSpy.worst, fullSpy.best] = [mine2[0], mine2.at(-1), [spy2[0][0], spy2[0][2]], [spy2.at(-1)[0], spy2.at(-1)[2]]]; }
  const mo = (e, plus = '') => e ? `${p1(e[1])}${S}${monthName(e[0], 'short')}</small>` : '–', soon = 'too few days yet', short = x.traded ? `starts ${longDay(x.traded)}` : since ? `opened ${since}` : 'not known yet';
  const span = (name, k) => mine[k] == null ? [name, why(short), '', ''] : [name, p1(mine[k]), p1(spyOver[k]), pts(mine[k] - spyOver[k])];
  const periods = !known ? '<h3>Return by period</h3><p class="small">Not known yet. It needs the account\'s December 2025 statement and its trades since then.</p>' : `<h3>Return by period${exact || x.traded ? '' : ' (estimate)'}</h3><table class="inline">${table(['', 'Account', 'SPY', 'Difference'], [span('1 month', 'm1'), span('3 months', 'm3'), span(x.traded ? 'Since ' + longDay(x.traded) : since ? `Since ${since}${old ? ', ' + year : ''}` : old ? `All of ${year}` : 'This year', 'ytd'),
    ...(l || x.traded ? [] : full ? full.best || full.worst ? [['Best month', mo(full.best), mo(fullSpy.best), ''], ['Worst month', mo(full.worst), mo(fullSpy.worst), '']] : [['Best and worst month', why(soon), '', '']] : [['Best and worst month', why('needs every trade'), '', '']])])}</table>`;
  const lost = past1?.own ? `<h3>Its falls so far${from(x) ? `, since ${x.p.real.fundedLabel}` : since ? `, since ${since}` : exact ? '' : ' (estimate)'}</h3><table class="inline">${table(['', 'Account', 'SPY'], [['Biggest drop', p1(past1.own.max), p1(past1.spy.max)], ['Below its high now', p1(past1.own.now), p1(past1.spy.now)], ['Worst day', `${p1(past1.own.worst[1])}${S}${onDay(past1.own.worst[0])}</small>`, `${p1(past1.spy.worst[1])}${S}${onDay(past1.spy.worst[0])}</small>`],
    ...(past1.ratio ? [['Sharpe ratio', num(past1.ratio.sharpe), num(past1.spyRatio.sharpe)], ['Sortino ratio', num(past1.ratio.sortino), num(past1.spyRatio.sortino)]] : [['Sharpe and Sortino', why(exact ? 'too few days yet' : 'needs every trade'), '']])])}</table>`
    : `<h3>Its falls so far</h3><p class="small">${x.traded ? `This portfolio only starts on ${longDay(x.traded)}.` : 'Not known. They need every trade of the past year.'}</p>`;
  // Month by month this year, for accounts whose every trade is known.
  let monthly = '';
  if (full && !l && (full.best || full.worst)) {
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], D = old ? days : dates, A = old ? from0.map((v, i) => i < open || (from(x) && days[i] < from(x)) ? null : 1 + v) : t, B = old ? last.lines[BENCH].map(v => 1 + v) : sp, first = A.findIndex(v => v != null), end = m => D.findLastIndex(d => d.slice(0, 7) === `${year}-${m}`);
    const row = (name, line) => [name, ...MON.map((_, k) => { const m = String(k + 1).padStart(2, '0'), e = end(m), f = D.findLastIndex(d => d.slice(0, 7) < `${year}-${m}`); return e < 0 || f < first ? '–' : p1(line[e] / line[f] - 1); })];
    const own1 = row('<b>Account</b>', A);
    if (own1.slice(1).some(v => v !== '–')) monthly = `<h3>Month by month in ${year}</h3><table class="tight months flip">${table(['', ...MON], [own1, row('SPY', B)])}</table>`;
  }
  // Risk of what is held today, from the past year of prices.
  const spyC = closes(BENCH), k = calc.risk(x.rows, x.value, spyC, true), ks = calc.risk([{ s: BENCH, c: spyC, value: 1 }], 1, spyC), most = -Math.max(1, x.shares / x.value), p0 = a => num(Math.abs(a) < .005 ? 0 : a * 100, 0) + '%';
  const now = `<h3>What you hold today, over the past year</h3><table>${table(['', 'Account', 'SPY'], [['Beta<small>Yahoo, 5 years</small>', num(x.beta), '1.00'], ['Standard deviation', x.sd == null ? '–' : pc(x.sd), pc(stdev(spyC))], ...(k ? [['A bad day, 1 day in 20', p1(k.bad), p1(ks.bad)], ['Average of those bad days', p1(k.tail), p1(ks.tail)], ['Moves that come from the market', p0(k.market), '100%'], ['How alike the stocks move, 0 to 1', k.alike == null ? '–' : num(k.alike), '']] : [])])}</table>`.replace('What you hold', l ? 'What it holds' : 'What you hold');
  const hurt = (name, v) => [name, p1(v), ...(l ? [] : [chg(v * x.value)])];
  const fallsTo = `<h3>If this happened (estimate)</h3><table>${table(['', 'Loss', ...(l ? [] : ['Loss, $'])], [...(x.beta == null ? [] : SHOCKS.map(z => hurt(`The market falls ${-z * 100}%`, Math.max(most, x.beta * z)))), hurt(`Only ${esc(m.big[0])} falls ${-ONE * 100}%`, m.big[1] * ONE)])}</table>${x.cash < 0 ? '<p class="small">With a margin loan, losses are larger than those of the stocks and can pass 100%.</p>' : ''}`;
  const g = calc.mix(x.rows, x.value, ref.industries || {}).sector;
  const strip = `<dl class="figures six">${[['Largest holding', p0(m.big[1]), esc(m.big[0])], ['Five largest', p0(m.top5), ref.sp500 ? 'S&amp;P 500 ' + p0(ref.sp500.top5) : ''], ['Behaves like', `${num(m.equal, 0)} stocks`, `owns ${m.n}`], ['Largest sector', p0(m.sector[1]), esc(m.sector[0])], ['Largest industry', p0(g[1]), esc(g[0].replace(' - ', ', '))], x.cash < 0 ? ['Margin loan', p0(-x.cash / x.value), 'of the account'] : ['Cash and bonds', p0((x.cash + x.other) / x.value), '']].map(cell).join('')}</dl>`;
  if (!l) stats = [['Value', usd(x.value, 0)], ytd, ['Against SPY', known ? pts(mine.ahead) : '–', known ? '' : 'not known yet'], ['Standard deviation', x.sd == null ? '–' : pc(x.sd), 'SPY ' + pc(spy.sd)], ['Beta, 5 years', num(x.beta), 'SPY 1.00'], ['Stocks and funds', String(x.rows.length), x.cash < 0 ? `loan ${usd(-x.cash, 0)}` : '']];
  const names = data.hist.names || {}, list = [...x.rows].filter(y => y.value).sort((y, z) => z.value - y.value).slice(0, 10);
  // Everything below the ten largest, so that the list adds up to the whole account.
  const less = x.rows.filter(y => y.value && !list.includes(y)), others = [...(less.length ? [[`<b>Others</b> ${less.length} smaller position${less.length > 1 ? 's' : ''}`, pc(less.reduce((t, y) => t + y.value, 0) / x.value)]] : []),
    ...[[cashName(x), x.cash], ['Bonds', x.other]].filter(c => Math.abs(c[1] / x.value) > .0005).map(([k, c]) => [`<b>${k}</b>`, pc(c / x.value)]), ['<b>Total</b>', '<b>100%</b>']];
  const charted = l || known, sp5 = ref.sp500, n1 = a => a == null ? '–' : num(a, 1);
  $('sheetChart').hidden = !charted; $('sheetChart').classList.toggle('low', !!l);
  fill('sheetTop', `<div class="head"><div><p class="small">${l ? "One client's account, managed since " + monthName(l[0][0]) : 'Portfolio fact sheet'}</p><h2>${esc(title)}</h2></div><p class="small">${date}</p></div><dl class="figures">${stats.map(cell).join('')}</dl>
    ${charted ? `<div class="head"><h3>${l ? 'Growth of $100,000' : x.traded ? `Performance since ${longDay(x.traded)}` : `Performance in ${year}${upTo}${exact ? '' : ' (estimate)'}`}</h3><p class="key"><i style="border-color:var(--ink)"></i>${l ? 'Account' : esc(title)}${(l ? [spy] : marks).map(y => `<i style="border-color:${y.color}"></i>${y.label}${l ? ', with dividends' : ''}`).join('')}</p></div>` : ''}`);
  paperChart = null;
  if (l) { const g = growthPath(l); drawPaper([{ label: 'Account', color: 'var(--ink)', line: g.path(1), main: true }, { label: 'SPY', color: spy.color, line: g.path(2) }], g.ends, { ...KCHART, id: 'sheetChart' }); }
  else if (known) drawPaper([{ label: title, color: 'var(--ink)', line: cut(from0), main: true }, ...lines], days.slice(open), { ...YTD_CHART, id: 'sheetChart' });
  const risky = Object.fromEntries((k?.share || []).map(a => [a.s, a.part])), covered = (o, f) => o.v == null ? why('too few analysts') : f(o.v) + (o.part < .95 ? why(`${p0(o.part)} covered`) : '');
  const held = `<h3>Largest holdings</h3><table>${table(['', 'Weight', 'Part of the risk'], list.map(y => [`<b>${esc(y.s)}</b> ${esc(names[y.s] || '')}`, pc(y.value / x.value), risky[y.s] == null ? '–' : p0(risky[y.s])]).concat(others.map((o, n) => [...o, n === 0 && less.length ? p0(less.reduce((a, y) => a + (risky[y.s] || 0), 0)) : ''])))}</table>`;
  const worth = `<h3>What the stocks cost and may earn</h3><table class="inline">${table(['', 'Stocks', ...(sp5 ? ['S&amp;P 500'] : [])], [['Forward PE', covered(v.fpe, n1), n1(sp5?.fpe)], ['Trailing PE', covered(v.tpe, n1), n1(sp5?.tpe)], ['Expected EPS growth', covered(v.growth, p1), p1(sp5?.growth)], ['Upside to average target', covered(v.up, p1), p1(sp5?.up)]].map(a => sp5 ? a : a.slice(0, 2)))}</table>`;
  const mixed = spread(x, true), turn = `<div class="turn"><b>${esc(title)}</b><span>${date}</span></div>`;
  const body = l ? `${middle}${turn}${q(old ? 'Last year and today' : 'This year and today')}${pair(periods, now)}${pair(fallsTo, worth)}${q('What does it own?')}${strip}${held}${turn}${pair(mixed.sector, mixed.industry)}${pair(mixed.size, '')}`
    : `${q('How did it do?')}${pair(periods, lost)}${monthly}${q('How risky is it today?')}${pair(now, fallsTo)}${turn}${q('What does it own?')}${strip}${pair(mixed.sector, mixed.industry)}${pair(held, mixed.size + worth)}`;
  fill('sheetRest', `${body}
    <p class="small fine"><b>${sourceOf(x === all ? folios.filter(p => OURS.has(p.id)) : [x.p])}</b> ${l ? (own.sheetIntro || '').replace('{start}', monthName(l[0][0])).replace(past[x.p.id].daily ? / Drops are measured from month-end to month-end\./ : '', '') : `${known ? exact ? 'Returns are rebuilt from every transaction and leave out money added or withdrawn.' : 'The return is an estimate, because the account has not been rebuilt from every transaction.' : "This account's return is not known yet."} SPY, QQQ and IWM include their dividends.`} Funds are split into the sectors they hold, but count as one industry group. Risk is measured on today's holdings with the past year of prices, except ${l ? 'their ' : ''}beta, which is Yahoo's over 5 years${x.rows.some(r => r.ownBeta) ? ' (the past year for stocks without one)' : ''}. The losses are estimates: a real fall can be worse.${x.other ? ' <b>The bond has no daily price, so the risk figures and losses count it as not moving, and the real risk is higher.</b>' : ''}${x.cash < 0 ? ' Weights are shares of the account after its loan, so the stocks add up to more than 100%.' : ''}${known && !x.p.real && !x.traded && !l && x !== all ? " This account's return is worked out as if today's holdings had been held all year." : ''}${l ? " Alpha is the return beyond what the account's beta would explain." : ''}${l && past[x.p.id].daily ? ` The biggest drop at the top uses daily values since ${monthName(past[x.p.id].daily.since)}. The tables of drops use month-ends, so they show smaller falls.` : ''} Prices and analyst figures come from Yahoo Finance. The S&amp;P 500's PE, growth and upside are worked out the same way from its companies, weighted by market value. Expected growth is analysts' opinion and may not happen. Past performance does not guarantee future results. <b>This sheet is for informational purposes only.</b> It is not an offer or investment advice.</p>${plain}`);
  return title;
}
// The chosen portfolio's own numbers, at the top of its screen.
function facts(x) {
  const g = grown(x), up = g && rise(g);
  $('name').textContent = label(x.p);
  fill('facts', [['Value', usd(x.value, 0)],
    [x.traded ? 'Trade to date, since ' + longDay(x.traded) : `YTD${x.ytd == null ? '' : x.real && !x.real.est ? `, real${x.real.since ? ' since ' + x.real.since : ''}` : ', estimate'}`, x.ytd == null ? 'Not known yet' : pct(x.ytd)],
    [x.traded ? 'Trade to date, $' : 'YTD, $', chg(x.ytdUsd)], [`Realized ${thisYear()}`, x.sold == null ? unknown(x, 'sold') : chg(x.sold)], ['Unrealized', x.open == null ? unknown(x, 'open') : chg(x.open)], ['Today', `${pct(x.dayPct)}<small>${chg(x.day)}</small>`], [cashName(x), usd(x.cash, 0)], [ask('Beta'), num(x.beta)], [ask('Std deviation'), x.sd == null ? '–' : num(x.sd * 100, 1) + '%'],
    ...(g ? [[`Money added in ${g.year}`, plus(g.added)], ...(g.moved ? [['Moved into the bond', usd(-g.moved, 0)]] : []), ['Total growth', `${chg(up)}<small>${g.start * 5 > g.added ? pct(up / g.start) : 'mostly new money'}</small>`]] : [])]
    .map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join(''));
}
// What the trades did, against leaving the opening holdings alone. Worked out by tools/trading_effect.py on the date shown.
function trading(list) {
  const rows = list.filter(x => x.p.trade);
  $('trading').hidden = !rows.length;
  if (!rows.length) return;
  const { year, asof } = rows[0].p.trade, eff = x => x.p.trade.value - x.p.trade.left, top = Math.max(...rows.map(x => Math.abs(eff(x))));
  const ours = rows.filter(x => OURS.has(x.p.id)), all = ours.reduce((a, x) => a + eff(x), 0);
  $('tradeTitle').textContent = `Did trading help in ${year}?`;
  $('tradeSum').innerHTML = `${esc(own.oursName)} together: trading ${all < 0 ? 'cost' : 'added'} about <b class="${tone(all)}">${usd(Math.abs(all), 0)}</b> compared with not trading at all.`;
  fill('traded', table(['Account', '<span class="ends"><span>Hurt</span><span>Helped</span></span>', 'With no trades', 'With your trades', 'Difference'], [...rows].sort((a, b) => eff(b) - eff(a)).map(x => {
    const v = eff(x), w = (Math.abs(v) / top * 50).toFixed(2);
    return [esc(label(x.p)), `<span class="swing" aria-hidden="true"><i class="${v < 0 ? 'b-loss' : 'b-gain'}" style="width:${w}%;${v < 0 ? 'right' : 'left'}:50%"></i></span>`, usd(x.p.trade.left, 0), usd(x.p.trade.value, 0), `<b>${chg(v)}</b>`];
  })));
  $('tradeNote').textContent = `Worked out at the close of ${new Date(asof + 'T12:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}, before taxes. "With no trades" keeps the holdings of December 31, ${year - 1}, with their dividends, and leaves any money added in cash. Commissions are included in the difference.`;
}
const KCHART = { tick: v => '$' + Math.round((v + 1) * 100) + 'K', end: v => '$' + num((v + 1) * 100, 0) + 'K', tip: v => usd((v + 1) * 1e5, 0), part: m => m.slice(0, 4), axis: { year: 'numeric' }, day: { month: 'long', year: 'numeric' } };
const YTD_CHART = { id: 'chart', tick: v => `${Math.round(v * 100)}%`, end: v => `${v < 0 ? '−' : '+'}${num(Math.abs(v) * 100, 1)}%`, tip: v => pct(v), part: d => d.slice(5, 7), axis: { month: 'short' }, day: { month: 'short', day: 'numeric', year: 'numeric' } };
const hover = {};
function drawChart(lines, dates, o = YTD_CHART) {
  const box = o.box || $(o.id), svg = box.querySelector('svg'), W = svg.clientWidth || 800, H = svg.clientHeight || 300, L = 48, R = 104, T = 10, B = 24;
  if (dates.length < 2) lines = lines.map(l => ({ ...l, line: [l.line.at(-1) ?? 0] })); // first day of the year
  const vals = lines.flatMap(l => l.line).filter(isFinite);
  let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const step = [.02, .05, .1, .2, .25, .5, 1, 2].find(s => (hi - lo) / s <= 5) || 5;
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  if (lo === hi) { lo = -step; hi = step; }
  const x = i => L + i / Math.max(1, dates.length - 1) * (W - L - R), y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const path = l => l.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  let g = '';
  for (let v = lo; v <= hi + 1e-9; v += step) g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" stroke-width="${Math.abs(v) < 1e-9 ? 2 : 1}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${o.tick(v)}</text>`;
  let lastX = -99;
  dates.forEach((d, i) => { if (i && o.part(d) !== o.part(dates[i - 1]) && x(i) - lastX > 48 && x(i) < W - R - 20) { lastX = x(i); g += `<text x="${x(i)}" y="${H - 6}">${new Date(d + 'T12:00').toLocaleDateString('en-US', o.axis)}</text>`; } });
  // End labels, pushed apart so that none overlap.
  const ends = lines.map(l => ({ l, y: y(l.line.at(-1)) })).sort((p, q) => p.y - q.y);
  ends.forEach((e, i) => { if (i) e.y = Math.max(e.y, ends[i - 1].y + 16); });
  for (let i = ends.length - 1, max = H - B; i >= 0; i--, max -= 16) ends[i].y = Math.min(ends[i].y, max);
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = g + [...lines].reverse().map(l => `<path d="${path(l.line)}" fill="none" stroke="${l.color}" stroke-width="${l.main ? 3 : 1.8}" stroke-linejoin="round"/>`).join('') +
    ends.map(({ l, y }) => `<circle cx="${W - R + 9}" cy="${y}" r="4" fill="${l.color}"/><text x="${W - R + 17}" y="${y + 4}"${l.main ? ' style="fill:var(--ink);font-weight:600"' : ''}>${l.main ? '' : esc(l.short || l.label) + ' '}${o.end(l.line.at(-1))}</text>`).join('') +
    `<line class="cross" y1="${T}" y2="${H - B}" stroke="var(--ink)" stroke-opacity=".5" visibility="hidden"/>`;
  if (o.box) return; // a copy for a file: nobody points at it
  hover[o.id] = e => {
    const tip = box.querySelector('.tip'), c = box.querySelector('.cross');
    if (!e) { tip.hidden = true; c?.setAttribute('visibility', 'hidden'); return; }
    const i = Math.max(0, Math.min(dates.length - 1, Math.round((e.clientX - svg.getBoundingClientRect().left - L) / (W - L - R) * (dates.length - 1))));
    c.setAttribute('x1', x(i)); c.setAttribute('x2', x(i)); c.setAttribute('visibility', 'visible');
    tip.innerHTML = `${new Date(dates[i] + 'T12:00').toLocaleDateString('en-US', o.day)}${lines.map(l => `<br>${esc(l.label)} ${o.tip(l.line[i])}`).join('')}`;
    tip.hidden = false; tip.style.left = Math.min(Math.max(0, x(i) + 12), W - tip.offsetWidth) + 'px';
  };
}

/* ---------- events ---------- */
// The web page runs in a frame that may not open the print window; the extension can.
$('sheetPrint').hidden = !EXTENSION;
$('sheetBack').addEventListener('click', () => go('overview'));
$('sheetPrint').addEventListener('click', () => print());
/* The Fact sheet button: see it here, a PDF file, or a web page file. The files are made on this device and go nowhere by themselves. */
let sheetId = null, secret = false;
function chooseSheet(id, priv = false) {
  sheetId = id; secret = priv; allFigures = priv && allFigures; $('sheetFull').hidden = !priv; $('sheetAll').checked = allFigures; $('sheetKind').textContent = priv ? PRIVATE : 'Fact sheet'; $('sheetBox').classList.toggle('secret', priv); $('sheetName').textContent = id === 'all' ? `${own.oursName} together` : label(folios.find(p => p.id === id)); $('sheetSay').textContent = '';
  if (!$('sheetBox').open) $('sheetBox').showModal ? $('sheetBox').showModal() : $('sheetBox').setAttribute('open', '');
}
const shutSheet = () => $('sheetBox').close ? $('sheetBox').close() : $('sheetBox').removeAttribute('open');
function sheetFile(kind, id, priv = false) {
  const say = t => { if (!$('sheetBox').open) chooseSheet(id, priv); $('sheetSay').textContent = t; };
  try {
    const title = priv ? privateOf(id) : paperOf(id), full = priv ? `PRIVATE not for clients - ${title} analysis` : `${title} fact sheet`, name = `${full}.${kind}`.replace(/[\\/:*?"<>|]/g, ' '), type = kind === 'pdf' ? 'application/pdf' : 'text/html';
    const bytes = (kind === 'pdf' ? sheetPdf : sheetHtml)($(priv ? 'privPaper' : 'clientPaper'), priv ? null : paperChart, full);
    if (id !== sel) render(); // the sheet on the screen is the one of the account chosen there
    if (!LIVE && globalThis.claude?.use) return void claude.use('downloads').then(d => d ? d.save({ filename: name, data: bytes }).then(shutSheet) : say('This page cannot save files here. Use the Portfolio app instead.')).catch(e => e?.code !== 'declined' && say('The file could not be saved here. Use the Portfolio app instead.'));
    if (!globalThis.PHONE) {
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type })); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
      return say(`Saved in Downloads: ${name}`);
    }
    // The phone's own share screen, where Mail, Messages and Save to Files are. If the page may not open it, the app around the page does.
    const app = () => PHONE.alone ? say('Close the app, tap the bull and try once more.') : (PHONE.hand(name, type, bytes), shutSheet());
    const file = new File([bytes], name, { type });
    if (!navigator.canShare?.({ files: [file] })) return app();
    navigator.share({ files: [file] }).then(shutSheet, e => { if (e.name !== 'AbortError') app(); });
  } catch (e) { console.error(e); say('The file could not be made. See it here instead, and tell Claude: ' + e.message); }
}
$('sheetBox').addEventListener('click', e => {
  const k = e.target.closest('[data-kind]')?.dataset.kind;
  if (k === 'see') { shutSheet(); go(secret ? 'private' : 'sheet', sheetId); } else if (k) sheetFile(k, sheetId, secret);
  if (e.target === $('sheetBox') || e.target.id === 'sheetShut') shutSheet();
});
$('sheetAll').addEventListener('change', e => { allFigures = e.target.checked; });
$('analysis').addEventListener('toggle', e => { const k = e.target.dataset?.k; if (k && e.target.isConnected) unfolded[e.target.open ? 'add' : 'delete'](k); }, true);
$('sheetPdf').addEventListener('click', () => sheetFile('pdf', sel || 'all'));
$('privPdf').addEventListener('click', () => sheetFile('pdf', sel || 'all', true));
$('privBack').addEventListener('click', () => go('analysis'));
$('anaSheet').addEventListener('click', e => chooseSheet(e.target.dataset.id, true));
$('anaAll').addEventListener('click', e => { const id = e.target.dataset.id; if (id) go('analysis', id); });
for (const id of ['chart', 'longChart', 'rollChart', 'sheetChart']) {
  $(id).querySelector('svg').addEventListener('pointermove', e => hover[id]?.(e));
  $(id).querySelector('svg').addEventListener('pointerleave', () => hover[id]?.(null));
}
$('subs').addEventListener('click', e => { const v = e.target.dataset.sub; if (v) { sub = v; render(); } });
let width = 0;
const sizer = new ResizeObserver(([e]) => { if (Math.abs(e.contentRect.width - width) > 1) { width = e.contentRect.width; render(); } });
sizer.observe($('chart'));
$('tabs').addEventListener('click', e => { const t = e.target.dataset.tab; if (t) { tab = t; store.set('tab', t); render(); } });
$('holds').addEventListener('click', e => { const k = e.target.closest('[data-sort]')?.dataset.sort; if (k) { sort = { k, dir: sort.k === k ? -sort.dir : k === 's' ? 1 : -1 }; render(); } });
$('menu').addEventListener('click', e => { const v = e.target.dataset.go; if (v) go(v); });
$('pick').addEventListener('change', e => go(['live', 'extended', 'risk', 'analysis'].includes(view) ? view : 'portfolio', e.target.value));
$('liveOpen').addEventListener('click', () => go('live', sel || 'all'));
$('liveBack').addEventListener('click', () => go('portfolio', sel || 'all'));
document.addEventListener('click', e => {
  const s = e.target.closest('#liveTable tbody tr, #holds tbody tr') && !e.target.closest('button') && e.target.closest('tr').querySelector('td.name b')?.textContent;
  if (s && data.hist.c[s]) return showStock(s);
  const t = e.target.closest('[data-stab]')?.dataset.stab; if (t) { stockTab = t; render(); if (t === 'Executives') $('stockPeople').previousElementSibling.scrollIntoView(); }
});
$('stockBack').addEventListener('click', () => go(stockFrom));
$('liveTable').addEventListener('click', e => { const k = e.target.closest('[data-sort]')?.dataset.sort; if (k) { liveSort = { k, dir: liveSort.k === k ? -liveSort.dir : k === 's' ? 1 : -1 }; render(); } });
$('dip').addEventListener('click', e => { if (e.target.dataset.dip) markDip(e.target.dataset.dip, true); if (e.target.dataset.go) go(e.target.dataset.go); });
$('nasdaq').addEventListener('click', e => { if (e.target.dataset.undo) markDip(e.target.dataset.undo, false); });
$('groups').addEventListener('click', e => { const g = e.target.dataset.group; if (g) { group = g; render(); } if (e.target.dataset.go) go(e.target.dataset.go); });
$('riskAll').addEventListener('click', e => { const id = e.target.dataset.id; if (id) go('risk', id); });
const mark = e => e.target.closest?.('.q');
for (const t of ['pointerover', 'focusin', 'click']) document.addEventListener(t, e => help(mark(e)));
document.addEventListener('focusout', () => help());
addEventListener('scroll', () => help(), true);
addEventListener('keydown', e => { if (e.key === 'Escape') help(); });
$('statTable').addEventListener('click', e => { const id = e.target.dataset.id; if (id) go('portfolio', id); });
addEventListener('popstate', e => { shutSheet(); const h = e.state || {}; go(h.view || 'overview', h.sel || sel, false); });
$('accts').addEventListener('click', e => {
  if (e.target.tagName === 'INPUT') return;
  const ed = e.target.dataset.edit, paper = e.target.dataset.sheet;
  if (paper) return chooseSheet(paper);
  if (ed) return rename(ed, e.target.closest('td'));
  const id = e.target.closest('tr')?.dataset.id;
  if (id && !editing) go('portfolio', id);
});
function rename(id, td) {
  editing = id;
  const p = folios.find(x => x.id === id), input = document.createElement('input');
  input.id = 'rename'; input.value = label(p); input.maxLength = 60; input.setAttribute('aria-label', 'New account name');
  last.accts = null;
  td.replaceChildren(input); input.focus(); input.select();
  let done = false;
  const end = (save, wait = 0) => {
    if (done) return; done = true; editing = null;
    const v = input.value.trim();
    if (save && v && v !== label(p)) {
      names[id] = v; store.set('names', names);
      if (db) db.doc('names/' + id).set({ name: v }).catch(() => say('The new name could not be saved. Try again.', 'bad'));
    }
    setTimeout(render, wait); // after a blur, let the click that caused it land first
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); });
  input.addEventListener('blur', () => end(true, 300));
}

/* ---------- data ---------- */
function say(text, cls = '') { $('status').textContent = text; $('status').className = cls; }
const quoteTime = () => Math.max(...Object.values(data.quotes).map(q => q.t || 0)) * 1000;

const whole = d => !!(d?.quotes?.[BENCH]?.p > 0 && d.hist?.dates?.length > 100 && d.hist.c?.[BENCH]?.length === d.hist.dates.length && d.hist.names && d.hist.last && d.fund);
const sound = l => Array.isArray(l) && l.length > 0 && l.every(p => p && typeof p.id === 'string' && isFinite(p.cash) && Array.isArray(p.h) && p.h.every(h => typeof h.s === 'string' && h.q > 0));
async function saved() {
  const s = await (await fetch('snapshot.json')).json();
  if (!whole(s)) throw new Error('saved prices are damaged');
  data = s;
  say(`Yahoo Finance prices as of ${when(quoteTime())}`);
  render();
}
// An account with a part worth seeing by itself (its stocks and cash, without its bond) is shown twice: whole, and as a portfolio of its own.
// The second one is always worked out from the first, so a trade changes both, and it is never added to a total.
const PART = '-part', split = l => l.flatMap(p => {
  if (p.ours) OURS.add(p.id);
  if (p.join && p.real) { const o = l.find(y => y.id === p.join.with); if (o?.real) return [p, together(p, o)]; }
  if (!p.split || !p.real || p.partOf) return [p];
  const s = p.split, bond = (p.other || []).reduce((a, o) => a + o.value, 0), was = p.real.base?.bond ?? bond, { other, split, today, note, ...rest } = p;
  return [p, { ...rest, today, id: p.id + PART, partOf: p.id, name: `${p.name} ${s.label}`,
    real: { line: s.line, note: `This is ${p.name} ${s.label}: only its stocks and its cash. Buying the bond moved ${usd(-s.moved, 0)} of the account's own cash into it. Nothing was withdrawn, and it does not count as a loss here.`, ...(p.real.base && { base: { ...p.real.base, v: p.real.base.v - was } }) },
    ...(p.flow && { flow: { ...p.flow, start: p.flow.start + s.start, moved: s.moved } }),
    ...(p.trade && { trade: { ...p.trade, value: p.trade.value - was, left: p.trade.left + s.trade.left } }) }];
});
// Two accounts that follow the same plan, seen as one. It is always worked out from both, and never added to a total.
function together(p, o) {
  const m = new Map(), w = o.name.split(' '), name = `${p.name} + ${w.length > 3 ? [...w.slice(0, -2), w.at(-1)].join(' ') : o.name}`;
  for (const h of [...p.h, ...o.h]) { const x = m.get(h.s); m.set(h.s, x ? { ...x, q: x.q + h.q, c: x.c == null || h.c == null ? null : x.c + h.c } : { ...h }); }
  const sum = (k, f) => p[k]?.year && p[k].year === o[k]?.year ? { [k]: { year: p[k].year, ...Object.fromEntries(f.map(n => [n, p[k][n] + o[k][n]])) } } : {}, t = [p.today, o.today].filter(Boolean), d = t.map(x => x.d).sort().at(-1);
  const note = `This is ${p.name} and ${o.name} seen as one account. It is worked out from both, and it is not added to any total.`;
  return { id: p.id + PART, partOf: p.id, name, src: p.src, cash: p.cash + o.cash, h: [...m.values()], other: [...p.other || [], ...o.other || []], note, ...(d && { today: { d, t: t.filter(x => x.d === d).flatMap(x => x.t) } }), ...sum('flow', ['start', 'added']), ...sum('gains', ['realized']), real: { line: p.join.line, note, ...(p.join.base && { base: p.join.base }) } };
}
// Holdings changed since this copy was installed. They wait online in a locked file; the key is only in the installed copy.
const HOME = 'https://raw.githubusercontent.com/jorgezigh-wq/Jz/main/';
const order = v => String(v || 0).split('.').reduce((a, n) => a * 1e4 + +n, 0);
let arrived = () => {};
function adopt(pack) {
  // The file calls the accounts a1, a2 and so on. Their names and notes are only in this copy.
  const f = pack.files, id = c => own.codes[c] || f.portfolios.some(p => p.id === c && p.label) && c || c.endsWith('e') && (own.codes[c.slice(0, -1)] || f.portfolios.some(p => p.id === c.slice(0, -1) && p.label) && c.slice(0, -1)) && (own.codes[c.slice(0, -1)] || c.slice(0, -1)) + PART, byId = o => Object.fromEntries(Object.entries(o || {}).filter(([c]) => id(c)).map(([c, v]) => [id(c), v])), mine = new Map(folios.map(p => [p.id, p]));
  folios = split(f.portfolios.filter(p => p.label || mine.has(id(p.id))).map(p => { const m = mine.get(id(p.id)) || { id: p.id, name: p.label, note: p.about }; // an account added after this copy was installed brings its own label
    return { ...p, ...(p.join && { join: { ...p.join, with: id(p.join.with) } }), id: m.id, name: m.name, note: m.note, ...(p.real && { real: { ...p.real, note: p.real.about || m.real?.note || '' } }) }; }));
  if (f.figures) fig = { ...fig, ...f.figures };
  if (f.analysis?.accounts) { const { all: whole, ...rest } = f.analysis.accounts; study = { ...f.analysis, accounts: { ...byId(rest), all: whole } }; }
  if (f.history) past = { ...past, ...byId(f.history) };
  for (const [y, v] of Object.entries(f.years || {})) years[y] = { ...v, accounts: byId(v.accounts) };
  ref = { ...ref, ...f.reference }; own = { ...own, version: pack.version };
  asof();
}
function asof() { const [y, m, d, t] = String(own.version).split('.').map(Number); $('asof').textContent = y > 2000 ? `Holdings as of ${new Date(y, m - 1, d, t / 100 | 0, t % 100).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''; }
let missed = 0;
async function receive() {
  if (!own.key) return;
  try {
    const read = u => globalThis.PHONE ? PHONE.fetch(u) : fetch(u, { cache: 'no-store' }), stamp = Math.floor(Date.now() / 60e3);
    // A small file says whether there is anything new, so the large one is read only then.
    const online = await read(`${HOME}code.json?${stamp}`).then(r => r.ok ? r.json() : null).then(m => m?.positions).catch(() => null);
    if (online && order(online) <= order(own.version)) { if (missed) { missed = 0; asof(); } return; }
    const u = `${HOME}positions.txt?${Math.floor(Date.now() / 60e3)}`, r = await (globalThis.PHONE ? PHONE.fetch(u) : fetch(u, { cache: 'no-store' }));
    if (!r.ok) throw new Error('answer ' + r.status);
    const pack = await unlock(await r.text(), own.key);
    if (sound(pack.files?.portfolios) && pack.files.portfolios.every(p => own.codes?.[p.id] || p.label) && order(pack.version) > order(own.version)) { store.set('positions', pack); adopt(pack); arrived(); }
    if (missed) { missed = 0; asof(); }
  } catch (e) { // said on the screen when it keeps failing, so that old holdings are never taken for new ones
    console.info('Holdings check:', e.message);
    if (++missed > 2) $('asof').textContent = $('asof').textContent.split(' (')[0] + ` (new holdings could not be read, trying again: ${e.message})`;
    setTimeout(receive, missed < 3 ? 5e3 : 2 * 60e3);
  }
}
async function live() {
  const y = new Yahoo(u => globalThis.PHONE ? PHONE.fetch(u) : fetch(u, { credentials: 'include', cache: 'no-store' }), globalThis.PHONE?.direct);
  const held = () => [...new Set(folios.flatMap(p => [...p.h.map(h => h.s), ...(p.today?.t || []).map(t => t.s)]))];
  let symbols = held();
  ask1 = y; if (view === 'stock') loadStock(stockSel);
  let histDay = store.get('histDay'), fundTry = 0, histTry = 0, preTry = 0;
  const cached = store.get('data');
  if (whole(cached)) { data = cached; render(); }
  else { try { await saved(); } catch {} }
  const loadHist = async day => {
    histTry = Date.now();
    const hist = await y.history(symbols);
    for (const s of hist.failed) if (data?.hist.c[s]) { // keep the last good copy
      const old = new Map(data.hist.dates.map((d, i) => [d, data.hist.c[s][i]])); let prev = null;
      hist.c[s] = hist.dates.map(d => prev = old.get(d) ?? prev); hist.names[s] = data.hist.names[s]; hist.last[s] = data.hist.last[s];
    }
    data = { fund: {}, quotes: {}, ...data, hist }; histDay = day; store.set('histDay', day);
  };
  const loadFund = async () => {
    fundTry = Date.now();
    try {
      const f = await y.fundamentals(symbols);
      data.fund = { ...data.fund, ...f.data };
      if (Object.keys(f.data).length) data.fundAt = Date.now();
      store.set('data', data); render();
    } catch {}
  };
  // Once the market has opened, the day's last pre-market prices are fixed, so they are read once.
  const loadPre = async () => {
    preTry = Date.now();
    data.pre = { ...data.pre, ...await y.early(symbols) };
    store.set('data', data); render();
  };
  // The Nasdaq's closes, for the alerts: at every opening and each hour. Nothing else waits for them.
  let nasdaqTry = 0;
  const loadNasdaq = async () => { nasdaqTry = Date.now(); try { data.nasdaq = await y.nasdaq(); store.set('data', data); render(); } catch (e) { nasdaqTry -= 59 * 60e3; console.info('Nasdaq:', e.message); } };
  let failures = 0, timer, busy = false, stored = 0;
  addEventListener('online', () => { if (!busy) { failures = loginTry = 0; tick(); } });
  let loginTry = 0;
  const tick = async () => {
    clearTimeout(timer); busy = true;
    if (!document.hidden || !failures && !data) try {
      if (!y.crumb && Date.now() - loginTry > 30e3) { loginTry = Date.now(); await y.login().catch(() => {}); }
      const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
      if (histDay !== day || !data?.hist?.div || Date.now() - histTry > 10 * 60e3 && [...MARKET, ...symbols].some(x => !data.hist.c[x])) await loadHist(day);
      const { [NASDAQ]: ixic, ...fresh } = await y.quotes([...symbols, NASDAQ]);
      data.quotes = { ...data.quotes, ...fresh }; if (ixic) data.nasdaqNow = ixic;
      // The first trade of a session adds a bar that the morning's history did not have.
      const qd = new Date(quoteTime()).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
      if (qd > data.hist.dates.at(-1)) { data.hist.dates.push(qd); for (const c of Object.values(data.hist.c)) c.push(c.at(-1)); }
      failures = 0; fetched = Date.now(); render();
      if (Date.now() - nasdaqTry > HOUR) loadNasdaq();
      if (Date.now() - stored > 60e3) { stored = Date.now(); store.set('data', data); }
      say(`${Date.now() - quoteTime() < 20 * 60e3 ? 'Live' : 'Market closed'}. Last Yahoo Finance trade ${when(quoteTime())}`, 'live');
      if (data.quotes[BENCH]?.state !== 'PRE' && symbols.some(x => data.pre?.[x]?.d !== session()) && Date.now() - preTry > 10 * 60e3) loadPre();
      if ((Date.now() - (data.fundAt || 0) > 12 * HOUR || symbols.some(x => !data.fund[x])) && Date.now() - fundTry > 10 * 60e3) loadFund();
    } catch (e) {
      failures++;
      say(`${navigator.onLine === false ? 'No internet' : 'Yahoo Finance is not answering'}. ${data ? `Showing the last prices, from ${when(quoteTime())}. ` : ''}${globalThis.PHONE?.alone && navigator.onLine !== false ? 'Tap the bull on your Home Screen to go live again.' : 'Trying again by itself.'}`, 'bad');
      console.info(e.message); render();
    }
    busy = false;
    // The Live Prices screen asks more often, but only while the market is open and Yahoo gives all prices in one answer.
    timer = setTimeout(tick, !failures && ['live', 'extended', 'stock'].includes(view) && y.crumb && phase() !== 'Market closed' ? FAST : Math.min(POLL * 2 ** failures, 5 * 60e3));
  };
  hurry = () => { if (!busy && !failures && !document.hidden) { clearTimeout(timer); timer = setTimeout(tick, Math.max(0, fetched + FAST - Date.now())); } };
  document.addEventListener('visibilitychange', () => { hurry(); if (!document.hidden && !missed) receive(); });
  // New holdings: read the prices of any new stock first, then draw.
  arrived = () => { symbols = held(); if (symbols.some(x => !data?.hist?.c[x])) histDay = null; clearTimeout(timer); if (busy) timer = setTimeout(arrived, 1000); else tick(); };
  receive(); setInterval(() => { if (!document.hidden && !missed) receive(); }, 5 * 60e3);
  tick();
}

names = store.get('names') || {};
tab = TABS[store.get('tab')] ? store.get('tab') : tab;
sel = store.get('sel') || sel;
try {
  try { const l = await (await fetch('portfolios.json')).json(); if (!sound(l)) throw new Error('damaged'); folios = split(l); store.set('folios', l); }
  catch (e) { folios = store.get('folios'); if (!sound(folios)) throw e; folios = split(folios); } // the last good copy
  ref = { ...ref, ...await fetch('reference.json').then(r => r.json()).catch(() => ({})) };
  fig = await fetch('figures.json').then(r => r.json()).catch(() => ({}));
  study = await fetch('analysis.json').then(r => r.json()).catch(() => null);
  past = await fetch('history.json').then(r => r.json()).catch(() => ({}));
  own = { ...own, ...await fetch('settings.json').then(r => r.json()).catch(() => ({})) }; OURS = new Set([...own.ours || [], ...folios.filter(p => p.ours).map(p => p.id)]);
  years = await fetch('years.json').then(r => r.json()).catch(() => ({}));
  const pack = LIVE && store.get('positions');
  if (sound(pack?.files?.portfolios) && own.codes && order(pack.version) > order(own.version)) adopt(pack); else asof();
  if (sel !== 'all' && !folios.some(p => p.id === sel)) sel = folios[0].id;
  try { history.replaceState({ view, sel }, ''); } catch {}
  if (EXTENSION) import('./update.js').then(m => m.setup()).catch(console.error);
  await (LIVE ? live() : saved());
} catch (e) { say('The data could not be loaded. Reload the page to try again.', 'bad'); console.error(e); }
if (!LIVE && globalThis.claude?.use) {
  db = await claude.use('db').catch(() => null);
  db?.collection('names').onSnapshot(s => { for (const d of s.docs) if (typeof d.data()?.name === 'string') names[d.id] = d.data().name; if (!editing) render(); }, () => {});
}

// Used by tools/save_year.mjs to write the year's results into years.json.
globalThis.yearResults = () => {
  const l = folios.map(summary), dates = data.hist.dates, b = baseIndex(), r5 = a => a.map(v => +v.toFixed(5));
  return { year: thisYear(), asof: dates.at(-1), dates: dates.slice(b), lines: Object.fromEntries(MARKET.map(m => [m, r5(lineFrom(m, b))])), all: { ytd: allDrawn.ytd, real: false, line: r5(allDrawn.line) }, bench: Object.fromEntries(MARKET.map(m => { const c = fundIndex(m); return [m, c.at(-1) / c[baseIndex()] - 1]; })),
    accounts: Object.fromEntries(l.map(x => [x.p.id, { name: label(x.p), ytd: x.ytd, line: x.traded ? undefined : r5(x.line), real: !!x.real && !x.real.est, value: x.value, stocks: x.shares, cash: x.cash, bond: x.other, growth: grown(x) || undefined, ytdUsd: x.ytdUsd, realized: x.sold, unrealized: x.open, holdings: x.rows.map(r => ({ s: r.s, q: r.q, price: r.p, value: r.value, ytd: r.ytd })) }])) };
};
