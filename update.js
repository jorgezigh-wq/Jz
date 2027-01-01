// The Update button of the Chrome version. It puts new files into the app's own folder and restarts the app.
// New code comes from a public address. Positions, balances and names never do: they arrive in a zip the person downloads.
const HOME = 'https://raw.githubusercontent.com/jorgezigh-wq/Jz/main/';
const DATA = new Set(['portfolios.json', 'history.json', 'years.json', 'settings.json', 'reference.json', 'snapshot.json', 'figures.json', 'analysis.json']);
const $ = id => document.getElementById(id);
// The manifest still says Portfolio Monitor: copies older than this one refuse a file with any other name. It can change once none is left.
const OURS = new Set(['Portfolio app', 'Portfolio Monitor']);
const PART = 'portfolio-monitor/', FILE = /^[\w-]+\.(js|json|html|css|png)$/;
const current = () => chrome.runtime.getManifest();
const order = v => v.split('.').reduce((a, n) => a * 1e4 + +n, 0);
const named = v => { const [y, m, d, t] = v.split('.').map(Number); return y < 2000 ? 'an early version' : new Date(y, m - 1, d, t / 100 | 0, t % 100).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };

const dataNow = () => fetch('settings.json').then(r => r.json()).then(s => s.version || '0').catch(() => '0');
const hash = async b => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('');

// The newer code waiting online, already read and checked, or null.
async function online() {
  const get = async n => { const r = await fetch(HOME + n, { cache: 'no-store' }); if (!r.ok) throw new Error(`answered ${r.status}`); return r; };
  const m = await (await get('code.json')).json();
  if (!(order(m.version) > order(current().version)) || await recall('bad') === m.version) return null; // not the one that failed here
  const files = new Map();
  await Promise.all(Object.entries(m.files).map(async ([name, sum]) => {
    if (!FILE.test(name) || DATA.has(name)) throw new Error('unexpected file');
    const b = new Uint8Array(await (await get(name)).arrayBuffer());
    if (await hash(b) !== sum) throw new Error('files still changing'); // a copy half old, half new: wait for the next check
    files.set(name, b);
  }));
  if (JSON.parse(new TextDecoder().decode(files.get('manifest.json'))).version !== m.version || !files.has('app.js')) throw new Error('incomplete');
  return { files, version: m.version };
}

// The chosen folder is remembered, so it is asked for only once.
const memory = (mode, fn) => new Promise((ok, no) => {
  const r = indexedDB.open('update', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onerror = () => no(r.error);
  r.onsuccess = () => { try { const q = fn(r.result.transaction('kv', mode).objectStore('kv')); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); } catch (e) { no(e); } };
});
const recall = k => memory('readonly', s => s.get(k)).catch(() => null);
const keep = (k, v) => memory('readwrite', s => s.put(v, k)).catch(() => {});

async function unzip(file) {
  const b = new Uint8Array(await file.arrayBuffer()), v = new DataView(b.buffer), files = new Map();
  let e = b.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('That is not a zip file.');
  for (let n = v.getUint16(e + 10, true), at = v.getUint32(e + 16, true); n--;) {
    const method = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true), len = v.getUint16(at + 28, true), head = v.getUint32(at + 42, true);
    const name = new TextDecoder().decode(b.subarray(at + 46, at + 46 + len));
    at += 46 + len + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    if (!name.startsWith(PART) || !FILE.test(name.slice(PART.length))) continue;
    const from = head + 30 + v.getUint16(head + 26, true) + v.getUint16(head + 28, true), body = new Blob([b.subarray(from, from + size)]);
    files.set(name.slice(PART.length), new Uint8Array(await new Response(method ? body.stream().pipeThrough(new DecompressionStream('deflate-raw')) : body).arrayBuffer()));
  }
  let m; try { m = JSON.parse(new TextDecoder().decode(files.get('manifest.json'))); } catch {}
  if (!OURS.has(m?.name) || !files.has('app.js') || !files.has('index.html')) throw new Error('That is not a Portfolio app file. Choose portfolio-monitor-chrome.zip.');
  let data = '0'; try { data = JSON.parse(new TextDecoder().decode(files.get('settings.json'))).version || '0'; } catch {}
  return { files, version: m.version, data };
}

const write = async (dir, name, data) => { const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); await w.write(data); await w.close(); };
// Is this the folder Chrome runs the app from? A small file written there must be readable from the app itself.
async function isOurs(dir) {
  const mark = String(Math.random());
  try {
    if (!OURS.has(JSON.parse(await (await (await dir.getFileHandle('manifest.json')).getFile()).text()).name)) return false;
    await write(dir, 'update-check.txt', mark);
    return await (await fetch('update-check.txt', { cache: 'no-store' })).text() === mark;
  } catch { return false; } finally { await dir.removeEntry('update-check.txt').catch(() => {}); }
}

