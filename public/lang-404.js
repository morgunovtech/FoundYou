/* The 404 page is one file served under every unknown address, so its language cannot be in
   its markup: it is the one the address names — under /en/ English, under /uz/ Uzbek, anything
   else Russian (`languageOfAddress` in src/i18n/locale.ts; keep the two in step). Nothing is
   stored and the browser's list is not read: the family's rule, USAGE.md, «Language». */
(function () {
  var m = /^\/(en|uz)(\/|$)/.exec(location.pathname);
  document.documentElement.lang = m ? m[1] : 'ru';
})();
