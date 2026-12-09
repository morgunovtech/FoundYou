/* The 404 page is one file served under every unknown address, so its language cannot be in
   its markup: it is the one the address names — under /en/ English, under /uz/ Uzbek, anything
   else Russian (`languageOfAddress` in src/i18n/locale.ts; keep the two in step). Nothing is
   stored or read here and nobody is moved: the family's lang-init.js acts on «/» only (USAGE.md,
   «Language»); the menu of this page stores a pick through chrome.js. */
(function () {
  var m = /^\/(en|uz)(\/|$)/.exec(location.pathname);
  document.documentElement.lang = m ? m[1] : 'ru';
})();
