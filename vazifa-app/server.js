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

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const TMP_DIR = path.join(os.tmpdir(), 'vazifa-uploads');
const SECRET = crypto.createHash('sha256').update('vazifa:' + ADMIN_PASSWORD).digest();

fs.mkdirSync(TMP_DIR, { recursive: true });
const store = createStore(process.env, DATA_DIR);

// ---------- JSON baza (xotirada, har o'zgarishda saqlanadi) ----------
let db = { codes: [], submissions: [], lessons: [], settings: {} };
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
// HTML va service worker har safar yangidan tekshiriladi: yangilanish darhol ko'rinadi
const noCache = (res) => res.setHeader('Cache-Control', 'no-cache, must-revalidate');
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, file) => { if (/\.(html|js|css|json)$/.test(file)) noCache(res); },
}));

// O'quvchi: kodni tekshirish (vazifa nomini ko'rsatish uchun)
app.get('/api/config', (req, res) => res.json({ maxMb: MAX_MB }));

app.get('/api/code/:code', (req, res) => {
  const c = db.codes.find((x) => x.code === norm(req.params.code));
  if (!c || !c.active) return res.status(404).json({ error: 'Bunday kod topilmadi yoki yopilgan' });
  res.json({ code: c.code, title: c.title });
});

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
    const firstName = clean(req.body.firstName);
    const lastName = clean(req.body.lastName);
    const c = db.codes.find((x) => x.code === code);
    if (!c || !c.active) return fail(400, 'Kod noto\'g\'ri yoki vazifa yopilgan');
    if (!firstName || !lastName) return fail(400, 'Ism va familiyani kiriting');
    if (!files.length) return fail(400, 'Kamida bitta rasm joylang');
    h(async () => {
      const done = [];
      try {
        for (const f of files) { await store.putFile(f.filename, f.path); done.push(f.filename); }
      } catch (e) {
        console.error(e);
        store.removeFiles(done).catch(() => {});
        return fail(500, /size|large|exceed/i.test(e.message)
          ? 'Rasm saqlash joyi uchun juda katta. Kichikroq rasm yuboring'
          : 'Rasmni saqlab bo\'lmadi. Qayta urinib ko\'ring');
      }
      cleanup();
      const sub = {
        id: crypto.randomUUID(),
        code,
        firstName,
        lastName,
        images: files.map((f) => f.filename),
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
      res.json({ ok: true, id: sub.id });
    })(req, res);
  });
});

// O'quvchi sahifasi uchun: jonli dars havolasi va dars yozuvlari
app.get('/api/public', (req, res) => {
  const st = db.settings;
  const open = new Set(db.codes.filter((c) => c.active).map((c) => c.code));
  res.json({
    live: st.liveUrl ? { url: st.liveUrl, note: st.liveNote || '', on: Boolean(st.liveOn) } : null,
    lessons: db.lessons
      .slice()
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt.localeCompare(a.createdAt))
      .map((l) => ({ id: l.id, title: l.title, date: l.date, url: l.url, code: l.code, codeOpen: open.has(l.code) })),
  });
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
  if (db.codes.some((c) => c.code === code)) return res.status(400).json({ error: 'Bu kod allaqachon bor' });
  const c = { code, title: clean(req.body.title, 120) || 'Vazifa', active: true, createdAt: new Date().toISOString() };
  db.codes.push(c);
  await save();
  res.json(c);
}));
app.patch('/api/admin/codes/:code', requireAdmin, h(async (req, res) => {
  const c = db.codes.find((x) => x.code === norm(req.params.code));
  if (!c) return res.status(404).json({ error: 'Topilmadi' });
  if (typeof req.body.active === 'boolean') c.active = req.body.active;
  if (req.body.title !== undefined) c.title = clean(req.body.title, 120) || c.title;
  await save();
  res.json(c);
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

app.get('/admin', (req, res) => { noCache(res); res.sendFile(path.join(__dirname, 'public', 'admin.html')); });
app.get(['/qollanma', '/yordam'], (req, res) => { noCache(res); res.sendFile(path.join(__dirname, 'public', 'qollanma.html')); });

(async () => {
  await store.init();
  const saved = await store.readDb();
  if (saved) db = JSON.parse(saved);
  db.lessons = db.lessons || [];
  db.settings = db.settings || {};
  app.listen(PORT, () => {
    console.log(`Vazifa ilovasi: http://localhost:${PORT}  (admin: /admin)`);
    console.log(`Ma'lumotlar saqlanadi: ${store.kind}. Kodlar: ${db.codes.length}, topshiriqlar: ${db.submissions.length}`);
    if (!process.env.ADMIN_PASSWORD) console.log('DIQQAT: ADMIN_PASSWORD o\'rnatilmagan, vaqtinchalik parol "admin123"');
  });
})().catch((e) => { console.error('Ishga tushmadi:', e.message); process.exit(1); });

module.exports = { app };
