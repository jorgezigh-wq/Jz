// Yahoo Finance access. Used by the browser extension (live) and by refresh.mjs (saved copy).
const Q1 = 'https://query1.finance.yahoo.com';
const Q2 = 'https://query2.finance.yahoo.com';
export const BENCH = 'SPY';
export const MARKET = [BENCH, 'QQQ', 'IWM'];
export const NASDAQ = '^IXIC'; // the Nasdaq Composite, only for the alerts

const chunk = (a, n) => a.length ? [a.slice(0, n), ...chunk(a.slice(n), n)] : [];
const nyDay = t => new Date(t * 1000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const raw = x => (x && typeof x === 'object' ? x.raw : x) ?? null;

async function pool(items, n, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: n }, async () => {
    while (queue.length) await fn(queue.shift());
  }));
}

// A year and a week: "1y" starts on the same date a year ago, which on December 31 drops the close that the whole year is measured from.
const YEAR = () => { const now = Math.floor(Date.now() / 1000); return `period1=${now - 372 * 86400}&period2=${now + 86400}`; };
export class Yahoo {
  // get(url) resolves to a Response. The caller decides on cookies and headers.
  // other(url), if given, is a second way to the same addresses with its own cookies. Whichever gets the crumb is used for what needs it.
  constructor(get, other = null) {
    // Nothing may wait for ever: an answer that does not come in 25 seconds counts as none.
    const timed = get => url => { let t; return Promise.race([get(url), new Promise((_, no) => { t = setTimeout(() => no(new Error('no answer')), 25e3); })]).finally(() => clearTimeout(t)); };
    this.get = timed(get); this.ways = [this.get, ...(other ? [timed(other)] : [])]; this.signed = this.get;
    this.crumb = null;
  }

  async json(url) {
    const r = await this.get(url);
    if (!r.ok) throw new Error(`Yahoo answered ${r.status}`);
    return r.json();
  }

