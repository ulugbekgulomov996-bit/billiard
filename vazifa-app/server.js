// Vazifa qabul qilish ilovasi: o'quvchi kod + ism/familiya + rasm yuboradi,
// admin hammasini ko'radi va Excel faylga yuklab oladi.
const express = require('express');
const multer = require('multer');
const ExcelJS = require('exceljs');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createStore, contentType } = require('./storage');
const { parseAnswers } = require('./public/answers.js');
const { createBot } = require('./bot');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const TMP_DIR = path.join(os.tmpdir(), 'vazifa-uploads');
const SECRET = crypto.createHash('sha256').update('vazifa:' + ADMIN_PASSWORD).digest();

fs.mkdirSync(TMP_DIR, { recursive: true });
const store = createStore(process.env, DATA_DIR);

// ---------- JSON baza (xotirada, har o'zgarishda saqlanadi) ----------
let db = { codes: [], submissions: [], lessons: [], settings: {}, tests: [], results: [], students: [] };
let chain = Promise.resolve();
function save() {
  const json = JSON.stringify(db);
  const p = chain.then(() => store.writeDb(json));
  chain = p.catch(() => {});
  return p;
}
// Handler xatolarini bitta joyda ushlash
const h = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  console.error(e);
  if (!res.headersSent) res.status(500).json({ error: 'Serverda xato. Birozdan keyin qayta urinib ko\'ring' });
});
// Faqat https havolalar (Telegram, YouTube va h.k.)
const safeUrl = (u) => { try { const x = new URL(String(u || '').trim()); return x.protocol === 'https:' ? x.href : ''; } catch { return ''; } };
// Muddat: ISO vaqt yoki bo'sh. Muddati o'tgan yoki yopilgan narsa qabul qilinmaydi.
const parseDeadline = (v) => { if (!v) return ''; const d = new Date(v); return isNaN(d) ? null : d.toISOString(); };
const isOpen = (x) => Boolean(x && x.active && (!x.deadline || Date.parse(x.deadline) > Date.now()));
const closedMsg = (x, what) => (x && x.active && x.deadline && Date.parse(x.deadline) <= Date.now()
  ? `${what} muddati tugagan. Endi qabul qilinmaydi`
  : `Kod noto'g'ri yoki ${what.toLowerCase()} yopilgan`);
const personKey = (ln, fn) => (ln + ' ' + fn).toLowerCase().replace(/[ʻʼ'`‘’]/g, '').replace(/\s+/g, ' ').trim();
const norm = (s) => String(s || '').trim().toUpperCase();
const clean = (s, max = 80) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);

// ---------- Admin sessiya (imzolangan cookie) ----------
function sign(v) { return crypto.createHmac('sha256', SECRET).update(v).digest('hex'); }
function makeToken() { const exp = String(Date.now() + 7 * 864e5); return exp + '.' + sign(exp); }
function isAdmin(req) {
  const m = /(?:^|;\s*)admin=([^;]+)/.exec(req.headers.cookie || '');
  if (!m) return false;
  const [exp, sig] = decodeURIComponent(m[1]).split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = sign(exp);
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
}
// ---------- O'quvchi sessiyasi (shaxsiy kod bilan kirish) ----------
const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 0/O, 1/I adashmasligi uchun
function newStudentCode() {
  for (;;) {
    const c = Array.from(crypto.randomBytes(5), (b) => ALPH[b % ALPH.length]).join('');
    if (!db.students.some((s) => s.code === c)) return c;
  }
}
const cleanStudentCode = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
const rosterOn = () => db.students.length > 0;
function getStudent(req) {
  const m = /(?:^|;\s*)stu=([^;]+)/.exec(req.headers.cookie || '');
  if (!m) return null;
  const [id, sig] = decodeURIComponent(m[1]).split('.');
  const good = id && crypto.createHmac('sha256', SECRET).update('stu:' + id).digest('hex');
  if (!sig || sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  return db.students.find((s) => s.id === id) || null;
}
// Kim yubormoqda: ro'yxat bo'lsa — kirgan o'quvchi, aks holda yozilgan ism
function whoIs(req) {
  if (rosterOn()) {
    const st = getStudent(req);
    return st ? { studentId: st.id, firstName: st.firstName, lastName: st.lastName } : { error: 'Avval shaxsiy kodingiz bilan kiring' };
  }
  const firstName = clean(req.body.firstName);
  const lastName = clean(req.body.lastName);
  return firstName && lastName ? { firstName, lastName } : { error: 'Ism va familiyani kiriting' };
}
const failedLogins = new Map(); // ip -> [vaqtlar]

function requireAdmin(req, res, next) {
  if (isAdmin(req)) return next();
  res.status(401).json({ error: 'Admin sifatida kiring' });
}

// ---------- Yuklash ----------
// Har qanday oddiy rasm fayli: telefon (HEIC) va kamera formatlari ham.
const MAX_MB = Number(process.env.MAX_MB) || 100;
const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif', '.bmp', '.tif', '.tiff', '.avif'];
function imageExt(file) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (IMAGE_EXT.includes(ext)) return ext === '.jpeg' ? '.jpg' : ext;
  const fromMime = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/heic': '.heic', 'image/heif': '.heif', 'image/bmp': '.bmp', 'image/tiff': '.tif', 'image/avif': '.avif' };
  return fromMime[file.mimetype] || null;
}
const upload = multer({
  storage: multer.diskStorage({
    destination: TMP_DIR,
    filename: (req, file, cb) => cb(null, crypto.randomUUID() + imageExt(file)),
  }),
  limits: { fileSize: MAX_MB * 1024 * 1024, files: 5 },
  fileFilter: (req, file, cb) => {
    if (imageExt(file)) return cb(null, true);
    const e = new Error(`"${file.originalname}" rasm emas. Faqat rasm fayllarini (JPG, PNG, HEIC…) yuklang`);
    e.code = 'NOT_IMAGE';
    cb(e);
  },
});

const app = express();
app.use(express.json());
// Har qanday so'rov (sayt yoki bot) kelganda muddati tugagan natijalarni kanalga yuborishni tekshirish
let lastAuto = 0;
app.use((req, res, next) => {
  if (Date.now() - lastAuto > 30000) { lastAuto = Date.now(); setImmediate(() => autoPost().catch(() => {})); }
  next();
});
// HTML va service worker har safar yangidan tekshiriladi: yangilanish darhol ko'rinadi
const noCache = (res) => res.setHeader('Cache-Control', 'no-cache, must-revalidate');
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, file) => { if (/\.(html|js|css|json)$/.test(file)) noCache(res); },
}));

