// The private Analysis screen and its sheet: what the numbers suggest looking at, for the owner of this app and never for clients.
// Two kinds of figures. The live ones are worked out here from today's prices and holdings. The saved ones (Monte Carlo, regressions, tests on new data)
// come with the holdings file and carry the date they were worked out. Nothing here is used by the client fact sheet (sheet() in app.js).
import * as calc from './stats.js';

export const PRIVATE = 'PRIVATE. For my own use, not for clients.';
const FACTORS = ['MKT', 'SIZE', 'VALUE', 'MOM', 'BONDS', 'BTC'], SHORT = ['Market', 'Smaller firms', 'Value or growth', 'Momentum', 'Bonds', 'Bitcoin'];

// f: the app's own formatting (num, pct, usd, esc, table, onDay). c: what the app knows now.
// Saved betas and loss limits, brought to today's part in stocks: with a loan or cash, that part moves with the prices.
const toNow = (a, x) => { const k = a?.lev > 0 && x.shares > 0 ? x.shares / x.value / a.lev : 1; return a && a.beta && a.day && a.mc && a.test && a.f20 && a.f30 && a.below ? { growth: [], young: [], ...a, beta: a.beta.map(b => b * k), day: a.day.map(b => b * k) } : null; };

export function analysis(f, c) {
  const { num, usd, esc, table } = f, { x, saved, name } = c, a = toNow(saved?.accounts?.[x.p.id], x), V = x.value, blocks = [], add = (...h) => blocks.push(...h.filter(Boolean));
  const p0 = v => v == null ? '–' : (v < -.005 ? '−' : '') + num(Math.abs(v) * 100, 0) + '%', p1 = v => v == null ? '–' : (v < 0 ? '−' : '') + num(Math.abs(v) * 100, 1) + '%', sg = v => (v > 0 ? '+' : '') + p0(v), n2 = v => (v < 0 ? '−' : '') + num(Math.abs(v), 2);
  const about = v => { const b = Math.abs(v), s = b < 1e3 ? 1 : b < 1e4 ? 10 : b < 1e5 ? 100 : b < 1e6 ? 1000 : 10000; return usd(Math.round(v / s) * s, 0); };
  const range = l => { const [y, z] = [Math.min(...l), Math.max(...l)].map(p0); return y === z ? y : `${y.slice(0, -1)} to ${z}`; }, and = l => l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0] || '';
  const day = saved && new Date(saved.date + 'T12:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }), from = day ? `<p class="small stamp">Worked out ${day}${c.moved ? '. The holdings have changed since then, so read it as a guide until it is worked out again' : ", shown at today's value"}.</p>` : '';
  const risk = calc.risk(x.rows, V, c.spy), shares = risk?.share || [], top = shares[0], loan = x.cash < 0, dom = top?.part >= .35, year = c.fall;
  const block = (h, body) => `<section class="blk"><h3>${h}</h3>${body}</section>`, ask = q => q ? `<p class="consider"><b>To consider:</b> ${q}</p>` : '';

  /* ---------- the account at a glance ---------- */
  const cell = ([k, v, s]) => `<div><dt>${k}</dt><dd>${v}${s ? `<small>${s}</small>` : ''}</dd></div>`;
  add(`<section class="blk"><dl class="figures">${[['Value', usd(V, 0)], [loan ? 'Margin loan' : 'Cash', loan ? usd(-x.cash, 0) : p0(x.cash / V), loan ? '' : usd(x.cash, 0)], ...(x.other ? [['Bond', p0(x.other / V), usd(x.other, 0)]] : []),
    ...(a ? [['Beta, next 60 days', n2(a.beta[0]), `likely ${num(a.beta[1], 1)} to ${num(a.beta[2], 1)}`]] : [['Beta', n2(x.beta)]]), ['Yearly swings', p0(x.sd), 'past year'], ...(a ? [['Acts like', `${a.bets} ${a.bets === 1 ? 'bet' : 'bets'}`, `${x.rows.length} holdings`]] : [])].map(cell).join('')}</dl></section>`);
  const beta = a?.beta[0] ?? x.beta;
  add(`<section class="blk lead">${loan ? `<b>The margin loan of ${usd(-x.cash, 0)} is the main risk here, not any one stock.</b> Each 1% that the holdings move is about ${num((V - x.cash) / V, 1)}% for the owner. ` : top && (dom || top.part >= 1.25 * top.w) ? `<b>${esc(top.s)} makes ${p0(top.part)} of the ups and downs</b> on ${p0(top.w)} of the account. ` : top ? `No single stock dominates: ${esc(top.s)} is the largest source of ups and downs, at ${p0(top.part)}. ` : ''}A 10% fall in the S&amp;P 500 would mean a loss of about ${p0(beta * .1)} here, or ${about(beta * .1 * V)}.</section>`);

  /* ---------- decision points, from today's prices ---------- */
  const flags = [], flag = (h, t, q) => flags.push([h, t, q]);
  if (loan) { const h = V - x.cash; flag('The margin loan makes every move larger', `The owner's part is ${p0(V / h)} of the holdings. ${a?.margin ? `The simulation started at ${p0(a.margin.own)}, on ${day}. In ${range(a.margin.below)} of its years the part fell below ${p0(a.margin.line)}, where a broker may ask for more money, and in ${range(a.margin.zero)} nothing was left. It assumes no forced sales. The ${p0(a.margin.line)} line and loan interest of ${p0(a.margin.rate)} are assumptions, because the loan's terms aren't in the files.` : ''}`, 'is there cash elsewhere if the broker asks for more?'); }
  const hot = shares.filter(s => s.part >= 1.5 * s.w && s.part - s.w >= .03).slice(0, 4);
  if (dom || hot.length) { const s = dom ? top : hot[0], more = hot.filter(y => y !== s);
    flag(`${esc(s.s)} is ${p0(s.w)} of the account and ${p0(s.part)} of its ups and downs`, `${more.length ? `With ${and(more.map(y => esc(y.s)))}, it is ${p0([s, ...more].reduce((t, y) => t + y.w, 0))} of the account and ${p0([s, ...more].reduce((t, y) => t + y.part, 0))} of its ups and downs. ` : ''}If ${esc(s.s)} alone fell 40%, the account would lose about ${about(.4 * s.w * V)}, or ${p1(.4 * s.w)}.`, 'is it meant to decide this much of the result?'); }
  const tr = x.p.trade, d = tr && tr.value - tr.left;
  if (tr?.left && tr.year === c.year && Math.abs(d) >= .005 * tr.value) flag(`This year's trades left the account about ${about(Math.abs(d))} ${d < 0 ? 'behind' : 'ahead'}`, `With no trades in ${tr.year}, and any money added or moved in left in cash, it would have been worth ${usd(tr.left, 0)} on ${f.onDay(tr.asof)}. It was worth ${usd(tr.value, 0)}, after commissions and fees and before taxes.${x.real?.since ? ` It only opened on ${x.real.since}, so this compares the stocks with holding cash.` : c.funded ? ` It held almost nothing before ${c.funded}, so this mostly compares the stocks with holding cash.` : ''}`, d < 0 ? 'is the next change worth more than what it costs?' : 'doing better than not trading in one year does not show skill. What would show you that the trades are worth their cost?');
  const now = c.companies, moved = x.rows.filter(r => r.value).map(r => { const k = now(r.s), z = r.c?.length > 63 && r.c.at(-63) ? r.p / r.c.at(-63) - 1 : null; return { s: r.s, w: r.value / V, price: z, rev: k?.then1 > 0 && k.eps1 != null ? k.eps1 / k.then1 - 1 : null, at: k?.at }; }).filter(r => r.rev != null).sort((y, z) => z.w - y.w);
  const cuts = moved.filter(r => r.rev <= -.1), ups = moved.filter(r => r.rev >= .03 && r.price != null && r.price <= -.1), cut = cuts.slice(0, 3), up = ups.slice(0, 3), some = (l, n) => l.length > 3 ? ` (the 3 largest of ${l.length})` : '', say = r => `<b>${esc(r.s)}</b> (forecast ${sg(r.rev)}, price ${r.price == null ? 'not known' : sg(r.price)})`;
  if (cut.length || up.length) flag('Where analysts changed their minds in the past 90 days', `${cut.length ? `They cut next year's earnings for ${and(cut.map(say))}${some(cuts)}. ` : ''}${up.length ? `The price fell while the forecast rose for ${and(up.map(say))}${some(ups)}. ` : ''}Analysts are often wrong.`, `${cut.length ? `is the reason for owning ${and(cut.map(r => esc(r.s)))} still true?` : 'does the fall change the reason for owning them?'}`);
  const t0 = c.now / 1000, soon = x.rows.filter(r => r.value).map(r => ({ s: r.s, w: r.value / V, t: now(r.s)?.nextEarnings, guess: now(r.s)?.guess })).filter(r => r.t > t0 - 43200 && r.t < t0 + 45 * 86400).sort((y, z) => y.t - z.t);
  const week = soon.map(r => soon.filter(y => y.t >= r.t && y.t <= r.t + 4 * 86400)).sort((y, z) => z.reduce((t, r) => t + r.w, 0) - y.reduce((t, r) => t + r.w, 0))[0], ww = week?.reduce((t, r) => t + r.w, 0), date = t => new Date(t * 1000).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' });
  if (week?.length > 1 && ww >= .2) flag(`${p0(ww)} of the account reports results ${date(week[0].t) === date(week.at(-1).t) ? 'on ' + date(week[0].t) : `from ${date(week[0].t)} to ${date(week.at(-1).t)}`}`, `${and(week.map(r => `${esc(r.s)} (${date(r.t)})`))}.${week.some(r => r.guess) ? ` ${week.every(r => r.guess) ? 'These dates are' : 'Some of these dates are'} expected, not confirmed.` : ''}`, 'are these sizes right going into those days?');
  const steps = c.plan && !loan && x.cash / V >= .02 ? c.plan.steps.filter(s => s.at > c.plan.down) : [];
  if (steps.length) { let left = x.cash;
    const rows = steps.map(s => { const put = left * s.part; left -= put; return [`After the ${p0(s.at)} step<small>Nasdaq at ${num(c.plan.peak * (1 - s.at), 0)}</small>`, usd(put, 0), usd(left, 0), usd(-.2 * (x.cash - left), 0), usd(.2 * (x.cash - left), 0)]; });
    flag('What your cash plan would do here', `The Nasdaq is ${p1(c.plan.down)} below its peak. ${a?.plan ? `Within a year, the 20% step was reached in ${range(a.plan.p1)} of the simulated paths and the 25% step in ${range(a.plan.p2)}. The plan changed the average result after a year by ${Math.max(...a.plan.diff.map(Math.abs)) < .002 ? 'almost nothing' : `${p1(a.plan.diff[0])} to ${p1(a.plan.diff[1])} of the account`}.` : ''}<table>${table(['', 'Cash put in', 'Cash left', 'If the market falls 20% more', 'If it rises 20%'], rows)}</table>`, left < 1 ? 'is it right to have no cash left after the last step?' : ''); }
  add(`<section class="blk keep"><h2>What to look at</h2><p class="small">From today's prices and holdings.</p></section>`);
  if (!flags.length) add('<section class="blk"><p>Nothing here passed the limits today: no stock with far more risk than its size, no large cuts in earnings forecasts, and no crowded week of results.</p></section>');
  flags.forEach(([h, t, q], i) => add(`<section class="blk flag"><b class="n">${i + 1}</b><div><h3>${h}</h3><p>${t.replace(/<table>/, '</p><table>')}${t.includes('<table>') ? '' : '</p>'}${ask(q)}</div></section>`));

  /* ---------- where it could be in a year ---------- */
  if (a) {
    const m = a.mc, hi = Math.max(m[5], 1) * 1.04, at = v => (v / hi * 100).toFixed(1) + '%', w = (y, z) => ((z - y) / hi * 100).toFixed(1) + '%';
    add(block('Where it could be in a year (Monte Carlo)', `<div class="mc" role="img" aria-label="Range of simulated values after a year"><i style="left:${at(m[0])};width:${w(m[0], m[5])}"></i><i class="mid" style="left:${at(m[1])};width:${w(m[1], m[4])}"></i><b style="left:${at(1)}"></b></div>
      <dl class="figures">${[['1 in 20 ends below', about(m[0] * V)], ['The middle half', `${about(m[1] * V)} to ${about(m[4] * V)}`], ['1 in 20 ends above', about(m[5] * V)]].map(cell).join('')}</dl>
      <p>The dark line is today. The middle path is ${about(m[2] * V)} to ${about(m[3] * V)}. ${range(a.below)} of the paths end below today. A fall from a high of 20% or more happened in ${range(a.f20)} of them, and of 30% or more in ${range(a.f30)}.</p>${from}`));
  }

  /* ---------- risk ---------- */
  if (shares.length) { const l = shares.filter(s => s.w >= .005).slice(0, 8), mx = Math.max(...l.map(s => Math.max(s.w, s.part)), .01), bar = (v, k) => `<i class="${k}" style="width:${(Math.max(0, v) / mx * 100).toFixed(1)}%"></i>`;
    add(block('What drives the ups and downs', `<table class="drive">${table(['', '', 'Of the account', 'Of the ups and downs'], l.map(s => [`<b>${esc(s.s)}</b>`, `<span class="two2">${bar(s.w, 'a')}${bar(s.part, 'b')}</span>`, p0(s.w), `<b>${p0(s.part)}</b>`]))}</table><p class="small">From today's prices, with the past year of moves.${risk.market == null ? '' : ` The market alone explains ${p0(risk.market)} of them.`}</p>`)); }
  add(block('How bad a day or a fall can be', `<table>${table(['', 'Loss', 'Of the account'], [...(a ? [['1 day in 20', about(a.day[0] * V) + ' or more', p1(a.day[0])], ['1 day in 100', about(a.day[1] * V) + ' or more', p1(a.day[1])]] : []), ...(year ? [['Worst day of the past year<small>' + f.onDay(year.worst[0]) + '</small>', about(-year.worst[1] * V), p1(-year.worst[1])], ['Worst fall of the past year', about(-year.max * V), p1(-year.max)]] : [])])}</table>
    ${a ? `<p>Tested on ${num(a.test[0], 0)} days since ${a.test[5]}: the first limit was passed on ${a.test[1]}, against ${num(a.test[2], 0)} expected, and the second on ${a.test[3]}, against ${num(a.test[4], 0)}.</p>` : ''}<p class="small">The past year holds today's portfolio through it. It is not what the account went through.${x.other ? ' The bond has no daily price, so its risk is mostly missing.' : ''}</p>${a ? from : ''}`));

  /* ---------- regressions ---------- */
  if (a?.tilts) {
    const v = a.tilts.VALUE, inG = x.rows.filter(r => a.growth.includes(r.s)).reduce((t, r) => t + r.value, 0) / V;
    add(block('Multivariate regression: what the account leans on', `<table>${table(['', 'Coefficient', '95% range', 'Reliable?'], FACTORS.map(k => { const t = a.tilts[k]; return [saved.names?.[k] || k, n2(t[0]), `${n2(t[1])} to ${n2(t[2])}`, t[3] ? '<b>yes</b>' : 'not shown']; }))}</table>
      <p>All six together explain ${p0(a.r2[0])} of its daily moves, and the S&amp;P 500 alone ${p0(a.r2[1])}. ${v[3] && v[0] < 0 ? `The lean to growth is reliable${inG > .005 ? `: ${p0(inG)} of the account is in stocks that clearly lean that way (${and(a.growth.slice(0, 9).map(esc))}${a.growth.length > 9 ? ' and others' : ''})` : ''}.` : v[3] ? 'The lean to value is reliable.' : 'There is no reliable lean to growth or value.'} Based on ${num(a.days, 0)} days. "Not shown" means the data can't tell the effect from zero, not that it is zero.</p>${v[3] && v[0] < 0 && inG > .4 ? ask('are the growth stocks one bet you want at this size?') : ''}${from}`));
    const l = x.rows.filter(r => r.value && saved.stocks?.[r.s]).sort((y, z) => z.value - y.value).slice(0, 25), none = x.rows.filter(r => r.value && !saved.stocks?.[r.s]).map(r => esc(r.s));
    if (l.length) add(block(`Multivariate regression: each stock on the same six factors`, `<div class="scroll"><table class="mv">${table(['', 'Weight', ...SHORT, 'All six explain'], l.map(r => { const s = saved.stocks?.[r.s]; return [`<b>${esc(r.s)}</b>`, p1(r.value / V), ...s[0].map((b, i) => s[1][i] ? `<b>${n2(b)}</b>` : `<span class="soft">${n2(b)}</span>`), p0(s[2])]; }))}</table></div>
      <p class="small">1.20 on the market means the stock tends to move 1.2% for each 1% in the market, with the other factors held still, so it can differ from the beta above, which looks at the market alone. Below zero under "Value or growth" is a lean to growth. Bold is reliable after correcting for so many tests; gray is not.${l.some(r => saved.stocks?.[r.s][2] > .99) ? ' A Bitcoin fund follows Bitcoin by design, so its row is not a finding.' : ''}${none.length ? ` Not here: ${and(none)}, too new to measure.` : ''}${x.rows.length > 25 ? ' The 25 largest are shown.' : ''}</p>${from}`));
  }

  /* ---------- what to keep in mind ---------- */
  const mind = [];
  if (a?.rec) { const [, al, lo, hi] = a.rec.v; mind.push(`<b>Edge over the market, ${x.real?.est ? 'rebuilt record, a close estimate' : 'real record'} (${a.rec.span}):</b> ${p1(al)} a year after its beta, anywhere from ${p0(lo)} to ${p0(hi)}. ${lo < 0 && hi > 0 ? 'That range is too wide to say if there is skill or not.' : 'Zero is outside that range.'}`); }
  else if (a?.why) mind.push(`<b>Edge over the market:</b> can't be measured. ${a.why}`);
  if (x.other) mind.push(`<b>The bond:</b> it has no daily price. If it lost half its value, that would be ${about(x.other / 2)}.`);
  if (a?.young.length) mind.push(`<b>Too young to test:</b> ${and(a.young.map(esc))}.`);
  for (const n of a?.notes || []) mind.push(n);
  if (!a) mind.push('The Monte Carlo and the regressions have not been worked out for this portfolio yet. Ask Claude for them.');
  add(block('What to keep in mind', `<ul>${mind.map(m => `<li>${m}</li>`).join('')}</ul>`));
  if (a?.more) { add(`<section class="blk keep"><h2>More on this account</h2>${from}</section>`); for (const m of a.more) add(block(m.h, `${m.p ? `<p>${m.p}</p>` : ''}${m.rows ? `<table>${table(m.head, m.rows)}</table>` : ''}${m.sure ? `<p class="small"><b>How sure:</b> ${m.sure}</p>` : ''}${ask(m.ask)}`)); }
  return blocks;
}

// How far to trust all this: what was right on data the methods had never seen.
export function tested(f, saved) {
  const t = saved?.test, { table } = f; if (!t?.rows) return [];
  const list = (l = []) => `<ul>${l.map(y => `<li>${y}</li>`).join('')}</ul>`;
  return [`<section class="blk keep"><h2>What can be predicted, and what can't</h2><p>${t.lead}</p></section>`,
    `<section class="blk"><h3>How often each forecast was right on new data</h3><table class="hits">${table(['', 'Right', 'Simple guess', 'Better?'], t.rows.map(r => [r[0], `<b>${r[1]}%</b>`, `${r[2]}%<small>${r[3]}</small>`, r[4] ? '<b>yes</b>' : 'no']))}</table><p class="small">${t.how}</p></section>`,
    `<section class="blk"><h3>What held up</h3>${list(t.held)}</section>`, `<section class="blk"><h3>What failed</h3>${list(t.failed)}</section>`];
}

export const FINE = `<section class="blk"><p class="small fine">Live figures use today's prices from Yahoo Finance. Saved figures carry their date. The Monte Carlo assumes that stocks earn 4.5% a year more than cash, with no deposits and no taxes, and never uses the stocks' own past returns. The regressions use daily returns. These are calculations and questions for your own decisions, not predictions or investment advice. <b>${PRIVATE}</b></p></section>`;

// Every account side by side, and the stocks that several of them share. l: one entry per account, as for analysis().
export function comparison(f, l) {
  const { num, usd, esc, table } = f, p0 = v => v == null ? '–' : num(v * 100, 0) + '%', range = r => r ? (p0(r[0]) === p0(r[1]) ? p0(r[0]) : `${p0(r[0]).slice(0, -1)} to ${p0(r[1])}`) : '–', about = v => { const s = v < 1e3 ? 1 : v < 1e4 ? 10 : v < 1e5 ? 100 : 1000; return usd(Math.round(v / s) * s, 0); };
  const rows = l.map(({ x, saved, spy, name }) => { const a = toNow(saved?.accounts?.[x.p.id], x), t = calc.risk(x.rows, x.value, spy)?.share[0], g = a?.tilts?.VALUE, grow = a && x.rows.filter(r => a.growth.includes(r.s)).reduce((s, r) => s + r.value, 0) / x.value;
    return [`<button class="pick" data-id="${esc(x.p.id)}">${esc(name)}</button>`, usd(x.value, 0), num(a?.beta[0] ?? x.beta), p0(x.sd), t ? `${esc(t.s)} ${p0(t.part)}` : '–', a ? about(a.day[0] * x.value) : '–', range(a?.f20), range(a?.f30), a ? p0(grow) : '–']; });
  const real = l.filter(({ x }) => !x.p.compare && !x.p.partOf && x.p.id !== 'all'), by = {}; let sum = 0;
  for (const { x } of real) for (const r of x.rows) if (r.value) { const b = by[r.s] ||= { v: 0, n: 0 }; b.v += r.value; b.n++; sum += r.value; }
  const most = Object.entries(by).filter(([, b]) => b.n > 1).sort((y, z) => z[1].v - y[1].v).slice(0, 10), biggest = real.reduce((y, z) => z.x.value > y.x.value ? z : y).x, rest = sum - biggest.shares;
  return [`<section class="blk"><h2>All the accounts side by side</h2><div class="scroll"><table class="side">${table(['Account', 'Value', 'Beta', 'Yearly swings', 'Largest source of risk', 'Loss, 1 day in 20', '20% fall in a year', '30% fall in a year', 'Growth stocks'], rows)}</table></div><p class="small">The chances of a fall are the lowest and highest of two simulation methods. With a margin loan, percentages are of the owner's own money.</p></section>`,
    `<section class="blk"><h3>The same stocks across the accounts</h3><table>${table(['', 'Total', 'Accounts', 'Of all the stock money', 'Without the largest account'], most.map(([s, b]) => [`<b>${esc(s)}</b>`, usd(b.v, 0), String(b.n), p0(b.v / sum), num((b.v - (biggest.rows.find(r => r.s === s)?.value || 0)) / rest * 100, 1) + '%']))}</table></section>`];
}
