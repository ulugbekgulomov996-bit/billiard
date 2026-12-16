// Tun / kunduz rejimi: tanlov brauzerda saqlanadi, sahifa ochilishidan oldin qo'llanadi
(function () {
  var KEY = 'theme', root = document.documentElement;
  var get = function () { try { return localStorage.getItem(KEY); } catch (e) { return null; } };
  var apply = function (t) {
    root.setAttribute('data-theme', t);
    var m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', t === 'light' ? '#eef3ff' : '#070b1a');
    var b = document.getElementById('themeBtn');
    if (b) { b.textContent = t === 'light' ? '🌙' : '☀️'; b.setAttribute('aria-label', t === 'light' ? 'Tungi rejim' : 'Kunduzgi rejim'); b.title = b.getAttribute('aria-label'); }
  };
  apply(get() === 'light' ? 'light' : 'dark');
  document.addEventListener('DOMContentLoaded', function () {
    var b = document.createElement('button');
    b.id = 'themeBtn'; b.type = 'button'; b.className = 'themebtn';
    b.addEventListener('click', function () {
      var t = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      try { localStorage.setItem(KEY, t); } catch (e) {}
      apply(t);
    });
    document.body.appendChild(b); apply(root.getAttribute('data-theme'));
  });
})();
