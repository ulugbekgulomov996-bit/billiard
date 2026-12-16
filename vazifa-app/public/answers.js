// Test javoblarini o'qish: "ABCDA BCDAB", "1A 2B 3C", "1-A, 2.B, 3) C",
// kirillcha harflar (А В С Д Е Ф) ham. "-" yoki "_" — bo'sh qoldirilgan savol.
// Server ham, sahifalar ham shu bitta funksiyadan foydalanadi.
(function (root) {
  const CYR = { 'А': 'A', 'В': 'B', 'С': 'C', 'Д': 'D', 'Е': 'E', 'Ф': 'F' };
  const MAX = 200;
  function parseAnswers(v) {
    const s = String(v || '').toUpperCase().replace(/[АВСДЕФ]/g, (c) => CYR[c]);
    // Raqamli ko'rinish: har bir javob o'z raqamiga qo'yiladi
    if (/\d\s*[-.):=]?\s*[A-F]/.test(s)) {
      const out = [];
      for (const m of s.matchAll(/(\d+)\s*[-.):=]?\s*([A-F])/g)) {
        const n = parseInt(m[1], 10);
        if (n >= 1 && n <= MAX) out[n - 1] = m[2];
      }
      return Array.from(out, (x) => x || '-').join('');
    }
    return s.replace(/[^A-F\-_]/g, '').replace(/_/g, '-').slice(0, MAX);
  }
  if (typeof module === 'object' && module.exports) module.exports = { parseAnswers };
  else root.parseAnswers = parseAnswers;
})(typeof self !== 'undefined' ? self : this);