// O'quvchi: kodni tekshirish (vazifa nomini ko'rsatish uchun)
app.get('/api/config', (req, res) => res.json({ maxMb: MAX_MB }));

app.get('/api/code/:code', (req, res) => {
  const c = db.codes.find((x) => x.code === norm(req.params.code));
  if (!isOpen(c)) return res.status(404).json({ error: c ? closedMsg(c, 'Vazifa') : 'Bunday kod topilmadi' });
  res.json({ code: c.code, title: c.title, deadline: c.deadline || '', total: c.key ? c.key.length : 0 });
});

// Vazifa uchun ixtiyoriy javob kaliti ("ABCDA ..." yoki "1A 2B ..."); bo'sh qator kalitni olib tashlaydi
function codeKey(v) {
  const key = parseAnswers(v);
  if (!key) return { key: '' };
  if (key.length > 200) return { error: 'Kalitda ko\'pi bilan 200 ta savol bo\'ladi' };
  const gaps = key.split('').map((k, i) => (k === '-' ? i + 1 : 0)).filter(Boolean);
  if (gaps.length) return { error: `Kalitda ${gaps.slice(0, 10).join(', ')}-savolning javobi yo'q` };
  return { key };
}
// O'quvchi javoblarini kalit bo'yicha tekshirish (kalit bo'lmasa, javoblar shunchaki saqlanadi)
function checkHw(c, raw) {
  let answers = parseAnswers(raw);
  if (!answers.replace(/-/g, '')) return null;
  if (!c.key) return { answers };
  answers = c.key.split('').map((_, i) => answers[i] || '-').join('');
  return { answers, correct: answers.split('').filter((a, i) => a === c.key[i]).length, total: c.key.length };
}
const hwResult = (c, s) => (s.answers ? {
  answers: s.answers,
  ...(c && c.key && s.total ? { correct: s.correct, total: s.total, percent: Math.round((s.correct / s.total) * 100), ...review(c, s.answers) } : {}),
} : {});

// Vazifani saqlash (sayt ham, Telegram bot ham shundan foydalanadi). files: [{ filename, path }]
async function saveSubmission({ c, who, files, hw, via }) {
  const done = [];
  try {
    for (const f of files) { await store.putFile(f.filename, f.path); done.push(f.filename); }
  } catch (e) {
    console.error(e);
    store.removeFiles(done).catch(() => {});
    return { status: 500, error: /size|large|exceed/i.test(e.message)
      ? 'Rasm saqlash joyi uchun juda katta. Kichikroq rasm yuboring'
      : 'Rasmni saqlab bo\'lmadi. Qayta urinib ko\'ring' };
  }
  const { firstName, lastName, studentId } = who;
  const sub = {
    id: crypto.randomUUID(),
    code: c.code,
    firstName,
    lastName,
    ...(studentId ? { studentId } : {}),
    images: files.map((f) => f.filename),
    ...(hw || {}),
    ...(via ? { via } : {}),
    createdAt: new Date().toISOString(),
    grade: '',
    comment: '',
  };
  db.submissions.push(sub);
  try { await save(); } catch (e) {
    db.submissions = db.submissions.filter((x) => x !== sub);
    store.removeFiles(sub.images).catch(() => {});
    throw e;
  }
  return { sub, ...hwResult(c, sub) };
}

// O'quvchi: vazifa yuborish
app.post('/api/submit', (req, res) => {
  upload.array('images', 5)(req, res, (err) => {
    const files = req.files || [];
    const cleanup = () => files.forEach((f) => fs.unlink(f.path, () => {}));
    const fail = (status, msg) => { cleanup(); res.status(status).json({ error: msg }); };
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return fail(413, `Har bir rasm ${MAX_MB} MB dan katta bo'lmasin`);
      if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return fail(400, '5 tadan ko\'p rasm yuborib bo\'lmaydi');
      if (err.code === 'NOT_IMAGE') return fail(400, err.message);
      return fail(400, 'Yuklashda xato: ' + err.message);
    }
    const code = norm(req.body.code);
    const who = whoIs(req);
    const c = db.codes.find((x) => x.code === code);
    if (!isOpen(c)) return fail(400, closedMsg(c, 'Vazifa'));
    if (who.error) return fail(rosterOn() ? 401 : 400, who.error);
    const hw = checkHw(c, req.body.answers);
    if (!files.length && !hw) return fail(400, 'Kamida bitta rasm joylang yoki javoblarni yozing');
    h(async () => {
      const r = await saveSubmission({ c, who, files, hw });
      if (r.error) return fail(r.status, r.error);
      cleanup();
      const sub = r.sub;
      res.json({ ok: true, id: sub.id, ...hwResult(c, sub) });
    })(req, res);
  });
});

// O'quvchi sahifasi uchun: jonli dars havolasi va dars yozuvlari
app.get('/api/public', (req, res) => {
  const st = db.settings;
  const open = new Set(db.codes.filter(isOpen).map((c) => c.code));
  res.json({
    live: st.liveUrl ? { url: st.liveUrl, note: st.liveNote || '', on: Boolean(st.liveOn) } : null,
    lessons: db.lessons
      .slice()
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt.localeCompare(a.createdAt))
      .map((l) => ({ id: l.id, title: l.title, date: l.date, url: l.url, code: l.code, codeOpen: open.has(l.code) })),
  });
});

