// The figures on the Statistics screen. Plain calculations on numbers that app.js already has.
const DAYS = 252;
const sum = a => a.reduce((x, y) => x + y, 0);
const mean = a => sum(a) / a.length;

// Each day of the past year for what is held today, at today's weights. Cash and bonds count as not moving.
// On days before a stock was listed, the other stocks stand in for it.
function today(rows, value) {
  const held = rows.filter(r => r.c && r.value), all = sum(held.map(r => r.value)), days = [];
  if (!held.length || !value) return null;
  for (let i = 1; i < held[0].c.length; i++) {
    const on = held.filter(r => r.c[i] && r.c[i - 1]), w = sum(on.map(r => r.value));
    if (!w) continue;
    const by = held.map(r => on.includes(r) ? r.value * (r.c[i] / r.c[i - 1] - 1) / w * all / value : 0);
    days.push({ i, by, r: sum(by) });
  }
  return days.length < 30 ? null : { held, days };
}
// A year of what is held today as an index, for its worst day and its worst fall.
export function yearOf(rows, value, dates) {
  const t = today(rows, value); if (!t) return null;
  let v = 1; const line = dates.map(() => null); line[t.days[0].i - 1] = 1;
  for (const d of t.days) line[d.i] = v *= 1 + d.r;
  return falls(dates, line);
}
const spreadOf = a => { const m = mean(a); return Math.sqrt(sum(a.map(r => (r - m) ** 2)) / (a.length - 1)); };
const together = (a, b) => { const x = mean(a), y = mean(b); return sum(a.map((v, i) => (v - x) * (b[i] - y))) / (a.length - 1); };

// Standard deviation of a year of daily returns at today's weights.
export function deviation(rows, value) {
  const t = today(rows, value);
  return t && spreadOf(t.days.map(d => d.r)) * Math.sqrt(DAYS);
}

// The risk of a whole portfolio as it is held today.
// bad: the loss that 1 day in 20 reached or passed. tail: the average of those days. market: the part of the ups and downs that follows SPY.
// share: each stock's part of the ups and downs, adding up to 1. alike: the average correlation between two stocks, by weight.
export function risk(rows, value, spy, pairs) {
  const t = today(rows, value);
  if (!t) return null;
  const r = t.days.map(d => d.r), m = t.days.map(d => spy[d.i] / spy[d.i - 1] - 1), v = together(r, r), k = Math.ceil(r.length / 20), low = [...r].sort((a, b) => a - b).slice(0, k);
  const out = { days: r.length, bad: low.at(-1), tail: mean(low), market: v ? together(r, m) ** 2 / v / together(m, m) : null,
    share: t.held.map((h, i) => ({ s: h.s, w: h.value / value, part: v ? together(t.days.map(d => d.by[i]), r) / v : 0 })).sort((a, b) => b.part - a.part) };
  if (pairs) {
    let top = 0, all = 0;
    const move = t.held.map(h => h.c.map((c, i) => i && c && h.c[i - 1] ? c / h.c[i - 1] - 1 : null));
    move.forEach((a, i) => move.slice(0, i).forEach((b, j) => {
      const on = a.map((_, d) => d).filter(d => a[d] != null && b[d] != null);
      if (on.length < 60) return;
      const x = on.map(d => a[d]), y = on.map(d => b[d]), w = t.held[i].value * t.held[j].value;
      top += w * together(x, y) / spreadOf(x) / spreadOf(y); all += w;
    }));
    out.alike = all ? top / all : null;
  }
  return out;
}

// SPY with its dividends put back in, as an index that lines up with the dates.
export function withDividends(dates, close, dividends) {
  const paid = new Map(dividends), out = [1];
  for (let i = 1; i < close.length; i++) out.push(out[i - 1] * (close[i] + (paid.get(dates[i]) || 0)) / close[i - 1]);
  return out;
}

