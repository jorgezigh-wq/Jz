// The part of the iPhone version that shows the page and reads Yahoo for it. Runs inside phone_script.js, or from a newer copy fetched by it.
// env: HOME, page, data, started() once the page runs, newer() to fetch a newer copy of this part.
// The first files installed carry an older copy of this part that opens black, and go back to it when this one fails or is closed too soon.
// So it reports in at once, and deals with its own errors.
env.started();
const { HOME, page, data } = env;
try {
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
  // Closed by the phone while starting is no proof, so it takes two times.
  const before = note('trying'); if (before === v + ' again') files.writeString(mark('bad'), v);
  if (v && order(v) > order(versionOf(page)) && v !== note('bad')) { html = newer; files.writeString(mark('trying'), before === v ? v + ' again' : v); } else files.remove(saved);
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
// Scriptable can leave the screen black when a page is asked something before it is on the screen (seen on a real iPhone, Dec 27, 2026).
// So the page first shows itself from the saved prices, and only then is it asked what it needs.
let open = true, seen = null, trouble = '';
const since = Date.now(), closed = view.present(true).then(() => { open = false; });
look().catch(() => {});
await Promise.race([closed, wait(3000)]);
if (note('quiet')) await closed; // the last opening stayed black: saved prices only, nothing is asked
// The Home Screen icon runs this through Shortcuts, which waits for it to end and reports it as cancelled when the person leaves the app.
// So Shortcuts is told it has ended, while the page stays open. If that ever stopped the prices or closed the page, it is not done again:
// the note says 'trying' before, and 'fine' once the app has been seen running afterwards.
const told = note('told');
if (open && told !== 'off') {
  if (told === 'trying again') files.writeString(mark('told'), 'off');
  else { if (told !== 'fine') files.writeString(mark('told'), told === 'trying' ? 'trying again' : 'trying'); Script.complete(); }
}
const ended = Date.now();
// Tapping the icon again opens a second copy on top of the first. Only the newest one asks for prices.
const me = String(ended) + Math.random();
let beat = 0, checked = told === 'fine' || told === 'off';
const newest = () => { const [id, at] = note('newest').split(' '); return !id || id === me || Date.now() - Number(at) > 12000; };
if (open) files.writeString(mark('newest'), me + ' ' + Date.now());
let misses = 0, waited = 0, started = false;
while (open) {
  if (!checked && Date.now() - ended > 1500) { checked = true; if (note('told') !== 'off') files.writeString(mark('told'), 'fine'); }
  if (Date.now() - beat > 4000) {
    if (!newest()) { await wait(1000); continue; }
    beat = Date.now(); files.writeString(mark('newest'), me + ' ' + beat);
  }
  try {
    const now = JSON.parse(await view.evaluateJavaScript('PHONE.take()'));
    misses = 0;
    seen = now;
    for (const q of now.ask) answer(view, q).catch(() => {});
    if (now.ready && !started) { started = true; if (files.fileExists(mark('trying'))) files.remove(mark('trying')); }
    if (now.restart) { waited = 0; await load(html); }
  } catch (e) { misses++; trouble = String(e); }
  // The iPhone may empty a page to free memory: draw it again. A newer page that does not start gives way to the one in this file.
  if (!started && (++waited === 80 || misses > 15) && html !== page) { files.writeString(mark('bad'), using); html = page; misses = waited = 0; await load(html).catch(() => {}); }
  if (misses > 15) { misses = 0; await load(html).catch(() => {}); }
  await wait(200);
}
if (note('newest').startsWith(me)) files.remove(mark('newest'));
if (!checked && note('told').startsWith('trying')) files.writeString(mark('told'), 'off'); // the page closed at that very moment
if (!started && Date.now() - since < 20000 && files.fileExists(mark('trying'))) files.remove(mark('trying')); // closed early, which says nothing about the page
if (note('quiet')) files.remove(mark('quiet'));
else if (Date.now() - since > 8000 && (!seen || seen.frames === 0 || !started)) {
  files.writeString(mark('quiet'), 'yes');
  const a = new Alert(); a.title = 'Was the screen black?';
  a.message = 'If so, please send Claude a screenshot of this. The next opening will show your saved balances in a simpler way.\n\nDrawn ' + (seen ? seen.frames : 'no answer') + ', visible ' + (seen ? seen.visible : '?') + ', width ' + (seen ? seen.width : '?') + ', ready ' + started + (trouble ? '\n' + trouble : '') + '\nVersion ' + using;
  a.addAction('OK'); await a.presentAlert();
}
} catch (e) {
  const a = new Alert(); a.title = 'Portfolio app could not open';
  a.message = 'Your data is safe. Please open it again. If you see this twice, send Claude a screenshot.\n\n' + e;
  a.addAction('OK'); await a.presentAlert();
}
//version 2026.12.27.1043
