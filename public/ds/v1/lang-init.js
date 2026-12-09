/* morgunov.tech design system — v1 — lang-init.js
   The language of the first address. The address names the language of a
   page — «/» is Russian, «/en/» English, «/uz/» Uzbek — and every address but
   «/» is left alone. On «/» a reader who asked for no language gets the one
   they read in: the first language of the browser the site has. A reader
   who came to «/» from a page of this site asked for it — the menu's link
   to the first language — and stays: that needs no storage, only the
   referrer the site's own pages send (a Referrer-Policy other than
   «no-referrer»). A site that remembers the menu's choice writes it under
   «lang-preference» with a script of its own (chrome.js does not); where the
   key is set it outranks both. The languages and their addresses are the page's own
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
      /* Came from a page of this site: «/» is what the reader picked. */
      var from = '';
      try { from = document.referrer ? new URL(document.referrer).origin : ''; } catch (e) {}
      if (from && from === location.origin) return;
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
