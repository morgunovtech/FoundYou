/* morgunov.tech design system — v1 — lang-init.js
   The language of the first address. The address names the language of a
   page — «/» is Russian, «/en/» English, «/uz/» Uzbek — and every address but
   «/» is left alone. On «/» a reader who asked for no language gets the one
   they read in: the language they picked in the menu («lang-preference»,
   written by chrome.js), else the first language of the browser the site
   has. The languages and their addresses are the page's own
   <link rel="alternate" hreflang> lines, so load this script after them, in
   the <head>, without defer: the move happens before the first paint. Not
   moved: a reader whose language is the page's own, a browser whose
   languages the site does not have (it stays on «/», the x-default), a
   crawler and a driven browser — a search engine renders with an English
   browser and must find the Russian page at «/». Rules: ds/v1/USAGE.md,
   «Language». tests/lang-init.test.mjs runs this file. */
(function () {
  try {
    if (location.pathname !== '/') return;
    if (navigator.webdriver || /bot|crawl|spider|slurp|preview|lighthouse|headless|inspectiontool|googleother|externalhit|chatgpt|claude-|perplexity/i.test(navigator.userAgent)) return;
    var paths = {};
    var links = document.querySelectorAll('link[rel="alternate"][hreflang]');
    for (var i = 0; i < links.length; i++) {
      var code = String(links[i].getAttribute('hreflang')).toLowerCase();
      if (code !== 'x-default') paths[code] = new URL(links[i].getAttribute('href'), location.href).pathname;
    }
    var want = null;
    try { want = localStorage.getItem('lang-preference'); } catch (e) {}
    /* A choice made on a page in a language this address does not have counts as none. */
    if (want && !Object.prototype.hasOwnProperty.call(paths, want)) want = null;
    if (!want) {
      var list = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
      for (var j = 0; j < list.length && !want; j++) {
        var lang = String(list[j] || '').toLowerCase().split('-')[0];
        if (Object.prototype.hasOwnProperty.call(paths, lang)) want = lang;
      }
    }
    if (!want) return;
    if (want === String(document.documentElement.lang).toLowerCase() || paths[want] === '/') return;
    location.replace(paths[want] + location.search + location.hash);
  } catch (e) {}
})();
