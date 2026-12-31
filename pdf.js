// Turns a fact sheet into a real PDF file inside the app, so that nothing goes through a website or a link.
// The sheet is laid out in a hidden frame as wide as a letter page, with the print rules, and every word, line and bar is copied from there.
const WIDTHS = [
  '278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584 0 556 0 222 556 333 1000 556 556 333 1000 667 333 1000 0 611 0 0 222 222 333 333 350 556 1000 333 1000 500 333 944 0 500 500 278 333 556 556 556 556 260 556 333 737 370 556 584 333 737 333 400 584 333 333 333 556 537 278 333 333 365 556 834 834 834 611 667 667 667 667 667 667 1000 722 667 667 667 667 278 278 278 278 722 722 778 778 778 778 778 584 778 722 722 722 722 667 667 611 556 556 556 556 556 556 889 500 556 556 556 556 278 278 278 278 556 556 556 556 556 556 556 584 611 556 556 556 556 500 556 500',
  '278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584 0 556 0 278 556 500 1000 556 556 333 1000 667 333 1000 0 611 0 0 278 278 500 500 350 556 1000 333 1000 556 333 944 0 500 556 278 333 556 556 556 556 280 556 333 737 370 556 584 333 737 333 400 584 333 333 333 611 556 278 333 333 365 556 834 834 834 611 722 722 722 722 722 722 1000 722 667 667 667 667 278 278 278 278 722 722 778 778 778 778 778 584 778 722 722 722 722 667 667 611 556 556 556 556 556 556 889 556 556 556 556 556 278 278 278 278 611 611 611 611 611 611 611 584 611 611 611 611 611 556 611 556'].map(s => s.split(' ').map(Number));
const SPECIAL = { '\u2212': 150, '\u2013': 150, '\u2014': 151, '\u2018': 145, '\u2019': 146, '\u201c': 147, '\u201d': 148, '\u2022': 149, '\u2026': 133, '\u20ac': 128, '\u2122': 153 };
const bytes = t => [...t].map(c => SPECIAL[c] ?? (c.charCodeAt(0) >= 32 && c.charCodeAt(0) < 256 ? c.charCodeAt(0) : 63));
const wide = (b, bold) => b.reduce((s, c) => s + WIDTHS[bold][c - 32], 0) / 1000;
const PAGE = [612, 792], SIDE = 32.4, TOP = 28.8, PT = .75; // points: letter paper, the same margins as the print rules
const FLOW = 24; // room kept free on a private page, for browsers that print the web page file with larger margins
const W = (PAGE[0] - 2 * SIDE) / PT, H = (PAGE[1] - 2 * TOP) / PT;

// The app's own style rules, as they are when printing.
// A client sheet leaves out the rules of the private analysis.
function rules(own) {
  const PRIV = /#ana|#priv|data-view="?(analysis|private)|\.(ana|private|secret|consider|mc|flag|two2|blk|say|more2)\b/, css = l => [...l].map(r => own || !r.selectorText ? r.cssText : r.selectorText.split(',').every(t => PRIV.test(t)) ? '' : PRIV.test(r.selectorText) ? `${r.selectorText.split(',').filter(t => !PRIV.test(t)).join(',')}{${r.style.cssText}}` : r.cssText).filter(Boolean).join('\n') + '\n';
  let out = '';
  for (const s of document.styleSheets) {
    let list; try { list = [...s.cssRules]; } catch { continue; } // fonts from another address
    for (const r of list) {
      const m = r.media?.mediaText;
      if (m == null) { if (r.type !== 6) out += css([r]); } else if (m === 'print') out += css(r.cssRules); else if (!m.includes('screen')) out += `@media ${m}{${css(r.cssRules)}}\n`;
    }
  }
  return out;
}
export const FONT = 'Helvetica,Arial,"Liberation Sans",sans-serif';