// ---------- Testlar (o'quvchi) ----------
// Kalit: "ABCDA..." yoki "1A 2B ..." — har bir harf bitta savolning to'g'ri javobi
const parseKey = (v) => parseAnswers(v);
// Xato javoblar: savol raqami va o'quvchi javobi. To'g'ri javob faqat test yopilgandan keyin ko'rsatiladi,
// aks holda kalit boshqa o'quvchilarga tarqalib ketishi mumkin. Eski natijalar ham shu yerda hisoblanadi.
const review = (t, answers) => {
  const showKey = !isOpen(t);
  const wrong = [];
  t.key.split('').forEach((k, i) => { const a = answers[i] || '-'; if (a !== k) wrong.push({ n: i + 1, your: a, ...(showKey ? { right: k } : {}) }); });
  return { wrong, keyShown: showKey };
};
const testInfo = (t) => ({ code: t.code, title: t.title, total: t.key.length, options: t.options, deadline: t.deadline || '' });
app.get('/api/test/:code', (req, res) => {
  const t = db.tests.find((x) => x.code === norm(req.params.code));
  if (!isOpen(t)) return res.status(404).json({ error: t ? closedMsg(t, 'Test') : 'Bunday test kodi topilmadi' });
  res.json(testInfo(t));
});
app.post('/api/test/submit', h(async (req, res) => {
  const t = db.tests.find((x) => x.code === norm(req.body.code));
  if (!isOpen(t)) return res.status(400).json({ error: t ? closedMsg(t, 'Test') : 'Bunday test kodi topilmadi' });
  const me = whoIs(req);
  if (me.error) return res.status(rosterOn() ? 401 : 400).json({ error: me.error });
  const r = await saveTestResult(t, me, req.body.answers);
  if (r.error) return res.status(r.status).json({ error: r.error });
  res.json(r.result);
}));
const takenTest = (t, { firstName, lastName, studentId }) => db.results.some((r) => r.code === t.code
  && (studentId ? r.studentId === studentId : personKey(r.lastName, r.firstName) === personKey(lastName, firstName)));
// Test natijasini saqlash (sayt va bot uchun umumiy)
async function saveTestResult(t, who, rawAnswers, via) {
  const { firstName, lastName, studentId } = who;
  if (takenTest(t, who)) {
    return { status: 409, error: 'Siz bu testni allaqachon topshirgansiz. Qayta topshirish uchun o\'qituvchiga murojaat qiling' };
  }
  const letters = 'ABCDEF'.slice(0, t.options);
  // Javoblar ro'yxat (["A","B",""]) yoki matn ("ABCDA", "1A 2B") ko'rinishida kelishi mumkin
  const raw = Array.isArray(rawAnswers) ? rawAnswers : parseAnswers(rawAnswers).split('');
  const answers = t.key.split('').map((_, i) => {
    const v = String(raw[i] || '').trim().toUpperCase();
    return v.length === 1 && letters.includes(v) ? v : '-';
  }).join('');
  const correct = answers.split('').filter((a, i) => a === t.key[i]).length;
  const r = { id: crypto.randomUUID(), code: t.code, firstName, lastName, ...(studentId ? { studentId } : {}), answers, correct, total: t.key.length, ...(via ? { via } : {}), createdAt: new Date().toISOString() };
  db.results.push(r);
  try { await save(); } catch (e) { db.results = db.results.filter((x) => x !== r); throw e; }
  return { result: { correct, total: r.total, percent: Math.round((correct / r.total) * 100), ...review(t, answers) } };
}

// O'quvchi: kirish / chiqish
app.get('/api/student/me', (req, res) => {
  const st = getStudent(req);
  res.json({ required: rosterOn(), student: st ? { firstName: st.firstName, lastName: st.lastName, code: st.code } : null });
});
app.post('/api/student/login', (req, res) => {
  const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;
  const now = Date.now();
  const recent = (failedLogins.get(ip) || []).filter((t) => now - t < 10 * 60000);
  if (recent.length >= 15) return res.status(429).json({ error: 'Juda ko\'p urinish. 10 daqiqadan keyin qayta urinib ko\'ring' });
  const code = String(req.body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const st = db.students.find((s) => s.code === code);
  if (!st) {
    recent.push(now); failedLogins.set(ip, recent);
    return res.status(404).json({ error: 'Bunday kod topilmadi. Kodni o\'qituvchingizdan so\'rang' });
  }
  const sig = crypto.createHmac('sha256', SECRET).update('stu:' + st.id).digest('hex');
  res.setHeader('Set-Cookie', `stu=${encodeURIComponent(st.id + '.' + sig)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${180 * 86400}`);
  res.json({ firstName: st.firstName, lastName: st.lastName, code: st.code });
});
// O'quvchining vazifalari, testlari va baholari (sayt kabineti va bot uchun)
function cabinetFor(st) {
  const mine = (x) => x.studentId === st.id || (!x.studentId && personKey(x.lastName, x.firstName) === personKey(st.lastName, st.firstName));
  const subs = db.submissions.filter(mine);
  const res2 = db.results.filter(mine);
  const assignments = db.codes
    .filter((c) => c.active || subs.some((x) => x.code === c.code))
    .map((c) => ({
      code: c.code, title: c.title, deadline: c.deadline || '', open: isOpen(c),
      submissions: subs.filter((x) => x.code === c.code).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((x) => ({ createdAt: x.createdAt, images: x.images.length, grade: x.grade, comment: x.comment, ...hwResult(c, x) })),
    }))
    .sort((a, b) => (b.open - a.open) || (a.deadline || '9').localeCompare(b.deadline || '9'));
  const tests = db.tests
    .filter((t) => t.active || res2.some((r) => r.code === t.code))
    .map((t) => {
      const r = res2.find((x) => x.code === t.code);
      return {
        code: t.code, title: t.title, total: t.key.length, deadline: t.deadline || '', open: isOpen(t),
        result: r ? { correct: r.correct, total: r.total, percent: Math.round((r.correct / r.total) * 100), createdAt: r.createdAt, ...review(t, r.answers) } : null,
      };
    })
    .sort((a, b) => (b.open - a.open) || (a.deadline || '9').localeCompare(b.deadline || '9'));
  return { student: { firstName: st.firstName, lastName: st.lastName, code: st.code }, assignments, tests };
}
// Shaxsiy kabinet
app.get('/api/student/cabinet', (req, res) => {
  const st = getStudent(req);
  if (!st) return res.status(401).json({ error: 'Avval shaxsiy kodingiz bilan kiring' });
  res.json(cabinetFor(st));
});
app.post('/api/student/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'stu=; HttpOnly; Path=/; Max-Age=0');
  res.json({ ok: true });
});