  // Yahoo gives analyst data only to a visitor that holds its cookie and matching crumb.
  async login() {
    let why = 'no answer';
    for (const way of this.ways) { await way('https://fc.yahoo.com/').catch(() => {});
    for (const host of [Q2, Q1]) {
      const r = await way(host + '/v1/test/getcrumb').catch(() => null); if (r) why = 'answer ' + r.status;
      const text = r?.ok ? (await r.text()).trim() : '';
      if (text && text.length < 40 && !/[<{ ]/.test(text)) { this.signed = way; return this.crumb = text; }
    } }
    throw new Error('no access code, ' + why);
  }

  // One year of daily closes on a shared list of dates.
  async history(symbols) {
    const bars = {};
    const failed = [];
    const one = async s => {
      try {
        const j = await this.json(`${Q1}/v8/finance/chart/${encodeURIComponent(s)}?${YEAR()}&interval=1d&events=div`);
        const r = j.chart.result[0], close = r.indicators.quote[0].close;
        const m = new Map();
        r.timestamp.forEach((t, i) => close[i] != null && m.set(nyDay(t), close[i]));
        const div = Object.values(r.events?.dividends || {}).map(d => [nyDay(d.date), d.amount]).sort();
        bars[s] = { m, div, name: r.meta.longName || r.meta.shortName || s, p: r.meta.regularMarketPrice, t: r.meta.regularMarketTime };
      } catch { failed.push(s); }
    };
    await one(BENCH); // stop here when Yahoo refuses, before asking for every stock
    if (!bars[BENCH]) throw new Error('no price history');
    await pool(new Set([...MARKET.slice(1), ...symbols]), 5, one);
    const dates = [...bars[BENCH].m.keys()].sort();
    if (dates.length < 100) throw new Error('incomplete price history');
    const c = {}, names = {}, last = {};
    for (const [s, b] of Object.entries(bars)) {
      let prev = null;
      c[s] = dates.map(d => (prev = b.m.get(d) ?? prev) == null ? null : +prev.toFixed(4));
      names[s] = b.name;
      last[s] = { p: b.p, t: b.t };
    }
    // The market funds' dividends, so that they can be compared with accounts that receive theirs.
    const div = Object.fromEntries(MARKET.filter(s => bars[s]).map(s => [s, bars[s].div]));
    return { dates, c, names, last, div, failed };
  }

  // One year of the Nasdaq Composite: [date, close, lowest price of the day].
  async nasdaq() {
    const r = (await this.json(`${Q1}/v8/finance/chart/${encodeURIComponent(NASDAQ)}?${YEAR()}&interval=1d`)).chart.result[0], q = r.indicators.quote[0];
    const days = r.timestamp.map((t, i) => [nyDay(t), q.close[i], q.low?.[i] ?? q.close[i]]).filter(d => d[1] > 0);
    if (days.length < 100) throw new Error('incomplete Nasdaq history');
    return days.map(([d, c, lo]) => [d, +c.toFixed(2), +lo.toFixed(2)]);
  }

  // The last pre-market price of the latest trading day. Yahoo's quotes drop it once the market opens. p is null where nothing traded.
  async early(symbols) {
    const out = {};
    await pool(new Set([...MARKET, ...symbols]), 5, async s => {
      try {
        const r = (await this.json(`${Q1}/v8/finance/chart/${encodeURIComponent(s)}?range=1d&interval=5m&includePrePost=true`)).chart.result[0];
        const open = r.meta.currentTradingPeriod.regular.start, close = r.indicators.quote[0].close, t = r.timestamp || [];
        const i = t.findLastIndex((x, k) => x < open && close[k] != null);
        out[s] = { d: nyDay(open), p: i < 0 ? null : close[i] };
      } catch {}
    });
    return out;
  }

  async quotes(symbols) {
    const all = [...new Set([...MARKET, ...symbols])], out = {};
    if (this.crumb) {
      const r = await this.signed(`${Q1}/v7/finance/quote?symbols=${encodeURIComponent(all.join(','))}&crumb=${encodeURIComponent(this.crumb)}`);
      if (r.ok) {
        for (const q of (await r.json()).quoteResponse.result) {
          if (!(q.regularMarketPrice > 0)) continue; // a missing price never replaces a good one
          out[q.symbol] = { p: q.regularMarketPrice, prev: q.regularMarketPreviousClose, t: q.regularMarketTime, state: q.marketState,
            lo: q.regularMarketDayLow, hi: q.regularMarketDayHigh, vol: q.regularMarketVolume, lo52: q.fiftyTwoWeekLow, hi52: q.fiftyTwoWeekHigh,
            pre: q.marketState === 'PRE' ? q.preMarketPrice ?? null : null, post: q.marketState === 'PRE' ? null : q.postMarketPrice ?? null };
        }
        if (!out[BENCH]) throw new Error('incomplete prices');
        return out;
      }
      if (r.status !== 401 && r.status !== 403) throw new Error(`Yahoo answered ${r.status}`);
      this.crumb = null; // it expires on a screen left open for long: get another, and use the public prices meanwhile
      this.login().catch(() => {});
    }
    for (const part of chunk(all, 20)) {
      const j = await this.json(`${Q1}/v8/finance/spark?symbols=${encodeURIComponent(part.join(','))}&range=1d&interval=5m`);
      for (const [s, q] of Object.entries(j)) {
        // A bar stamped at the closing bell holds after-hours trades, so stop before it.
        const i = q.close.findLastIndex((x, k) => x != null && !(q.timestamp[k] >= q.end));
        if (q.close[i] > 0) out[s] = { p: q.close[i], prev: q.previousClose ?? q.chartPreviousClose, t: q.timestamp[i] };
      }
    }
    return out;
  }

  // Everything the page of one stock shows. Needs the crumb.
  async company(s) {
    return parseCompany(await this.summary(s, 'price,summaryDetail,defaultKeyStatistics,financialData,earningsTrend,calendarEvents,earningsHistory,assetProfile'));
  }
  async summary(s, modules) {
    let r;
    for (let i = 0; i < 2; i++) {
      if (!this.crumb) await this.login();
      r = await this.signed(`${i ? Q2 : Q1}/v10/finance/quoteSummary/${encodeURIComponent(s)}?modules=${modules}&crumb=${encodeURIComponent(this.crumb)}`);
      if (r.ok) return (await r.json()).quoteSummary.result[0];
      if (r.status === 401 || r.status === 403) this.crumb = null; // expired, or it belongs to other cookies
    }
    throw new Error('answer ' + r.status);
  }
  // Today's and the year's lowest and highest price. No crumb needed.
  async range(s) {
    const m = (await this.json(`${Q1}/v8/finance/chart/${encodeURIComponent(s)}?range=1d&interval=1d`)).chart.result[0].meta;
    return { lo: m.regularMarketDayLow, hi: m.regularMarketDayHigh, lo52: m.fiftyTwoWeekLow, hi52: m.fiftyTwoWeekHigh };
  }

  // The statements of the last fiscal years, the last twelve months and the latest balance sheet: { cur, annual: [{ d, Name: value }], now: { d, ... }, sheet: { d, ... } }. No crumb needed.
  async statements(s) {
    const from = Math.floor(Date.now() / 1000) - 6 * 366 * 86400, names = [...FLOWS.flatMap(k => ['annual' + k, 'trailing' + k]), ...LEVELS.flatMap(k => ['annual' + k, 'quarterly' + k])], got = {}; let cur = null;
    for (const part of chunk(names, 30)) {
      const j = await this.json(`${Q1}/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(s)}?type=${part.join(',')}&period1=${from}&period2=${Math.floor(Date.now() / 1000)}`);
      for (const r of j.timeseries.result || []) { const k = r.meta.type[0]; got[k] = (r[k] || []).filter(Boolean).map(x => { cur ??= x.currencyCode; return [x.asOfDate, x.reportedValue.raw]; }); }
    }
    // Only years with a balance sheet or revenue, newest last.
    const dates = [...new Set([...(got.annualOperatingRevenue || []), ...(got.annualTotalAssets || [])].map(x => x[0]))].sort();
    const at = (list, d) => (list || []).find(x => x[0] === d)?.[1] ?? null, last = kind => l => l.map(k => (got[kind + k] || []).at(-1)?.[0]).filter(Boolean).sort().at(-1);
    const flowDay = last('trailing')(['OperatingRevenue', 'NetIncomeCommonStockholders']), levelDay = last('quarterly')(['TotalAssets']);
    const row = (kind, l, d) => Object.fromEntries(l.map(k => [k, at(got[kind + k], d)]));
    return { cur, annual: dates.map(d => ({ d, ...row('annual', [...FLOWS, ...LEVELS], d) })),
      now: flowDay && { d: flowDay, ...row('trailing', FLOWS, flowDay) }, sheet: levelDay && { d: levelDay, ...row('quarterly', LEVELS, levelDay) } };
  }

  async fundamentals(symbols, onEach = () => {}) {
    if (!this.crumb) await this.login();
    const out = {}, failed = [];
    await pool(symbols, 3, async s => {
      try {
        out[s] = parseSummary(await this.summary(s, 'summaryDetail,defaultKeyStatistics,financialData,earningsTrend'));
        onEach(s, out[s]);
      } catch { failed.push(s); }
    });
    return { data: out, failed };
  }
}

const FLOWS = ['OperatingRevenue', 'GrossProfit', 'OperatingIncome', 'EBIT', 'ReconciledDepreciation', 'InterestExpense', 'NetIncomeCommonStockholders', 'FreeCashFlow'];
const LEVELS = ['CashCashEquivalentsAndShortTermInvestments', 'AccountsReceivable', 'Inventory', 'CurrentAssets', 'TotalAssets', 'CurrentLiabilities', 'TotalDebt', 'TotalLiabilitiesNetMinorityInterest', 'StockholdersEquity'];
function parseCompany(r) {
  const pick = (o, l) => Object.fromEntries(l.map(k => { const v = raw(o?.[k]); return [k, v !== null && typeof v === 'object' ? null : v]; }));
  const trend = p => r.earningsTrend?.trend?.find(t => t.period === p) || {}, then = p => { const t = trend(p); return raw(t.epsTrend?.['90daysAgo']); }, e = r.calendarEvents?.earnings, hist = r.earningsHistory?.history || [], h = hist.at(-1);
  return { ...parseSummary(r), then0: then('0y'), then1: then('+1y'), growth0: raw(trend('0y').revenueEstimate?.growth), growth1: raw(trend('+1y').revenueEstimate?.growth),
    ...pick(r.summaryDetail, ['marketCap', 'dividendYield', 'dividendRate', 'payoutRatio', 'averageVolume', 'fiftyDayAverage', 'twoHundredDayAverage', 'priceToSalesTrailing12Months', 'totalAssets', 'yield']),
    ...pick(r.defaultKeyStatistics, ['enterpriseValue', 'enterpriseToEbitda', 'priceToBook', 'shortPercentOfFloat', 'dateShortInterest', 'heldPercentInsiders', 'heldPercentInstitutions', 'annualReportExpenseRatio']),
    ...pick(r.financialData, ['revenueGrowth', 'grossMargins', 'operatingMargins', 'profitMargins', 'returnOnEquity', 'freeCashflow', 'totalCash', 'totalDebt', 'financialCurrency']),
    yearly: raw(r.summaryDetail?.beta), nextEarnings: raw(e?.earningsDate?.[0]), guess: !!e?.isEarningsDateEstimate, beat: raw(h?.surprisePercent), beats: hist.filter(x => raw(x.surprisePercent) > 0).length, reports: hist.filter(x => raw(x.surprisePercent) != null).length,
    type: /\bET[CPF]\b/.test(raw(r.price?.longName) || '') ? 'ETF' : raw(r.price?.quoteType), // London lists its exchange-traded funds as shares
    cur: r.price?.currency || 'USD', ...pick(r.assetProfile, ['sector', 'industry', 'fullTimeEmployees', 'city', 'country', 'longBusinessSummary']),
    officers: (r.assetProfile?.companyOfficers || []).slice(0, 12).map(o => ({ name: o.name, title: o.title, age: o.age ?? null })) };
}

export function parseSummary(r) {
  const sd = r.summaryDetail || {}, ks = r.defaultKeyStatistics || {}, fd = r.financialData || {};
  const year = p => (r.earningsTrend?.trend || []).find(t => t.period === p) || {};
  const a = year('0y'), b = year('+1y');
  return {
    beta: raw(sd.beta) ?? raw(ks.beta) ?? raw(ks.beta3Year),
    tpe: raw(sd.trailingPE), fpe: raw(sd.forwardPE) ?? raw(ks.forwardPE), teps: raw(ks.trailingEps),
    fy0: a.endDate || null, fy1: b.endDate || null,
    eps0: raw(a.earningsEstimate?.avg), eps1: raw(b.earningsEstimate?.avg),
    epsCur: a.earningsEstimate?.earningsCurrency || 'USD',
    rev0: raw(a.revenueEstimate?.avg), rev1: raw(b.revenueEstimate?.avg),
    revCur: a.revenueEstimate?.revenueCurrency || fd.financialCurrency || 'USD',
    tl: raw(fd.targetLowPrice), tm: raw(fd.targetMeanPrice), th: raw(fd.targetHighPrice),
    n: raw(fd.numberOfAnalystOpinions),
  };
}