// draw(box) draws the chart again at the size it has on the page.
function lay(paper, draw, work) {
  const f = document.createElement('iframe'); f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
  f.style.cssText = `position:absolute;left:-9999px;top:0;width:${W}px;height:${H}px;border:0`;
  document.body.append(f);
  try {
    const d = f.contentDocument; d.open(); d.write('<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body></body></html>'); d.close();
    const st = d.createElement('style'); st.textContent = rules(paper.dataset.mark) + `*{animation:none!important;transition:none!important}body,button{font-family:${FONT}!important}#sheet{display:block!important}.tip{display:none}`; d.head.append(st);
    const box = d.createElement('section'); box.id = 'sheet'; box.append(d.importNode(paper, true)); d.body.append(box);
    const chart = d.getElementById('sheetChart'); if (draw && chart && !chart.hidden) draw(chart);
    if (paper.dataset.mark) flow(d, box.firstChild);
    return work(d);
  } finally { f.remove(); }
}

// A private sheet has no fixed pages: each page is filled block by block, and starts with the private mark.
function flow(d, paper) {
  let start = paper.getBoundingClientRect().top; const list = [...paper.querySelectorAll('.blk')], bottom = b => b.getBoundingClientRect().bottom, title = paper.querySelector('h2').textContent;
  list.forEach((b, i) => {
    const keep = b.classList.contains('keep') && list[i + 1], end = bottom(keep || b);
    if (end - start <= H - FLOW || b.previousElementSibling?.classList.contains('turn')) return;
    const t = d.createElement('div'); t.className = 'turn'; t.innerHTML = `<b>${paper.dataset.mark}</b><span></span>`; t.lastChild.textContent = title; b.before(t); start = t.getBoundingClientRect().top;
  });
}

const n = v => (Math.round(v * 100) / 100).toString();
function color(c) {
  const m = c.match(/[\d.]+/g)?.map(Number); if (!m || c === 'transparent') return null;
  const a = m[3] ?? 1, k = c.startsWith('color(') ? 1 : 255; if (!a) return null;
  return { rgb: m.slice(0, 3).map(v => n(v / k)).join(' '), a };
}