// ---------- Admin ----------
app.post('/api/admin/login', (req, res) => {
  const p = String(req.body.password || '');
  const ok = p.length === ADMIN_PASSWORD.length && crypto.timingSafeEqual(Buffer.from(p), Buffer.from(ADMIN_PASSWORD));
  if (!ok) return res.status(401).json({ error: 'Parol noto\'g\'ri' });
  res.setHeader('Set-Cookie', `admin=${encodeURIComponent(makeToken())}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800`);
  res.json({ ok: true });
});
app.post('/api/admin/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'admin=; HttpOnly; Path=/; Max-Age=0');
  res.json({ ok: true });
});
app.get('/api/admin/me', (req, res) => res.json({ admin: isAdmin(req) }));

// Rasmlar faqat adminga ko'rinadi
app.get('/uploads/:file', requireAdmin, h(async (req, res) => {
  const f = path.basename(req.params.file);
  const buf = await store.getFile(f);
  if (!buf) return res.status(404).end();
  res.setHeader('Content-Type', contentType(f));
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.send(buf);
}));

app.get('/api/admin/codes', requireAdmin, (req, res) => {
  res.json(db.codes.map((c) => ({ ...c, count: db.submissions.filter((s) => s.code === c.code).length })));
});
app.post('/api/admin/codes', requireAdmin, h(async (req, res) => {
  let code = norm(req.body.code).replace(/[^A-Z0-9-]/g, '').slice(0, 20);
  if (!code) code = crypto.randomBytes(3).toString('hex').toUpperCase();
  if (db.codes.some((c) => c.code === code) || db.tests.some((t) => t.code === code)) return res.status(400).json({ error: 'Bu kod allaqachon bor' });
  const deadline = parseDeadline(req.body.deadline);
  if (deadline === null) return res.status(400).json({ error: 'Muddat noto\'g\'ri' });
  const k = codeKey(req.body.key);
  if (k.error) return res.status(400).json({ error: k.error });
  const c = { code, title: clean(req.body.title, 120) || 'Vazifa', active: true, deadline, ...(k.key ? { key: k.key } : {}), createdAt: new Date().toISOString() };
  db.codes.push(c);
  await save();
  res.json(c);
}));
app.patch('/api/admin/codes/:code', requireAdmin, h(async (req, res) => {
  const c = db.codes.find((x) => x.code === norm(req.params.code));
  if (!c) return res.status(404).json({ error: 'Topilmadi' });
  if (typeof req.body.active === 'boolean') c.active = req.body.active;
  if (req.body.title !== undefined) c.title = clean(req.body.title, 120) || c.title;
  if (req.body.deadline !== undefined) {
    const d = parseDeadline(req.body.deadline);
    if (d === null) return res.status(400).json({ error: 'Muddat noto\'g\'ri' });
    if (d !== c.deadline) delete c.postedAt;
    c.deadline = d;
  }
  if (req.body.key !== undefined) {
    const k = codeKey(req.body.key);
    if (k.error) return res.status(400).json({ error: k.error });
    // Kalit o'zgarsa, oldin yuborilgan javoblar qayta hisoblanadi (javoblarning o'zi saqlanib qoladi)
    if (k.key) c.key = k.key; else delete c.key;
    for (const s of db.submissions.filter((x) => x.code === c.code && x.answers)) {
      const r = checkHw(c, s.answers);
      delete s.correct; delete s.total;
      if (r) Object.assign(s, r);
    }
  }
  await save();
  res.json(c);
}));