// track: the account's value index for each date, null before it began.
export function returns(dates, track, spy, yearStart, full) {
  const end = track.length - 1, first = track.findIndex(v => v != null);
  if (first < 0 || end <= first) return null;
  const back = n => {
    const d = new Date(dates[end] + 'T12:00Z'), day = d.getUTCDate();
    d.setUTCMonth(d.getUTCMonth() - n);
    if (d.getUTCDate() !== day) d.setUTCDate(0);
    return dates.findLastIndex(x => x <= d.toISOString().slice(0, 10));
  };
  const since = i => i >= first ? track[end] / track[i] - 1 : null, y = Math.max(first, yearStart);
  const out = { m1: since(back(1)), m3: since(back(3)), ytd: track[end] / track[y] - 1, best: null, worst: null };
  out.ahead = out.ytd - (spy[end] / spy[y] - 1);
  if (full) {
    const months = [];
    for (let i = first, from = first; i <= end; i++) if (i === end || dates[i + 1].slice(0, 7) !== dates[i].slice(0, 7)) {
      // A month counts when the account was already open on the last day of the month before.
      if (i > from && dates[from].slice(0, 7) < dates[i].slice(0, 7)) months.push([dates[i].slice(0, 7), track[i] / track[from] - 1]);
      from = i;
    }
    months.sort((a, b) => a[1] - b[1]);
    if (months.length) [out.worst, out.best] = [months[0], months.at(-1)];
  }
  return out;
}

export function falls(dates, track) {
  let peak = 0, max = 0, now = 0, worst = [null, 0];
  track.forEach((v, i) => {
    if (v == null) return;
    peak = Math.max(peak, v); now = v / peak - 1; max = Math.min(max, now);
    const r = track[i - 1] ? v / track[i - 1] - 1 : 0;
    if (r < worst[1]) worst = [dates[i], r];
  });
  return peak ? { max, now, worst } : null;
}

// Sharpe and Sortino over the days on which the account existed, with a year's T-bill rate as the safe return.
export function ratios(track, bill) {
  const r = [];
  track.forEach((v, i) => { if (v != null && track[i - 1] != null) r.push(v / track[i - 1] - 1 - bill / DAYS); });
  if (r.length < 60) return null;
  const m = mean(r), sd = Math.sqrt(sum(r.map(x => (x - m) ** 2)) / (r.length - 1)), down = Math.sqrt(mean(r.map(x => Math.min(x, 0) ** 2)));
  return { sharpe: m / sd * Math.sqrt(DAYS), sortino: m / down * Math.sqrt(DAYS) };
}

// Stocks only. A PE for a whole portfolio is its value divided by its share of the profits, not an average of PEs.
export function valuation(rows) {
  const all = sum(rows.map(r => r.value || 0)), of = l => sum(l.map(r => r.value)) / all;
  const pe = k => { const l = rows.filter(r => r.value && r[k] > 0), part = of(l); return { v: part >= .5 ? sum(l.map(r => r.value)) / sum(l.map(r => r.value / r[k])) : null, part }; };
  const g = rows.filter(r => r.value && r.fpe > 0 && r.eps0 > 0 && r.eps1 > 0), e = sum(g.map(r => r.value / r.fpe)), t = rows.filter(r => r.value && r.tm && r.p);
  return { fpe: pe('fpe'), tpe: pe('tpe'), growth: { v: of(g) >= .5 ? e / sum(g.map(r => r.value / r.fpe * r.eps0 / r.eps1)) - 1 : null, part: of(g) },
    up: { v: of(t) >= .5 ? sum(t.map(r => r.value * (r.tm / r.p - 1))) / sum(t.map(r => r.value)) : null, part: of(t) } };
}

export function mix(rows, value, sectors) {
  const l = rows.filter(r => r.value).sort((a, b) => b.value - a.value), all = sum(l.map(r => r.value)), by = {};
  if (!l.length) return null;
  for (const r of l) {
    const s = sectors[r.s] || 'Unknown', w = typeof s === 'string' ? { [s]: 1 } : s, t = sum(Object.values(w));
    for (const [k, v] of Object.entries(w)) by[k] = (by[k] || 0) + r.value * v / t;
  }
  const top = Object.entries(by).sort((a, b) => b[1] - a[1])[0];
  return { big: [l[0].s, l[0].value / value], top5: sum(l.slice(0, 5).map(r => r.value)) / value, equal: 1 / sum(l.map(r => (r.value / all) ** 2)), n: l.length, sector: [top[0], top[1] / value],
    sectors: Object.entries(by).map(([k, v]) => [k, v / value]).sort((a, b) => b[1] - a[1]) };
}

