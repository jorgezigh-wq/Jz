// The part of the iPhone version that shows the page and reads Yahoo for it. Runs inside phone_script.js, or from a newer copy fetched by it.
// env: HOME, page, data, started() once the page runs, newer() to fetch a newer copy of this part.
const { HOME, page, data } = env;
const order = v => v.split('.').reduce((a, n) => a * 1e4 + Number(n), 0);
const wait = ms => new Promise(ok => Timer.schedule(ms, false, ok));
const files = FileManager.local(), saved = files.joinPath(files.documentsDirectory(), 'portfolio-monitor.html');

// A newer page fetched earlier is used from the next opening on.
const versionOf = html => (html.match(/<!--version ([\d.]+)-->\s*$/) || [])[1];
// One that did not start is never tried again.
const mark = n => files.joinPath(files.documentsDirectory(), 'portfolio-monitor-' + n + '.txt'), note = n => files.fileExists(mark(n)) ? files.readString(mark(n)) : '';
let html = page;
if (files.fileExists(saved)) {
  const newer = files.readString(saved), v = versionOf(newer);
  if (note('trying') && note('trying') === v) files.writeString(mark('bad'), v);
  if (v && order(v) > order(versionOf(page)) && v !== note('bad')) { html = newer; files.writeString(mark('trying'), v); } else files.remove(saved);
}
const using = versionOf(html);
async function look() {
  const list = new Request(HOME + 'code.json'); list.timeoutInterval = 15;
  const { phone } = await list.loadJSON();
  if (!phone) return;
  if (order(phone) > order(using) && phone !== note('bad')) {
    const text = await new Request(HOME + 'phone.html').loadString();
    if (versionOf(text) === phone && text.includes('<!--data-->')) files.writeString(saved, text);
  }
  await env.newer();
}

const cookies = {};
async function answer(view, [id, url]) {
  let status = 0, text = '';
  try {
    if (!/^https:\/\/(query1|query2|fc)\.(finance\.)?yahoo\.com\//.test(url) && !url.startsWith(HOME + 'positions.txt')) throw new Error('address not allowed');
    const r = new Request(url);
    r.timeoutInterval = 20;
    if (!url.startsWith(HOME)) r.headers = { 'User-Agent': 'Mozilla/5.0', Cookie: Object.entries(cookies).map(([k, v]) => k + '=' + v).join('; ') };
    text = await r.loadString();
    status = r.response.statusCode;
    if (!url.startsWith(HOME)) for (const c of r.response.cookies || []) cookies[c.name] = c.value;
  } catch (e) { status = 0; text = 'no connection'; }
  await view.evaluateJavaScript(`PHONE.give(${id}, ${status}, ${JSON.stringify(text || '')})`);
}

const view = new WebView();
const load = h => view.loadHTML(h.replace('<!--data-->', () => data), 'https://portfolio-monitor.example/');
await load(html);
let open = true;
view.present(true).then(() => { open = false; });
look().catch(() => {});
let misses = 0, waited = 0, started = false;
while (open) {
  try {
    const now = JSON.parse(await view.evaluateJavaScript('PHONE.take()'));
    misses = 0;
    for (const q of now.ask) answer(view, q).catch(() => {});
    if (now.ready && !started) { started = true; env.started(); if (files.fileExists(mark('trying'))) files.remove(mark('trying')); }
    if (now.restart) { waited = 0; await load(html); }
  } catch (e) { misses++; }
  // The iPhone may empty a page to free memory: draw it again. A newer page that does not start gives way to the one in this file.
  if (!started && (++waited === 150 || misses > 30) && html !== page) { files.writeString(mark('bad'), using); html = page; misses = waited = 0; await load(html).catch(() => {}); }
  if (misses > 30) { misses = 0; await load(html).catch(() => {}); }
  await wait(100);
}
//version 2026.12.27.957