// O'quvchilar ro'yxati
app.get('/api/admin/students', requireAdmin, (req, res) => {
  const linked = new Set(Object.values(db.tgLinks || {}));
  res.json(db.students.map((s) => (linked.has(s.id) ? { ...s, tg: true } : s)));
});
app.post('/api/admin/students', requireAdmin, h(async (req, res) => {
  // Har qatorda bitta o'quvchi: "Familiya Ism" (ism bir necha so'z bo'lishi mumkin)
  const lines = String(req.body.lines || '').split(/\r?\n/).map((l) => clean(l.replace(/^\s*\d+[.)]?\s*/, ''), 120)).filter(Boolean);
  if (!lines.length) return res.status(400).json({ error: 'Har qatorga bitta o\'quvchi yozing: Familiya Ism' });
  if (db.students.length + lines.length > 1000) return res.status(400).json({ error: 'Ko\'pi bilan 1000 o\'quvchi' });
  const added = [], skipped = [];
  for (const l of lines) {
    const parts = l.split(' ');
    // Oxirgi so'z raqamli bo'lsa — bu o'qituvchi bergan kod: "Gulomov Ulugbek 147"
    let code = '';
    if (parts.length >= 3 && /^[A-Za-z0-9-]{1,12}$/.test(parts[parts.length - 1]) && /\d/.test(parts[parts.length - 1])) code = cleanStudentCode(parts.pop());
    const [lastName, ...rest] = parts;
    const firstName = rest.join(' ');
    if (!firstName) { skipped.push(l + ' (ism yo\'q)'); continue; }
    if (code && db.students.some((s) => s.code === code)) { skipped.push(l + ' (kod band)'); continue; }
    if (db.students.some((s) => personKey(s.lastName, s.firstName) === personKey(lastName, firstName))) { skipped.push(l + ' (allaqachon bor)'); continue; }
    const st = { id: crypto.randomUUID(), code: code || newStudentCode(), lastName, firstName, createdAt: new Date().toISOString() };
    db.students.push(st); added.push(st);
  }
  if (added.length) await save();
  res.json({ added, skipped });
}));
app.delete('/api/admin/students/:id', requireAdmin, h(async (req, res) => {
  const before = db.students.length;
  db.students = db.students.filter((s) => s.id !== req.params.id);
  if (db.students.length === before) return res.status(404).json({ error: 'Topilmadi' });
  await save();
  res.json({ ok: true });
}));
// O'quvchini Telegram botdan uzish (masalan, telefonini almashtirganda)
app.post('/api/admin/students/:id/tgoff', requireAdmin, h(async (req, res) => {
  const links = db.tgLinks || {};
  Object.keys(links).forEach((c) => { if (links[c] === req.params.id) delete links[c]; });
  await save();
  res.json({ ok: true });
}));
app.post('/api/admin/students/:id/newcode', requireAdmin, h(async (req, res) => {
  const st = db.students.find((s) => s.id === req.params.id);
  if (!st) return res.status(404).json({ error: 'Topilmadi' });
  const want = cleanStudentCode(req.body && req.body.code);
  if (req.body && req.body.code !== undefined && String(req.body.code).trim() && !want) return res.status(400).json({ error: 'Kod faqat harf va raqamlardan iborat bo\'lsin' });
  if (want && db.students.some((s) => s.code === want && s.id !== st.id)) return res.status(400).json({ error: `«${want}» kodi boshqa o'quvchida bor` });
  st.code = want || newStudentCode(); // eski kirishlar ham bekor bo'ladi:
  const old = st.id; st.id = crypto.randomUUID();
  db.submissions.forEach((x) => { if (x.studentId === old) x.studentId = st.id; });
  db.results.forEach((x) => { if (x.studentId === old) x.studentId = st.id; });
  await save();
  res.json(st);
}));
app.get('/api/admin/students.xlsx', requireAdmin, h(async (req, res) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('O\'quvchilar');
  ws.columns = [{ header: '№', key: 'n', width: 5 }, { header: 'Familiya', key: 'ln', width: 20 }, { header: 'Ism', key: 'fn', width: 18 }, { header: 'Shaxsiy kod', key: 'c', width: 14 }];
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F5F4A' } };
  db.students.slice().sort((a, b) => a.lastName.localeCompare(b.lastName)).forEach((s, i) => {
    ws.addRow({ n: i + 1, ln: s.lastName, fn: s.firstName, c: s.code }).getCell('c').font = { bold: true, name: 'Consolas' };
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="oquvchilar-kodlari.xlsx"');
  await wb.xlsx.write(res);
  res.end();
}));

// Testlar
app.get('/api/admin/tests', requireAdmin, (req, res) => {
  res.json(db.tests.map((t) => ({ ...t, open: isOpen(t), count: db.results.filter((r) => r.code === t.code).length })));
});
app.post('/api/admin/tests', requireAdmin, h(async (req, res) => {
  let code = norm(req.body.code).replace(/[^A-Z0-9-]/g, '').slice(0, 20);
  if (!code) code = 'T' + crypto.randomBytes(2).toString('hex').toUpperCase();
  if (db.tests.some((t) => t.code === code) || db.codes.some((c) => c.code === code)) return res.status(400).json({ error: 'Bu kod allaqachon bor' });
  const options = [3, 4, 5, 6].includes(Number(req.body.options)) ? Number(req.body.options) : 4;
  const key = parseKey(req.body.key);
  if (!key.length) return res.status(400).json({ error: 'Javob kalitini kiriting, masalan: ABCDA BCDAB' });
  if (key.length > 200) return res.status(400).json({ error: 'Ko\'pi bilan 200 ta savol' });
  const gaps = key.split('').map((k, i) => (k === '-' ? i + 1 : 0)).filter(Boolean);
  if (gaps.length) return res.status(400).json({ error: `Kalitda ${gaps.slice(0, 10).join(', ')}-savol${gaps.length > 1 ? 'lar' : ''}ning javobi yo'q` });
  const bad = key.split('').find((k) => !'ABCDEF'.slice(0, options).includes(k));
  if (bad) return res.status(400).json({ error: `Kalitda «${bad}» bor, lekin variantlar ${'ABCDEF'.slice(0, options).split('').join(', ')}` });
  const deadline = parseDeadline(req.body.deadline);
  if (deadline === null) return res.status(400).json({ error: 'Muddat noto\'g\'ri' });
  const t = { code, title: clean(req.body.title, 120) || 'Test', key, options, deadline, active: true, createdAt: new Date().toISOString() };
  db.tests.push(t);
  await save();
  res.json(t);
}));
app.patch('/api/admin/tests/:code', requireAdmin, h(async (req, res) => {
  const t = db.tests.find((x) => x.code === norm(req.params.code));
  if (!t) return res.status(404).json({ error: 'Topilmadi' });
  if (typeof req.body.active === 'boolean') t.active = req.body.active;
  if (req.body.deadline !== undefined) {
    const d = parseDeadline(req.body.deadline);
    if (d === null) return res.status(400).json({ error: 'Muddat noto\'g\'ri' });
    if (d !== t.deadline) delete t.postedAt;
    t.deadline = d;
  }
  await save();
  res.json(t);
}));
app.get('/api/admin/results', requireAdmin, (req, res) => {
  res.json(db.results.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
});
app.delete('/api/admin/results/:id', requireAdmin, h(async (req, res) => {
  const before = db.results.length;
  db.results = db.results.filter((r) => r.id !== req.params.id);
  if (db.results.length === before) return res.status(404).json({ error: 'Topilmadi' });
  await save();
  res.json({ ok: true });
}));
app.get('/api/admin/tests/:code/export.xlsx', requireAdmin, h(async (req, res) => {
  const t = db.tests.find((x) => x.code === norm(req.params.code));
  if (!t) return res.status(404).end();
  const rows = db.results.filter((r) => r.code === t.code)
    .sort((a, b) => b.correct - a.correct || a.lastName.localeCompare(b.lastName));
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Natijalar');
  const n = t.key.length;
  ws.columns = [
    { header: '№', key: 'n', width: 5 },
    { header: 'Familiya', key: 'ln', width: 18 },
    { header: 'Ism', key: 'fn', width: 16 },
    { header: 'To\'g\'ri', key: 'c', width: 9 },
    { header: 'Jami', key: 't', width: 7 },
    { header: 'Foiz', key: 'p', width: 8 },
    { header: 'Vaqt', key: 'time', width: 19 },
    ...t.key.split('').map((k, i) => ({ header: `${i + 1} (${k})`, key: 'q' + i, width: 6 })),
  ];
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F5F4A' } };
  ws.views = [{ state: 'frozen', ySplit: 1, xSplit: 3 }];
  rows.forEach((r, i) => {
    const row = ws.addRow({
      n: i + 1, ln: r.lastName, fn: r.firstName, c: r.correct, t: r.total, p: r.correct / r.total,
      time: new Date(r.createdAt).toLocaleString('uz-UZ', { timeZone: process.env.TZ || 'Asia/Tashkent' }),
      ...Object.fromEntries(r.answers.split('').map((a, j) => ['q' + j, a])),
    });
    row.getCell('p').numFmt = '0%';
    for (let j = 0; j < n; j++) {
      const cell = row.getCell(8 + j);
      cell.alignment = { horizontal: 'center' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: r.answers[j] === t.key[j] ? 'FFD7EFDF' : 'FFF8D7D4' } };
    }
  });
  ws.addRow([]);
  ws.addRow({ ln: 'Kalit:', ...Object.fromEntries(t.key.split('').map((k, j) => ['q' + j, k])) }).font = { bold: true };
  const name = `test-${t.code}-${new Date().toISOString().slice(0, 10)}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  await wb.xlsx.write(res);
  res.end();
}));

// Jonli dars sozlamalari
app.get('/api/admin/settings', requireAdmin, (req, res) => res.json(db.settings));
app.patch('/api/admin/settings', requireAdmin, h(async (req, res) => {
  const st = db.settings;
  if (req.body.liveUrl !== undefined) {
    const u = String(req.body.liveUrl || '').trim();
    if (u && !safeUrl(u)) return res.status(400).json({ error: 'Havola https:// bilan boshlanishi kerak (masalan https://t.me/guruh)' });
    st.liveUrl = u ? safeUrl(u) : '';
  }
  if (req.body.liveNote !== undefined) st.liveNote = clean(req.body.liveNote, 120);
  if (typeof req.body.liveOn === 'boolean') st.liveOn = req.body.liveOn;
  if (req.body.channel !== undefined) {
    const ch = cleanChannel(req.body.channel);
    if (ch === null) return res.status(400).json({ error: 'Kanalni @kanal_nomi yoki https://t.me/kanal_nomi ko\'rinishida yozing' });
    st.channel = ch;
  }
  if (typeof req.body.autoPost === 'boolean') {
    if (req.body.autoPost && !st.autoPost) st.autoPostSince = new Date().toISOString();
    st.autoPost = req.body.autoPost;
  }
  await save();
  res.json(st);
}));

// Dars yozuvlari
app.get('/api/admin/lessons', requireAdmin, (req, res) => res.json(db.lessons));
app.post('/api/admin/lessons', requireAdmin, h(async (req, res) => {
  const url = safeUrl(req.body.url);
  const title = clean(req.body.title, 120);
  if (!title) return res.status(400).json({ error: 'Dars nomini yozing' });
  if (!url) return res.status(400).json({ error: 'Yozuv havolasi https:// bilan boshlanishi kerak' });
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.body.date || '') ? req.body.date : '';
  const l = { id: crypto.randomUUID(), title, url, date, code: norm(req.body.code).slice(0, 20), createdAt: new Date().toISOString() };
  db.lessons.push(l);
  await save();
  res.json(l);
}));
app.delete('/api/admin/lessons/:id', requireAdmin, h(async (req, res) => {
  const before = db.lessons.length;
  db.lessons = db.lessons.filter((l) => l.id !== req.params.id);
  if (db.lessons.length === before) return res.status(404).json({ error: 'Topilmadi' });
  await save();
  res.json({ ok: true });
}));

app.get('/api/admin/submissions', requireAdmin, (req, res) => {
  res.json(db.submissions.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
});
app.patch('/api/admin/submissions/:id', requireAdmin, h(async (req, res) => {
  const s = db.submissions.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: 'Topilmadi' });
  if (req.body.grade !== undefined) s.grade = clean(req.body.grade, 10);
  if (req.body.comment !== undefined) s.comment = clean(req.body.comment, 300);
  await save();
  res.json(s);
}));
app.delete('/api/admin/submissions/:id', requireAdmin, h(async (req, res) => {
  const i = db.submissions.findIndex((x) => x.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: 'Topilmadi' });
  const [s] = db.submissions.splice(i, 1);
  await save();
  store.removeFiles(s.images).catch((e) => console.error(e));
  res.json({ ok: true });
}));

// Excel eksport: ?code=ABC bo'lsa faqat shu vazifa
app.get('/api/admin/export.xlsx', requireAdmin, h(async (req, res) => {
  const filter = norm(req.query.code);
  const withImages = req.query.images !== '0';
  const subs = db.submissions
    .filter((s) => !filter || s.code === filter)
    .sort((a, b) => a.code.localeCompare(b.code) || a.lastName.localeCompare(b.lastName) || a.createdAt.localeCompare(b.createdAt));
  const titles = Object.fromEntries(db.codes.map((c) => [c.code, c.title]));
  const base = `${req.protocol}://${req.get('host')}`;

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Topshiriqlar');
  ws.columns = [
    { header: '№', key: 'n', width: 5 },
    { header: 'Kod', key: 'code', width: 12 },
    { header: 'Vazifa', key: 'title', width: 28 },
    { header: 'Familiya', key: 'lastName', width: 18 },
    { header: 'Ism', key: 'firstName', width: 16 },
    { header: 'Yuborilgan vaqt', key: 'time', width: 20 },
    { header: 'Rasmlar soni', key: 'cnt', width: 12 },
    { header: 'Javoblar', key: 'ans', width: 24 },
    { header: 'To\'g\'ri', key: 'ok', width: 9 },
    { header: 'Baho', key: 'grade', width: 8 },
    { header: 'Izoh', key: 'comment', width: 30 },
    { header: 'Rasm havolasi', key: 'link', width: 22 },
    ...(withImages ? [{ header: 'Rasm', key: 'img', width: 18 }] : []),
  ];
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F5F4A' } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];

  for (const [i, s] of subs.entries()) {
    const d = new Date(s.createdAt);
    const row = ws.addRow({
      n: i + 1,
      code: s.code,
      title: titles[s.code] || '',
      lastName: s.lastName,
      firstName: s.firstName,
      time: d.toLocaleString('uz-UZ', { timeZone: process.env.TZ || 'Asia/Tashkent' }),
      cnt: s.images.length,
      ans: s.answers || '',
      ok: s.total ? `${s.correct}/${s.total}` : '',
      grade: s.grade,
      comment: s.comment,
      link: s.images.length ? { text: 'Ochish', hyperlink: `${base}/uploads/${s.images[0]}` } : '',
    });
    row.alignment = { vertical: 'middle', wrapText: true };
    if (withImages && s.images[0]) {
      const ext = path.extname(s.images[0]).slice(1).replace('jpg', 'jpeg');
      const buf = ['jpeg', 'png', 'gif'].includes(ext) ? await store.getFile(s.images[0]) : null;
      if (buf) {
        row.height = 80;
        const id = wb.addImage({ buffer: buf, extension: ext });
        ws.addImage(id, { tl: { col: 10.1, row: row.number - 1 + 0.1 }, ext: { width: 110, height: 100 } });
      }
    }
  }
  ws.autoFilter = { from: 'A1', to: { row: 1, column: ws.columns.length } };

  const name = `vazifalar${filter ? '-' + filter : ''}-${new Date().toISOString().slice(0, 10)}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  await wb.xlsx.write(res);
  res.end();
}));

// ---------- Telegram bot ----------
const SITE_URL = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').trim();
const bot = createBot({
  secret: SECRET, getDb: () => db, save, isOpen, closedMsg, parseAnswers, checkHw, saveSubmission,
  saveTestResult, takenTest, cabinetFor, IMAGE_EXT, tmpDir: TMP_DIR, siteUrl: SITE_URL,
});
if (bot) {
  app.post(bot.path, (req, res) => {
    const got = String(req.headers['x-telegram-bot-api-secret-token'] || '');
    if (got.length !== bot.secret.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(bot.secret))) return res.sendStatus(403);
    res.sendStatus(200);
    bot.handle(req.body || {});
  });
}

// ---------- Natijalarni Telegram kanalga yuborish ----------
// "@kanal", "https://t.me/kanal" yoki "-100123..." (yopiq kanal ID si)
function cleanChannel(v) {
  const x = String(v || '').trim();
  if (!x) return '';
  if (/^-?\d{5,20}$/.test(x)) return x;
  const m = /^(?:https?:\/\/)?(?:t\.me\/|telegram\.me\/)?@?([A-Za-z][A-Za-z0-9_]{3,31})\/?$/.exec(x);
  return m ? '@' + m[1] : null;
}
const escH = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Har bir o'quvchining eng oxirgi natijasi (vazifa) yoki yagona natijasi (test)
function latestPer(items) {
  const m = new Map();
  items.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .forEach((x) => m.set(x.studentId || personKey(x.lastName, x.firstName), x));
  return [...m.values()];
}
function resultsPost(kind, item) {
  const rows = kind === 'test'
    ? latestPer(db.results.filter((r) => r.code === item.code))
    : latestPer(db.submissions.filter((x) => x.code === item.code && x.total));
  rows.sort((a, b) => b.correct / b.total - a.correct / a.total || a.lastName.localeCompare(b.lastName));
  const total = item.key.length;
  const avg = rows.length ? Math.round(rows.reduce((sum, r) => sum + r.correct / r.total, 0) / rows.length * 100) : 0;
  const head = `📊 <b>${escH(item.title || item.code)}</b> — ${kind === 'test' ? 'test' : 'vazifa'} natijalari\n`
    + `📝 ${total} ta savol · 👥 ${rows.length} ta o'quvchi${rows.length ? ` · o'rtacha ${avg}%` : ''}`;
  const lines = [];
  let place = 0, prev = null;
  rows.forEach((r, i) => {
    const score = r.correct / r.total;
    if (score !== prev) { place = i + 1; prev = score; }
    const medal = ['🥇', '🥈', '🥉'][place - 1] || `${place}.`;
    lines.push(`${medal} ${escH(r.lastName)} ${escH(r.firstName)} — <b>${r.correct}/${r.total}</b> (${Math.round(score * 100)}%)`);
  });
  const missing = db.students.length ? db.students.length - rows.filter((r) => !r.studentId || db.students.some((st) => st.id === r.studentId)).length : 0;
  const tail = (missing > 0 ? `\n⏳ Topshirmaganlar: ${missing} ta` : '')
    + `\n\n✅ To'g'ri javoblar:\n<code>${escH(item.key.replace(/(.{5})/g, '$1 ').trim())}</code>\n\nMS INTENSIV · @ulugbekkimyoo`;
  // Telegram xabari 4096 belgidan oshmasin — kerak bo'lsa bir nechta xabarga bo'linadi
  const parts = [];
  let cur = head + '\n\n';
  for (const l of lines.length ? lines : ['Hali hech kim topshirmagan.']) {
    if ((cur + l + '\n').length > 3800) { parts.push(cur.trimEnd()); cur = ''; }
    cur += l + '\n';
  }
  if ((cur + tail).length > 4000) { parts.push(cur.trimEnd()); cur = ''; }
  parts.push((cur + tail).trim());
  return parts;
}
async function postResults(kind, item) {
  if (!bot) throw Object.assign(new Error('no bot'), { user: 'Telegram bot ulanmagan (Render\'da TELEGRAM_BOT_TOKEN yo\'q)' });
  const ch = db.settings.channel;
  if (!ch) throw Object.assign(new Error('no channel'), { user: 'Avval kanal manzilini yozib saqlang' });
  for (const text of resultsPost(kind, item)) await bot.sendTo(ch, text);
  item.postedAt = new Date().toISOString();
  await save();
}
// Muddat tugashi bilan avtomatik yuborish (server uyg'oq paytida har daqiqada tekshiriladi)
const postTried = new Map();
let posting = false;
async function autoPost() {
  const st = db.settings;
  if (posting || !bot || !st.autoPost || !st.channel) return;
  posting = true;
  try {
    const now = Date.now();
    const due = (x) => x.deadline && !x.postedAt && Date.parse(x.deadline) <= now
      && Date.parse(x.deadline) >= Date.parse(st.autoPostSince || 0) && now - (postTried.get(x.code) || 0) > 10 * 60000;
    const list = [...db.tests.filter(due).map((t) => ['test', t]), ...db.codes.filter((c) => c.key && due(c)).map((c) => ['hw', c])];
    for (const [kind, item] of list) {
      postTried.set(item.code, now);
      try {
        await postResults(kind, item);
        delete st.postError;
        console.log('Kanalga yuborildi:', item.code);
      } catch (e) {
        st.postError = `${item.code}: ${e.user || e.message}`;
        console.error('Kanalga yuborilmadi:', item.code, e.message);
        save().catch(() => {});
      }
    }
  } finally { posting = false; }
}
const postRoute = (kind) => h(async (req, res) => {
  const list = kind === 'test' ? db.tests : db.codes;
  const item = list.find((x) => x.code === norm(req.params.code));
  if (!item) return res.status(404).json({ error: 'Topilmadi' });
  if (!item.key) return res.status(400).json({ error: 'Bu vazifada javob kaliti yo\'q, natijani hisoblab bo\'lmaydi' });
  try { await postResults(kind, item); } catch (e) { if (e.user) return res.status(400).json({ error: e.user }); throw e; }
  res.json({ ok: true, postedAt: item.postedAt });
});
app.post('/api/admin/tests/:code/post', requireAdmin, postRoute('test'));
app.post('/api/admin/codes/:code/post', requireAdmin, postRoute('hw'));
app.post('/api/admin/channel/test', requireAdmin, h(async (req, res) => {
  try {
    if (!bot) return res.status(400).json({ error: 'Telegram bot ulanmagan (Render\'da TELEGRAM_BOT_TOKEN yo\'q)' });
    if (!db.settings.channel) return res.status(400).json({ error: 'Avval kanal manzilini yozib saqlang' });
    await bot.sendTo(db.settings.channel, '✅ Sinov xabari: bot natijalarni shu kanalga yubora oladi.');
  } catch (e) { if (e.user) return res.status(400).json({ error: e.user }); throw e; }
  res.json({ ok: true });
}));

app.get('/admin', (req, res) => { noCache(res); res.sendFile(path.join(__dirname, 'public', 'admin.html')); });
app.get(['/kabinet', '/cabinet'], (req, res) => { noCache(res); res.sendFile(path.join(__dirname, 'public', 'index.html')); });
app.get(['/qollanma', '/yordam'], (req, res) => { noCache(res); res.sendFile(path.join(__dirname, 'public', 'qollanma.html')); });

(async () => {
  await store.init();
  const saved = await store.readDb();
  if (saved) db = JSON.parse(saved);
  db.lessons = db.lessons || [];
  db.tests = db.tests || [];
  db.results = db.results || [];
  db.students = db.students || [];
  db.settings = db.settings || {};
  db.tgLinks = db.tgLinks || {};
  app.listen(PORT, () => {
    console.log(`Vazifa ilovasi: http://localhost:${PORT}  (admin: /admin)`);
    console.log(`Ma'lumotlar saqlanadi: ${store.kind}. Kodlar: ${db.codes.length}, topshiriqlar: ${db.submissions.length}`);
    if (bot) bot.setup(SITE_URL).catch((e) => console.error('Bot sozlanmadi:', e.message));
    setInterval(() => autoPost().catch(() => {}), 60000);
    if (!process.env.ADMIN_PASSWORD) console.log('DIQQAT: ADMIN_PASSWORD o\'rnatilmagan, vaqtinchalik parol "admin123"');
  });
})().catch((e) => { console.error('Ishga tushmadi:', e.message); process.exit(1); });

module.exports = { app };
