// Privacy and terms pages: shows the article in the visitor's language (?lang=xx, else the browser's), English otherwise.
// Kept in its own file so the pages work under a CSP that only allows scripts from the site itself (script-src 'self').
(function () {
  var langs = ['en', 'es', 'fr'];
  var wanted = [new URLSearchParams(location.search).get('lang') || ''].concat(navigator.languages || [navigator.language || '']);
  var lang = 'en';
  for (var i = 0; i < wanted.length; i++) {
    var l = String(wanted[i]).slice(0, 2).toLowerCase();
    if (langs.indexOf(l) >= 0) { lang = l; break; }
  }
  document.documentElement.lang = lang;
  var arts = document.querySelectorAll('article');
  for (var j = 0; j < arts.length; j++) arts[j].hidden = arts[j].lang !== lang;
  var t = document.querySelector('article[lang="' + lang + '"] h1');
  if (t) document.title = 'Finanzas · ' + t.textContent;
  var OTHER = { '/privacy': { en: 'Privacy', es: 'Privacidad', fr: 'Confidentialité' }, '/terms': { en: 'Terms', es: 'Condiciones', fr: 'Conditions' } };
  var other = document.querySelector('.other');
  if (other && OTHER[other.getAttribute('href')]) other.textContent = OTHER[other.getAttribute('href')][lang];
})();
