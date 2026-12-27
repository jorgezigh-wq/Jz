// The safety net. If the app has not drawn itself, show the last balances and a way back instead of an empty screen.
// It stands alone on purpose: it must work when any other file is damaged.
(function () {
  function read(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function add(to, tag, text) { var x = document.createElement(tag); if (text) x.textContent = text; to.appendChild(x); return x; }
  function rescue() {
    if (window.appReady || document.getElementById('rescue')) return;
    var last = read('last'), box = document.createElement('section'); box.id = 'rescue';
    add(box, 'h2', last ? 'Your last balances' : 'The app could not start');
    add(box, 'p', last ? 'The app could not start fully. These are from ' + new Date(last.t).toLocaleString('en-US', { timeZone: 'America/New_York' }) + ' ET.' : 'Nothing is lost. Press Try again.');
    if (last) { var t = add(box, 'table'); (last.rows || []).forEach(function (r) { var tr = add(t, 'tr'); add(tr, 'td', r[0]).className = 'name'; add(tr, 'td', r[1]); }); }
    add(box, 'button', 'Try again').onclick = function () { try { localStorage.removeItem('data'); } catch (e) {} if (window.PHONE && PHONE.restart) PHONE.restart(); else location.reload(); };
    if (window.chrome && chrome.runtime && chrome.runtime.id) import('./update.js').then(function (m) { return m.previous(); }).then(function (v) {
      if (v) add(box, 'button', 'Go back to the previous version').onclick = function () { import('./update.js').then(function (m) { return m.goBack(); }).catch(function (e) { add(box, 'p', e.message); }); };
    }).catch(function () {});
    document.body.insertBefore(box, document.querySelector('main'));
    var watch = setInterval(function () { if (window.appReady) { clearInterval(watch); box.remove(); } }, 1000); // it was only slow
  }
  addEventListener('error', function (e) { if (e.target !== font) setTimeout(rescue, 1500); }, true);
  // The typeface is loaded on the side, and only applied once it has arrived, so a slow connection never holds the page back.
  var font = document.createElement('link'); font.rel = 'stylesheet'; font.media = 'print'; font.onload = function () { font.media = 'all'; }; font.href = 'https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@300;400;600&display=swap'; document.head.appendChild(font);
  addEventListener('unhandledrejection', function (e) { e.preventDefault(); });
  setTimeout(rescue, 12000);
})();