// The app's own files as they are now. A file that is new in the update is not there yet.
async function running(names) {
  const m = new Map();
  for (const n of names) { const r = await fetch(n, { cache: 'no-store' }).catch(() => null); if (r?.ok) m.set(n, new Uint8Array(await r.arrayBuffer())); }
  return m;
}
async function replace(dir, files) {
  // The manifest goes last, so a stop halfway leaves the old version number and the update is offered again.
  for (const [n, d] of [...files].sort((a, b) => (a[0] === 'manifest.json') - (b[0] === 'manifest.json'))) await write(dir, n, d);
  const now = await running(files.keys());
  for (const [n, d] of files) { const x = now.get(n); if (!x || x.length !== d.length || x.some((v, i) => v !== d[i])) throw new Error(`${n} was not written`); }
}
// Used by boot.js when a new version does not start.
export const previous = async () => (await recall('before'))?.version || null;
export async function goBack() {
  const b = await recall('before'), dir = await recall('folder');
  if (!b || !dir || await dir.requestPermission({ mode: 'readwrite' }) !== 'granted') throw new Error('Chrome needs your OK to change the folder. Press the button again and allow it.');
  await replace(dir, b.files); await keep('before', null); await keep('bad', current().version); await keep('reopen', true); chrome.runtime.reload();
}

export function setup() {
  let fresh = null, waiting = null;
  const box = $('updateBox'), button = $('update'), say = (t, bad) => { $('updateSay').textContent = t; $('updateSay').className = bad ? 'down' : ''; };
  const offer = z => { fresh = z; $('updateGo').disabled = !z; };
  const look = async () => {
    try { waiting = await online(); } catch (e) { console.info('Update check:', e.message); return false; }
    button.textContent = waiting ? 'Update available' : 'Update'; button.classList.toggle('new', !!waiting);
    return true;
  };
  button.hidden = false;
  look(); setInterval(look, 3600e3);
  // Also when the person comes back to an app left open.
  let asked = Date.now(); document.addEventListener('visibilitychange', () => { if (!document.hidden && !waiting && Date.now() - asked > 300e3) { asked = Date.now(); look(); } });
  button.addEventListener('click', async () => {
    const known = !!await recall('folder');
    offer(waiting); $('updateFile').value = ''; $('updateZip').open = false; $('updateOnce').hidden = known;
    $('updateNow').textContent = `You have the version of ${named(current().version)}.`;
    say(waiting ? `New version of ${named(waiting.version)}, ready to install.` : 'Looking for a new version');
    box.showModal();
    if (waiting) { if (known) install(); return; } // one click is enough once the folder is known
    const ok = await look();
    if (!$('updateFile').value) { offer(waiting); say(waiting ? `New version of ${named(waiting.version)}, ready to install.` : ok ? 'You have the newest version.' : 'The update address is not answering. Try again later.', !ok); }
  });
  $('updateClose').addEventListener('click', () => box.close());
  $('updateFile').addEventListener('change', async e => {
    offer(null);
    const f = e.target.files[0]; if (!f) return;
    try {
      const z = await unzip(f), code = order(z.version) - order(current().version), data = order(z.data) - order(await dataNow());
      if (code <= 0 && data <= 0) return say(code || data ? 'That file is older than what you have. Choose the newest download.' : 'You already have this version.', !!(code || data));
      // Code and positions are updated apart, so an older half never replaces a newer one.
      for (const n of [...z.files.keys()]) if ((DATA.has(n) ? data : code) <= 0) z.files.delete(n);
      offer(z); say(`${data > 0 ? 'New positions' : 'New version'} of ${named(data > 0 ? z.data : z.version)}, ready to install.`);
    } catch (err) { say(err.message, true); }
  });
  $('updateGo').addEventListener('click', install);
  async function install() {
    const z = fresh; if (!z) return;
    $('updateGo').disabled = true;
    try {
      let dir = await recall('folder');
      if (dir && await dir.requestPermission({ mode: 'readwrite' }).catch(() => 'denied') !== 'granted') throw new Error('Chrome needs your OK to change the folder. Press Update now and allow it.');
      if (!dir) dir = await showDirectoryPicker({ id: 'app', mode: 'readwrite' });
      say('Updating');
      if (!await isOurs(dir)) { await keep('folder', null); $('updateOnce').hidden = false; throw new Error('That is not the folder this app runs from. Press Update now again and choose the portfolio-monitor folder you loaded in Chrome.'); }
      await keep('folder', dir);
      // The files in use are kept first. If one new file cannot be written or read back, they all go back.
      const before = await running([...z.files.keys()]);
      try { await replace(dir, z.files); } catch (e) { await replace(dir, before).catch(() => {}); throw new Error('The update did not go in, so your version was kept. Try again later.'); }
      await keep('before', { version: current().version, files: before });
      await keep('reopen', true);
      chrome.runtime.reload();
    } catch (err) {
      $('updateGo').disabled = false;
      say(err.name === 'AbortError' ? 'Nothing was changed. Press Update now to choose the folder.' : err.message, err.name !== 'AbortError');
    }
  }
}
export { recall, keep };
