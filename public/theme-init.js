/* morgunov.tech design system — v1 — theme-init.js
   The theme before the first paint: data-theme on <html> is the attribute the
   tokens switch on (light, dark, high-contrast), data-theme-preference keeps
   the choice itself, «auto» included, and a chosen theme also colours the
   browser's own bar (theme-color). «theme-preference» is the key chrome.js
   reads and writes. A plain script for the <head>, before the stylesheets:
   inline it, or — when the page's CSP allows scripts of its own origin only —
   serve this file from that origin with <script src>. The language of a page
   is its address and needs no script. Rules: ds/v1/USAGE.md, «Theme
   mechanism». The pages of s.morgunov.tech carry this code inline;
   tests/theme-init.test.mjs keeps every copy equal to this file. */
(function () {
  var d = document.documentElement;
  var p = 'auto';
  try { p = localStorage.getItem('theme-preference') || 'auto'; } catch (e) {}
  var t = p === 'auto' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : p;
  d.setAttribute('data-theme', t);
  d.setAttribute('data-theme-preference', p);
  if (p !== 'auto') {
    var c = t === 'dark' ? '#14130f' : t === 'high-contrast' ? '#000000' : '#edeae5';
    var m = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < m.length; i++) m[i].setAttribute('content', c);
  }
})();