/* ---------- Several years of monthly returns: [month, account, SPY, T-bill], oldest first ---------- */
const grow = (l, k) => l.reduce((a, m) => a * (1 + m[k]), 1);
const each = (l, n) => l.slice(n - 1).map((_, i) => l.slice(i, i + n));

// Add the months after the saved ones from the account's daily track.
export function extend(months, dates, track, spy, bill) {
  const out = [...months];
  for (let i = 1; i < dates.length; i++) {
    const m = dates[i].slice(0, 7);
    if (m <= months.at(-1)[0] || (i < dates.length - 1 && dates[i + 1].slice(0, 7) === m)) continue;
    const from = dates.findLastIndex(d => d.slice(0, 7) < m);
    if (from >= 0 && track[from] != null) out.push([m, track[i] / track[from] - 1, spy[i] / spy[from] - 1, bill / 12]);
  }
  return out;
}
export function byYear(l) {
  const out = {};
  for (const m of l) (out[m[0].slice(0, 4)] ??= []).push(m);
  return Object.entries(out).map(([y, ms]) => ({ y, ms, own: grow(ms, 1) - 1, spy: grow(ms, 2) - 1 })).reverse();
}
// Return a year over the last n months, or in total when that is a year or less.
export const perYear = (l, n, k) => l.length < n ? null : grow(l.slice(-n), k) ** (n > 12 ? 12 / n : 1) - 1;
export function rolling(l, n) {
  const w = each(l, n).map(x => ({ from: x[0][0], to: x.at(-1)[0], own: grow(x, 1) ** (12 / n) - 1, spy: grow(x, 2) ** (12 / n) - 1 }));
  if (!w.length) return null;
  const by = [...w].sort((a, b) => a.own - b.own);
  return { all: w, last: w.at(-1), worst: by[0], best: by.at(-1), mean: mean(w.map(x => x.own)), spyMean: mean(w.map(x => x.spy)), up: w.filter(x => x.own > 0).length / w.length, won: w.filter(x => x.own > x.spy).length / w.length, n: w.length };
}
// Falls from one month-end high to the next, deepest first.
export function drops(l, k) {
  const out = []; let v = 1, high = 1, at = null, now = null;
  l.forEach((m, i) => {
    v *= 1 + m[k];
    if (v >= high) { if (now) { now.back = m[0]; now.months = i - now.i; out.push(now); now = null; } high = v; at = m[0]; return; }
    now ??= { from: at, i: i - 1, depth: 0 };
    if (v / high - 1 < now.depth) { now.depth = v / high - 1; now.low = m[0]; }
  });
  if (now) out.push({ ...now, back: null, months: l.length - 1 - now.i });
  return out.sort((a, b) => a.depth - b.depth);
}
export function monthly(l, k) {
  const r = l.map(m => m[k]), x = l.map(m => m[k] - m[3]), dev = a => { const m = mean(a); return Math.sqrt(sum(a.map(v => (v - m) ** 2)) / (a.length - 1)); };
  const s = l.map(m => m[2]), ms = mean(s), mr = mean(r), side = f => { const w = l.filter(m => f(m[2])); return mean(w.map(m => m[k])) / mean(w.map(m => m[2])); };
  const beta = sum(r.map((v, i) => (v - mr) * (s[i] - ms))) / sum(s.map(v => (v - ms) ** 2));
  return { sd: dev(r) * Math.sqrt(12), sharpe: mean(x) / dev(x) * Math.sqrt(12), sortino: mean(x) / Math.sqrt(mean(x.map(v => Math.min(v, 0) ** 2))) * Math.sqrt(12),
    beta, corr: beta * dev(s) / dev(r), alpha: (mean(x) - beta * mean(l.map(m => m[2] - m[3]))) * 12, up: r.filter(v => v > 0).length / r.length, upCatch: side(v => v > 0), downCatch: side(v => v < 0) };
}

