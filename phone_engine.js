// The part of the iPhone version that shows the page and reads Yahoo for it. Runs inside phone_script.js, or from a newer copy fetched by it.
// env: HOME, page, data, started() once the page runs, newer() to fetch a newer copy of this part.
// The first files installed carry an older copy of this part that opens black, and go back to it when this one fails or is closed too soon.
// So it reports in at once, and deals with its own errors.
env.started();
const { HOME, page, data } = env;
try {
const order = v => v.split('.').reduce((a, n) => a * 1e4 + Number(n), 0);
const wait = ms => new Promise(ok => Timer.schedule(ms, false, ok));
const files = FileManager.local(), saved = files.joinPath(files.documentsDirectory(), 'portfolio-monitor.html'), proven = files.joinPath(files.documentsDirectory(), 'portfolio-monitor-good.html');

// A newer page fetched earlier is used from the next opening on.
const versionOf = html => (html.match(/<!--version ([\d.]+)-->\s*$/) || [])[1];
// One that did not start is never tried again.
const mark = n => files.joinPath(files.documentsDirectory(), 'portfolio-monitor-' + n + '.txt'), note = n => files.fileExists(mark(n)) ? files.readString(mark(n)) : '';
// The Home Screen icon asks for a script called "My Portfolios". When the person gives the script another name, the icon finds nothing,
// so a copy with that name is put back at the next opening. Both use the same saved data, and any name works for the other one.
const ICON = 'My Portfolios';
// Returns why it could not, to be written on the page.
const mend = () => {
  if (typeof Script === 'undefined' || !Script.name || Script.name() === ICON) return '';
  let why = 'this script was not found';
  for (const kind of ['iCloud', 'local']) try {
    const f = FileManager[kind](), at = n => f.joinPath(f.documentsDirectory(), n + '.js'), me = at(Script.name());
    if (!f.fileExists(me)) continue;
    // Only a file that can update itself is worth copying.
    if (f.fileExists(at(ICON))) return '';
    const own = f.readString(me); if (!own.includes("get('engine-trying')")) return '';
    try { f.copy(me, at(ICON)); } catch (e) {}
    if (!f.fileExists(at(ICON))) f.writeString(at(ICON), own);
    return f.fileExists(at(ICON)) ? '' : 'the copy did not stay';
  } catch (e) { why = String(e); }
  return why;
};
const iconTrouble = mend();
// The Home Screen icon runs this through Shortcuts, which waits for it to end and says "cancelled" when it is left or opened again.
// So this run only asks the phone to open the script by its own address, and ends at once: the page belongs to the second run, which Shortcuts does not follow.
// If the second run does not arrive, this one shows the page itself, and it is never tried again.
const hop = async () => {
  if (typeof Safari === 'undefined' || typeof URLScheme === 'undefined') return '';
  const sent = Number(note('hopped')), byAddress = typeof args !== 'undefined' && args.queryParameters && args.queryParameters.from === 'icon';
  if (byAddress || sent && Date.now() - sent < 10000) { if (sent) files.remove(mark('hopped')); return 'arrived'; }
  if (note('hop') === 'off') return '';
  files.writeString(mark('hopped'), String(Date.now()));
  try {
    const url = URLScheme.forRunningScript(); Safari.open(url + (url.includes('?') ? '&' : '?') + 'from=icon');
    for (let i = 0; i < 60; i++) { await wait(100); if (!note('hopped')) return 'left'; }
  } catch (e) {}
  files.writeString(mark('hop'), 'off'); if (note('hopped')) files.remove(mark('hopped'));
  return '';
};
if (await hop() === 'left') return;
// The newest page that has already worked on this phone. The one inside this file can be months old, so it is only the last resort.
let base = page;
if (files.fileExists(proven)) { const g = files.readString(proven), v = versionOf(g); if (v && order(v) > order(versionOf(page)) && v !== note('bad')) base = g; else files.remove(proven); }
let html = base;
if (files.fileExists(saved)) {
  const newer = files.readString(saved), v = versionOf(newer);
  // Stopped by the phone while starting is no proof (Shortcuts did that on a real iPhone, and brought an old page back), so it takes four times in a row.
  const [was, times] = note('trying').split(' '), count = was === v ? (Number(times) || 1) + 1 : 1; if (count > 4) files.writeString(mark('bad'), v);
  if (v && order(v) > order(versionOf(base)) && v !== note('bad')) { html = newer; files.writeString(mark('trying'), v + ' ' + count); } else files.remove(saved);
}
let using = versionOf(html), fetched = '';
async function look() {
  const list = new Request(HOME + 'code.json'); list.timeoutInterval = 15;
  const { phone } = await list.loadJSON();
  if (!phone) return;
  if (order(phone) > order(using) && phone !== note('bad')) {
    const text = await new Request(HOME + 'phone.html').loadString();
    if (versionOf(text) === phone && text.includes('<!--data-->')) { files.writeString(saved, text); fetched = text; }
  }
  await env.newer();
}

const cookies = {};
async function answer(view, [id, url]) {
  let status = 0, text = '';
  try {
    if (!/^https:\/\/(query1|query2|fc)\.(finance\.)?yahoo\.com\//.test(url) && !url.startsWith(HOME + 'positions.txt') && !url.startsWith(HOME + 'code.json')) throw new Error('address not allowed');
    const r = new Request(url);
    r.timeoutInterval = 20;
    if (!url.startsWith(HOME)) r.headers = { 'User-Agent': 'Mozilla/5.0', Cookie: Object.entries(cookies).map(([k, v]) => k + '=' + v).join('; ') };
    text = await r.loadString();
    status = r.response.statusCode;
    if (!url.startsWith(HOME)) for (const c of r.response.cookies || []) cookies[c.name] = c.value;
  } catch (e) { status = 0; text = 'no connection'; }
  await view.evaluateJavaScript(`PHONE.give(${id}, ${status}, ${JSON.stringify(text || '')})`);
}

// A fact sheet that the page could not hand to the share screen itself. Written as a file with its own name, so it arrives as an attachment.
async function give(f) {
  const at = files.joinPath(files.temporaryDirectory(), f.name.replace(/[\/\\]/g, ' '));
  files.write(at, Data.fromBase64String(f.data));
  try { await ShareSheet.present(['file://' + encodeURI(at)]); } catch (e) { await DocumentPicker.export(at); }
}

const view = new WebView();
// The page is loaded as if from Yahoo, so that it can go on reading prices by itself once this script has ended.
// What the person chose (names, alerts marked as done) was kept under another address before, so it is carried over once, in this same opening.
let moved = note('moved');
const load = h => { const own = moved && moved !== 'off';
  const keep = own ? `<script>try{if(!localStorage.getItem('moved')){for(const [k,v] of Object.entries(${moved.replace(/</g, '\\u003c')}))if(k!=='asking')localStorage.setItem(k,v);localStorage.setItem('moved','1')}}catch(e){}</script>` : '';
  return view.loadHTML(h.replace('<!--data-->', () => keep + data), own ? 'https://query1.finance.yahoo.com/portfolio-app' : 'https://portfolio-monitor.example/'); };
await load(html);
// Scriptable can leave the screen black when a page is asked something before it is on the screen (seen on a real iPhone, Dec 27, 2026).
// So the page first shows itself from the saved prices, and only then is it asked what it needs.
let open = true, seen = null, trouble = '';
const since = Date.now(), closed = view.present(true).then(() => { open = false; });
look().catch(() => {}); let looked = Date.now();
await Promise.race([closed, wait(3000)]);
if (note('quiet')) await closed; // the last opening stayed black: saved prices only, nothing is asked
// Tapping the icon again opens a second copy on top of the first. Only the newest one asks for prices.
const me = String(Date.now()) + Math.random();
let beat = 0;
const newest = () => { const [id, at] = note('newest').split(' '); return !id || id === me || Date.now() - Number(at) > 12000; };
if (open) files.writeString(mark('newest'), me + ' ' + Date.now());
let misses = 0, waited = 0, started = false, told = false, watched = false, left = false, blamed = '';
while (open) {
  if (Date.now() - beat > 4000) {
    if (!newest()) { await wait(1000); continue; }
    beat = Date.now(); files.writeString(mark('newest'), me + ' ' + beat);
  }
  try {
    const now = JSON.parse(await view.evaluateJavaScript('PHONE.take()'));
    misses = 0;
    seen = now;
    for (const q of now.ask) answer(view, q).catch(() => {});
    if (now.file) give(now.file).catch(() => {});
    if (now.ready && !started) { started = true; if (html !== page && html !== base) { files.writeString(proven, html); base = html; } if (files.fileExists(mark('trying'))) files.remove(mark('trying')); }
    if (now.restart) { waited = 0; await load(html); }
    if (started && !moved && !fetched && Date.now() - since < 20000) {
      const kept = String(await view.evaluateJavaScript('PHONE.store ? PHONE.store() : ""'));
      if (kept) { moved = kept; files.writeString(mark('moved'), kept); started = false; waited = 0; await load(html); continue; }
      moved = 'off';
    }
    // The person left the app. Shortcuts refuses to run the icon while this script is running, so it ends here. The page stays, and looks after itself.
    if (started && now.visible === 'visible') watched = true;
    if (watched && now.visible === 'hidden' && moved && moved !== 'off') { left = true; break; }
    if (started && iconTrouble && !told) { told = true; await view.evaluateJavaScript(`(() => { const p = document.createElement('p'); p.className = 'note'; p.id = 'iconNote'; p.textContent = ${JSON.stringify('The bull icon could not be repaired: ' + iconTrouble)}; document.getElementById('asof').after(p); return 0; })()`); }
    // The app can stay open for days, so newer code is also looked for while it is open. It is used at the next opening.
    if (Date.now() - looked > 30 * 60e3) { looked = Date.now(); look().catch(() => {}); }
    // A newer page that arrives just after opening is shown at once, not at the next opening.
    else if (fetched && started) { if (Date.now() - since < 20000) { html = fetched; using = versionOf(html); started = false; waited = 0; files.writeString(mark('trying'), using + ' 1'); await load(html); } fetched = ''; }
  } catch (e) { misses++; trouble = String(e); }
  // The iPhone may empty a page to free memory: draw it again. A newer page that does not start gives way to the one in this file.
  if (!started && moved && moved !== 'off' && (waited === 60 || misses > 12)) { blamed = moved; moved = 'off'; files.writeString(mark('moved'), 'off'); misses = waited = 0; await load(html).catch(() => {}); }
  if (!started && (++waited === 80 || misses > 15) && html !== page) { if (blamed) { moved = blamed; blamed = ''; files.writeString(mark('moved'), moved); } files.writeString(mark('bad'), using); html = html !== base ? base : page; using = versionOf(html); misses = waited = 0; await load(html).catch(() => {}); }
  if (misses > 15) { misses = 0; await load(html).catch(() => {}); }
  await wait(200);
}
if (note('newest').startsWith(me)) files.remove(mark('newest'));
if (!started && Date.now() - since < 20000 && files.fileExists(mark('trying'))) files.remove(mark('trying')); // closed early, which says nothing about the page
if (note('quiet')) files.remove(mark('quiet'));
else if (!left && Date.now() - since > 8000 && (!seen || seen.frames === 0 || !started)) {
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
//version 2026.12.31.1815