export function sheetPdf(paper, draw, title) {
  return lay(paper, draw, d => {
    const view = d.defaultView, up = d.body.getBoundingClientRect().top, end = d.querySelector('.paper').getBoundingClientRect().bottom - up;
    // Where each page starts: at the top, and at every element that asks for a new page.
    const cuts = [0, ...[...d.querySelectorAll('.turn,.plain')].map(e => e.getBoundingClientRect().top - up)], pages = cuts.map((y, i) => ({ y, h: (cuts[i + 1] ?? end) - y, out: [] }));
    for (const p of pages) p.k = Math.min(1, H / p.h); // a page that is a little too long is made smaller, never cut
    const at = y => pages.findLast(p => y - up >= p.y - .5) || pages[0];
    const X = (p, x) => SIDE + (x + (W - W * p.k) / 2 / p.k) * p.k * PT, Y = (p, y) => PAGE[1] - TOP - (y - up - p.y) * p.k * PT;
    const alphas = new Map(), gs = a => { const k = n(a); if (!alphas.has(k)) alphas.set(k, `G${alphas.size}`); return `/${alphas.get(k)} gs`; };
    const see = e => { let a = 1; for (; e && e !== d.body; e = e.parentElement) a *= +view.getComputedStyle(e).opacity; return a; };
    const fillBox = (x, y, w, h, c, a) => { const p = at(y); if (w > 0 && h > 0) p.out.push(`q ${gs(c.a * a)} ${c.rgb} rg ${n(X(p, x))} ${n(Y(p, y + h))} ${n(w * p.k * PT)} ${n(h * p.k * PT)} re f Q`); };
    const text = (t, x, base, w, size, bold, c, a) => {
      const b = bytes(t), p = at(base), own = wide(b, bold) * size, z = own ? Math.max(70, Math.min(130, w / own * 100)) : 100;
      p.out.push(`q ${gs(c.a * a)} ${c.rgb} rg BT /F${bold} ${n(size * p.k * PT)} Tf ${n(z)} Tz ${n(X(p, x))} ${n(Y(p, base))} Td <${b.map(v => v.toString(16).padStart(2, '0')).join('')}> Tj ET Q`);
    };
    // How far below the top of a word its baseline is, in this device's font.
    const probe = d.createElement('div'); probe.style.cssText = `position:absolute;font:100px ${FONT};line-height:1`; probe.innerHTML = '<span>X</span><i style="display:inline-block;width:0;height:0"></i>'; d.body.append(probe);
    const r0 = d.createRange(); r0.selectNodeContents(probe.firstChild); const top = r0.getBoundingClientRect(), drop = (probe.lastChild.getBoundingClientRect().bottom - top.top) / top.height; probe.remove();

    const svg = g => {
      const box = g.getBoundingClientRect(), v = g.viewBox.baseVal, k = v?.width ? Math.min(box.width / v.width, box.height / v.height) : 1, ox = box.left + (box.width - (v?.width || 0) * k) / 2 * (v?.width ? 1 : 0), oy = box.top, p = at(box.top);
      const sx = x => n(X(p, ox + x * k)), sy = y => n(Y(p, oy + y * k)), num = (e, a) => +e.getAttribute(a) || 0;
      for (const e of g.querySelectorAll('line,path,circle,text')) {
        const s = view.getComputedStyle(e); if (s.visibility === 'hidden' || s.display === 'none') continue;
        const line = s.stroke !== 'none' && color(s.stroke), inside = s.fill !== 'none' && color(s.fill), pen = line && `${gs(line.a)} ${line.rgb} RG ${n(parseFloat(s.strokeWidth) * k * p.k * PT)} w 1 j`;
        if (e.tagName === 'line' && line) p.out.push(`q ${pen} ${sx(num(e, 'x1'))} ${sy(num(e, 'y1'))} m ${sx(num(e, 'x2'))} ${sy(num(e, 'y2'))} l S Q`);
        if (e.tagName === 'path' && line) p.out.push(`q ${pen} ${[...e.getAttribute('d').matchAll(/([ML])([-\d.]+) ([-\d.]+)/g)].map(m => `${sx(+m[2])} ${sy(+m[3])} ${m[1] === 'M' ? 'm' : 'l'}`).join(' ')} S Q`);
        if (e.tagName === 'circle' && inside) { const r = num(e, 'r'), x = num(e, 'cx'), y = num(e, 'cy'), q = r * .5523; p.out.push(`q ${gs(inside.a)} ${inside.rgb} rg ${sx(x + r)} ${sy(y)} m ${[[x + r, y + q, x + q, y + r, x, y + r], [x - q, y + r, x - r, y + q, x - r, y], [x - r, y - q, x - q, y - r, x, y - r], [x + q, y - r, x + r, y - q, x + r, y]].map(c => c.map((v, i) => i % 2 ? sy(v) : sx(v)).join(' ') + ' c').join(' ')} f Q`); }
        if (e.tagName === 'text' && inside && e.textContent) { const b = e.getBoundingClientRect(); text(e.textContent, b.left, oy + num(e, 'y') * k, b.width, parseFloat(s.fontSize) * k, +(+s.fontWeight >= 600), inside, 1); }
      }
    };
    const walk = e => {
      if (e.nodeType === 3) {
        if (!e.data.trim()) return;
        const s = view.getComputedStyle(e.parentElement), c = color(s.color), a = see(e.parentElement), range = d.createRange(), runs = [];
        if (!c || s.visibility === 'hidden') return;
        for (const m of e.data.matchAll(/\S+/g)) { // a word at a time, joined again when they are on the same line
          range.setStart(e, m.index); range.setEnd(e, m.index + m[0].length);
          for (const r of [...range.getClientRects()].slice(0, 1)) { const l = runs.at(-1); if (!r.width) continue; if (l && Math.abs(l.top - r.top) < 2 && r.left >= l.right - 1) { l.t += ' ' + m[0]; l.right = r.right; } else runs.push({ t: m[0], left: r.left, right: r.right, top: r.top, h: r.height }); }
        }
        for (const l of runs) text(s.textTransform === 'uppercase' ? l.t.toUpperCase() : l.t, l.left, l.top + l.h * drop, l.right - l.left, parseFloat(s.fontSize), +(+s.fontWeight >= 600), c, a);
        return;
      }
      if (e.nodeType !== 1 || e.hidden) return;
      const s = view.getComputedStyle(e); if (s.display === 'none') return;
      if (e.tagName.toLowerCase() === 'svg') return svg(e);
      const b = e.getBoundingClientRect(), bg = color(s.backgroundColor), a = see(e);
      if (bg && !e.classList.contains('paper')) fillBox(b.left, b.top, b.width, b.height, bg, a);
      for (const [side, x, y, w, h] of [['Top', b.left, b.top, b.width, 0], ['Bottom', b.left, b.bottom, b.width, -1], ['Left', b.left, b.top, 0, b.height], ['Right', b.right, b.top, -1, b.height]]) {
        const z = parseFloat(s[`border${side}Width`]), c = color(s[`border${side}Color`]);
        if (z && c && s[`border${side}Style`] !== 'none') w && h > 0 || !w ? fillBox(x + (w < 0 ? -z : 0), y, z, h, c, a) : fillBox(x, y + (h < 0 ? -z : 0), w, z, c, a);
      }
      for (const c of e.childNodes) walk(c);
    };
    walk(d.querySelector('.paper'));
    return write(pages.map(p => p.out.join('\n')), alphas, title);
  });
}