// One stock against SPY over the past year: beta, and alpha a year with the range that 95% of the luck would explain.
export function alpha(c, m, tbill) {
  const x = [], y = [], f = (tbill || 0) / 252;
  for (let i = 1; i < c.length; i++) if (c[i] > 0 && c[i - 1] > 0 && m[i] > 0 && m[i - 1] > 0) { y.push(c[i] / c[i - 1] - 1 - f); x.push(m[i] / m[i - 1] - 1 - f); }
  const n = x.length; if (n < 120) return null;
  const avg = a => a.reduce((s, v) => s + v, 0) / n, mx = avg(x), my = avg(y), sxx = x.reduce((s, v) => s + (v - mx) ** 2, 0), beta = x.reduce((s, v, i) => s + (v - mx) * (y[i] - my), 0) / sxx, a = my - beta * mx;
  const left = y.reduce((s, v, i) => s + (v - a - beta * x[i]) ** 2, 0), se = Math.sqrt(left / (n - 2) * (1 / n + mx * mx / sxx));
  return { beta, alpha: a * 252, range: 1.96 * se * 252, days: n };
}
// The columns of the Financials screen: three, two and one fiscal years ago, and now. Now is the last twelve months with the latest balance sheet,
// or the last fiscal year when nothing newer is out, and then the others move back one year.
export function periods(f, staff = {}, current = null) {
  const newer = f.now && f.sheet && f.now.d > f.annual.at(-1)?.d, years = f.annual.slice(newer ? -3 : -4), near = d => { const k = Object.keys(staff).find(x => Math.abs(Date.parse(x) - Date.parse(d)) < 45 * 864e5); return k ? staff[k] : null; };
  const cols = years.map(y => ({ ...y, staff: near(y.d) }));
  if (newer) cols.push({ ...f.now, ...f.sheet, d: f.now.d, sheetDay: f.sheet.d, last12: true, staff: current ?? (staff[Object.keys(staff).sort().at(-1)] || null) });
  else if (cols.length) cols.at(-1).staff ??= current;
  // Counted from the dates, because a company that changed its year-end can have a gap.
  const end = Date.parse(cols.at(-1)?.d); cols.forEach((c, i) => { c.ago = i === cols.length - 1 ? 0 : Math.max(1, Math.ceil((end - Date.parse(c.d)) / 365.25 / 864e5 - .1)); });
  while (cols.length < 4) cols.unshift(null);
  return cols;
}
const over = (a, b) => a == null || !(b > 0) ? null : a / b;
// Figures saved at price p0, carried to today's price p: what depends on the price moves with it, the rest stays.
export function atPrice(c, p0, p) {
  const k = p > 0 && p0 > 0 ? p / p0 : 1, x = { ...c };
  for (const n of ['marketCap', 'tpe', 'fpe', 'priceToSalesTrailing12Months', 'priceToBook']) if (x[n] != null) x[n] *= k;
  if (x.dividendYield) x.dividendYield /= k;
  if (x.enterpriseToEbitda && c.enterpriseValue > 0 && c.marketCap) x.enterpriseToEbitda *= (c.enterpriseValue + c.marketCap * (k - 1)) / c.enterpriseValue;
  return x;
}
// Every ratio from the statements themselves. Null where the company does not report what it needs.
export function ratios4(y) {
  if (!y) return {};
  const ebitda = y.EBIT == null || y.ReconciledDepreciation == null ? null : y.EBIT + y.ReconciledDepreciation, quick = y.CurrentAssets == null ? null : y.CurrentAssets - (y.Inventory || 0);
  return { current: over(y.CurrentAssets, y.CurrentLiabilities), acid: over(quick, y.CurrentLiabilities), cash: y.CurrentLiabilities == null ? null : over(y.CashCashEquivalentsAndShortTermInvestments, y.CurrentLiabilities),
    working: y.CurrentAssets == null || y.CurrentLiabilities == null ? null : y.CurrentAssets - y.CurrentLiabilities,
    debtEquity: over(y.TotalDebt, y.StockholdersEquity), liabAssets: over(y.TotalLiabilitiesNetMinorityInterest, y.TotalAssets), debtEbitda: over(y.TotalDebt, ebitda), cover: over(y.EBIT, y.InterestExpense),
    gross: over(y.GrossProfit, y.OperatingRevenue), operating: over(y.OperatingIncome, y.OperatingRevenue), net: over(y.NetIncomeCommonStockholders, y.OperatingRevenue), roe: over(y.NetIncomeCommonStockholders, y.StockholdersEquity), roa: over(y.NetIncomeCommonStockholders, y.TotalAssets),
    turnover: over(y.OperatingRevenue, y.TotalAssets), perHead: over(y.NetIncomeCommonStockholders, y.staff), salesHead: over(y.OperatingRevenue, y.staff) };
}