function write(pages, alphas, title) {
  const parts = ['%PDF-1.4\n'], at = []; let size = parts[0].length;
  const add = s => { parts.push(s); size += s.length; }, obj = (i, s) => { at[i] = size; add(`${i} 0 obj\n${s}\nendobj\n`); };
  const now = new Date(), two = v => String(v).padStart(2, '0'), hex = t => `<${bytes(t).map(v => v.toString(16).padStart(2, '0')).join('')}>`;
  obj(1, '<</Type/Catalog/Pages 2 0 R/Lang(en-US)>>');
  obj(2, `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${6 + 2 * i} 0 R`).join(' ')}]>>`);
  obj(3, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>');
  obj(4, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold/Encoding/WinAnsiEncoding>>');
  obj(5, `<</Title${hex(title)}/CreationDate(D:${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}${two(now.getHours())}${two(now.getMinutes())}00)>>`);
  pages.forEach((p, i) => {
    obj(6 + 2 * i, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${PAGE.join(' ')}]/Contents ${7 + 2 * i} 0 R/Resources<</Font<</F0 3 0 R/F1 4 0 R>>/ExtGState<<${[...alphas].map(([a, k]) => `/${k}<</ca ${a}/CA ${a}>>`).join('')}>>>>>>`);
    obj(7 + 2 * i, `<</Length ${p.length}>>\nstream\n${p}\nendstream`);
  });
  const from = size, count = 6 + 2 * pages.length;
  add(`xref\n0 ${count}\n${'0'.repeat(10)} 65535 f \n${Array.from({ length: count - 1 }, (_, i) => String(at[i + 1]).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${count}/Root 1 0 R/Info 5 0 R>>\nstartxref\n${from}\n%%EOF\n`);
  const all = parts.join(''), out = new Uint8Array(all.length); // every character is one byte
  for (let i = 0; i < all.length; i++) out[i] = all.charCodeAt(i);
  return out;
}

// The same sheet as one web page file that needs nothing else.
export function sheetHtml(paper, draw, title) {
  return lay(paper, draw, d => {
    const safe = title.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
    return new TextEncoder().encode(`<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safe}</title><style>${[...d.querySelectorAll('style')].map(s => s.textContent).join('\n').replace(/<\//g, '<\\/')}\nbody{background:#fff;padding:16px}.paper{max-width:860px;margin:auto}${paper.dataset.mark ? `.paper>.private{position:sticky;top:0}.turn{margin:26px 0 8px}@page{size:letter;margin:.55in .45in .4in;@top-left{content:"${paper.dataset.mark}";font:600 9pt Helvetica,Arial,sans-serif;color:#b3204f}}@media print{body{padding:0!important}.turn{margin-top:0}}` : '.turn{display:none}'}#sheetChart svg{width:100%;height:auto!important}</style></head><body>${d.getElementById('sheet').outerHTML}</body></html>`);
  });
}
