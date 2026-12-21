// Telegram bot: o'quvchilar shaxsiy kodi bilan kirib, menyu orqali vazifa va test topshiradi.
// Sayt bilan bir xil ma'lumotlar ishlatiladi, natijalar admin panelda ko'rinadi.
// Faqat TELEGRAM_BOT_TOKEN o'rnatilganda ishlaydi.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MENU = {
  hw: '📥 Vazifa yuborish',
  test: '📝 Test topshirish',
  myHw: '📋 Vazifalarim',
  myRes: '📊 Natijalarim',
  live: '🎥 Jonli dars',
  recs: '🎬 Dars yozuvlari',
  help: 'ℹ️ Yordam',
};
const SEND = '✅ Yuborish';
const CANCEL = '❌ Bekor qilish';
const MAX_PHOTOS = 5;

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fmtDate = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  // O'zbekiston vaqti (UTC+5)
  const u = new Date(d.getTime() + 5 * 3600e3);
  return `${p(u.getUTCDate())}.${p(u.getUTCMonth() + 1)} ${p(u.getUTCHours())}:${p(u.getUTCMinutes())}`;
};
const wrongText = (r) => {
  if (!r.wrong || !r.wrong.length) return '🎉 Hammasi to\'g\'ri!';
  const list = r.wrong.slice(0, 40).map((w) => `${w.n}-savol: ${w.your === '-' ? 'javob yo\'q' : 'siz ' + w.your}${w.right ? ', to\'g\'ri ' + w.right : ''}`);
  return '❌ Xatolar:\n' + list.join('\n') + (r.wrong.length > 40 ? `\n… yana ${r.wrong.length - 40} ta` : '')
    + (r.keyShown ? '' : '\n\nTo\'g\'ri javoblar muddat tugagach ko\'rinadi.');
};

function createBot(ctx) {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) return null;
  const API = (process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/$/, '');
  const secret = crypto.createHmac('sha256', ctx.secret).update('tg-webhook').digest('hex').slice(0, 48);
  const states = new Map(); // chatId -> { mode, code, photos, answers }
  const queues = new Map(); // har bir chat xabarlari navbat bilan
  const fails = new Map(); // chatId -> noto'g'ri kod urinishlari

  async function call(method, body) {
    const r = await fetch(`${API}/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
    });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) throw new Error(`Telegram ${method}: ${j.description || r.status}`);
    return j.result;
  }
  const mainKb = {
    keyboard: [[MENU.hw, MENU.test], [MENU.myHw, MENU.myRes], [MENU.live, MENU.recs], [MENU.help]],
    resize_keyboard: true, is_persistent: true,
  };
  const hwKb = { keyboard: [[SEND], [CANCEL]], resize_keyboard: true, is_persistent: true };
  const send = (chat, text, extra = {}) => call('sendMessage', {
    chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra,
  });

  const db = () => ctx.getDb();
  const links = () => (db().tgLinks = db().tgLinks || {});
  const studentOf = (chat) => {
    const id = links()[chat];
    return id ? db().students.find((s) => s.id === id) || null : null;
  };
  const whoOf = (st) => ({ studentId: st.id, firstName: st.firstName, lastName: st.lastName });

  // ---------- Kirish ----------
  async function askCode(chat, extra = '') {
    await send(chat, `${extra}👋 Assalomu alaykum! <b>MS INTENSIV</b> vazifa botiga xush kelibsiz.\n\nShaxsiy kodingizni yuboring (masalan <code>147</code>). Kodni o'qituvchingiz beradi.`,
      { reply_markup: { remove_keyboard: true } });
  }
  async function tryLogin(chat, text) {
    const now = Date.now();
    const recent = (fails.get(chat) || []).filter((t) => now - t < 10 * 60000);
    if (recent.length >= 10) return send(chat, 'Juda ko\'p noto\'g\'ri urinish. 10 daqiqadan keyin qayta urinib ko\'ring.');
    const code = String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const st = code && db().students.find((s) => s.code === code);
    if (!st) {
      recent.push(now); fails.set(chat, recent);
      return send(chat, '❗ Bunday kod topilmadi. Kodni tekshirib qayta yuboring yoki o\'qituvchingizdan so\'rang.');
    }
    // Bitta kod — bitta Telegram akkaunt
    if (Object.entries(links()).some(([c, id]) => id === st.id && c !== chat)) {
      return send(chat, '🔒 Bu kod boshqa Telegram akkauntga ulangan. Bitta kod bilan faqat bitta odam kira oladi.\n\nAgar bu sizning kodingiz bo\'lsa (masalan, telefoningizni almashtirgan bo\'lsangiz), o\'qituvchingizga murojaat qiling.');
    }
    fails.delete(chat);
    links()[chat] = st.id;
    await ctx.save();
    await send(chat, `Salom, <b>${esc(st.lastName)} ${esc(st.firstName)}</b>! 🎉\n\nQuyidagi menyudan kerakli bo'limni tanlang.`, { reply_markup: mainKb });
  }

  // ---------- Vazifa yuborish ----------
  async function listHw(chat) {
    const open = db().codes.filter(ctx.isOpen);
    if (!open.length) return send(chat, 'Hozircha ochiq vazifa yo\'q. ✅', { reply_markup: mainKb });
    await send(chat, '📥 Qaysi vazifani yuborasiz?', {
      reply_markup: { inline_keyboard: open.map((c) => [{ text: `${c.title || c.code}${c.deadline ? ' · ' + fmtDate(c.deadline) + ' gacha' : ''}`, callback_data: 'hw:' + c.code }]) },
    });
  }
  async function startHw(chat, code) {
    const c = db().codes.find((x) => x.code === code);
    if (!ctx.isOpen(c)) return send(chat, ctx.closedMsg(c, 'Vazifa') + '.', { reply_markup: mainKb });
    states.set(chat, { mode: 'hw', code, photos: [], answers: null });
    const n = c.key ? c.key.length : 0;
    await send(chat, `📥 <b>${esc(c.title || c.code)}</b>${c.deadline ? '\n⏰ Muddat: ' + fmtDate(c.deadline) : ''}\n\n`
      + `1️⃣ Vazifa rasmlarini yuboring (${MAX_PHOTOS} tagacha).\n`
      + (n ? `2️⃣ ${n} ta savol javoblarini bitta xabarda yozing: <code>ABCDA…</code> yoki <code>1A 2B 3C</code>\n` : '2️⃣ Test javoblari bo\'lsa, ularni ham yozishingiz mumkin: <code>ABCDA…</code>\n')
      + `\nTayyor bo'lgach <b>${SEND}</b> tugmasini bosing.`, { reply_markup: hwKb });
  }
  async function hwPhoto(chat, st, fileId, size, name) {
    if (st.photos.length >= MAX_PHOTOS) return send(chat, `Ko'pi bilan ${MAX_PHOTOS} ta rasm. Endi <b>${SEND}</b> ni bosing.`);
    if (size && size > 20 * 1024 * 1024) return send(chat, 'Bu rasm juda katta (20 MB dan ortiq). Uni oddiy rasm qilib (siqib) yuboring.');
    st.photos.push({ fileId, name });
    await send(chat, `📷 ${st.photos.length}-rasm qabul qilindi.${st.photos.length < MAX_PHOTOS ? ' Yana yuborishingiz yoki' : ''} <b>${SEND}</b> ni bosing.`);
  }
  async function download(fileId, name) {
    const f = await call('getFile', { file_id: fileId });
    const ext = (path.extname(name || f.file_path || '').toLowerCase().replace('.jpeg', '.jpg')) || '.jpg';
    if (!ctx.IMAGE_EXT.includes(ext)) throw Object.assign(new Error('not image'), { user: 'Faqat rasm yuboring (JPG, PNG, HEIC…).' });
    const r = await fetch(`${API}/file/bot${token}/${f.file_path}`);
    if (!r.ok) throw new Error('Telegram fayl: ' + r.status);
    const filename = crypto.randomUUID() + ext;
    const p = path.join(ctx.tmpDir, filename);
    fs.writeFileSync(p, Buffer.from(await r.arrayBuffer()));
    return { filename, path: p };
  }
  async function finishHw(chat, user, st) {
    const c = db().codes.find((x) => x.code === st.code);
    if (!ctx.isOpen(c)) { states.delete(chat); return send(chat, ctx.closedMsg(c, 'Vazifa') + '.', { reply_markup: mainKb }); }
    const hw = st.answers ? ctx.checkHw(c, st.answers) : null;
    if (!st.photos.length && !hw) return send(chat, 'Kamida bitta rasm yuboring yoki javoblarni yozing.');
    await send(chat, '⏳ Yuborilmoqda…');
    const files = [];
    try {
      for (const p of st.photos) files.push(await download(p.fileId, p.name));
      const r = await ctx.saveSubmission({ c, who: whoOf(user), files, hw, via: 'bot' });
      if (r.error) return send(chat, '❗ ' + r.error);
      states.delete(chat);
      let msg = `✅ <b>${esc(c.title || c.code)}</b> vazifasi qabul qilindi!${files.length ? `\n📷 Rasmlar: ${files.length} ta` : ''}`;
      if (r.total) msg += `\n\n📊 Natija: <b>${r.correct}/${r.total}</b> (${r.percent}%)\n${esc(wrongText(r))}`;
      else if (r.answers) msg += `\n📝 Javoblar: <code>${esc(r.answers)}</code>`;
      await send(chat, msg, { reply_markup: mainKb });
    } catch (e) {
      if (e.user) return send(chat, '❗ ' + e.user);
      throw e;
    } finally {
      files.forEach((f) => fs.unlink(f.path, () => {}));
    }
  }

  // ---------- Test ----------
  async function listTests(chat, user) {
    const open = db().tests.filter((t) => ctx.isOpen(t) && !ctx.takenTest(t, whoOf(user)));
    if (!open.length) return send(chat, 'Hozircha topshiriladigan test yo\'q. ✅', { reply_markup: mainKb });
    await send(chat, '📝 Qaysi testni topshirasiz?', {
      reply_markup: { inline_keyboard: open.map((t) => [{ text: `${t.title || t.code} · ${t.key.length} savol`, callback_data: 'ts:' + t.code }]) },
    });
  }
  async function startTest(chat, user, code) {
    const t = db().tests.find((x) => x.code === code);
    if (!ctx.isOpen(t)) return send(chat, (t ? ctx.closedMsg(t, 'Test') : 'Test topilmadi') + '.', { reply_markup: mainKb });
    if (ctx.takenTest(t, whoOf(user))) return send(chat, 'Siz bu testni allaqachon topshirgansiz.', { reply_markup: mainKb });
    states.set(chat, { mode: 'test', code });
    await send(chat, `📝 <b>${esc(t.title || t.code)}</b>\n${t.key.length} ta savol, variantlar: ${'ABCDEF'.slice(0, t.options).split('').join(', ')}`
      + `${t.deadline ? '\n⏰ Muddat: ' + fmtDate(t.deadline) : ''}\n\nJavoblarni bitta xabarda yozing:\n<code>ABCDA BCDAB</code> yoki <code>1A 2B 3C</code>\nJavob bermagan savolga <code>-</code> qo'ying.`,
    { reply_markup: { keyboard: [[CANCEL]], resize_keyboard: true, is_persistent: true } });
  }
  async function testAnswers(chat, st, text) {
    const t = db().tests.find((x) => x.code === st.code);
    const a = ctx.parseAnswers(text);
    if (!a.replace(/-/g, '')) return send(chat, 'Javoblarni harflar bilan yozing, masalan <code>ABCDA</code>.');
    const letters = 'ABCDEF'.slice(0, t.options);
    const shown = t.key.split('').map((_, i) => (letters.includes(a[i]) ? a[i] : '-')).join('');
    st.answers = a;
    const missing = shown.split('').filter((x) => x === '-').length;
    const rows = shown.match(/.{1,10}/g).map((g, i) => `${String(i * 10 + 1).padStart(3)}–${String(i * 10 + g.length).padEnd(3)} ${g.split('').join(' ')}`);
    await send(chat, `Javoblaringiz (${t.key.length} ta savol):\n<pre>${rows.join('\n')}</pre>`
      + (missing ? `\n⚠️ ${missing} ta savolga javob yo'q.` : '') + '\n\nTo\'g\'rimi?', {
      reply_markup: { inline_keyboard: [[{ text: '✅ Tasdiqlash', callback_data: 'tsok:' + t.code }, { text: '✏️ Qayta yozish', callback_data: 'tsre:' + t.code }]] },
    });
  }
  async function finishTest(chat, user, st) {
    const t = db().tests.find((x) => x.code === st.code);
    if (!ctx.isOpen(t)) { states.delete(chat); return send(chat, (t ? ctx.closedMsg(t, 'Test') : 'Test topilmadi') + '.', { reply_markup: mainKb }); }
    const r = await ctx.saveTestResult(t, whoOf(user), st.answers, 'bot');
    states.delete(chat);
    if (r.error) return send(chat, '❗ ' + r.error, { reply_markup: mainKb });
    const x = r.result;
    await send(chat, `✅ <b>${esc(t.title || t.code)}</b> topshirildi!\n\n📊 Natija: <b>${x.correct}/${x.total}</b> (${x.percent}%)\n${esc(wrongText(x))}`, { reply_markup: mainKb });
  }

  // ---------- Ko'rish bo'limlari ----------
  async function myHw(chat, user) {
    const { assignments } = ctx.cabinetFor(user);
    if (!assignments.length) return send(chat, 'Hozircha vazifa yo\'q.', { reply_markup: mainKb });
    const parts = assignments.slice(0, 25).map((a) => {
      const s = a.submissions[0];
      let line = `<b>${esc(a.title || a.code)}</b>`;
      if (s) {
        line += `\n✅ Topshirilgan: ${fmtDate(s.createdAt)}`;
        if (s.total) line += ` · ${s.correct}/${s.total}`;
        line += s.grade ? `\n⭐ Baho: <b>${esc(s.grade)}</b>` : '\n🕓 Tekshirilmoqda';
        if (s.comment) line += `\n💬 ${esc(s.comment)}`;
      } else {
        line += a.open ? `\n⏳ Topshirilmagan${a.deadline ? ' · muddat ' + fmtDate(a.deadline) : ''}` : '\n⛔ Topshirilmagan, muddat tugagan';
      }
      return line;
    });
    await send(chat, '📋 <b>Vazifalarim</b>\n\n' + parts.join('\n\n'), { reply_markup: mainKb });
  }
  async function myResults(chat, user) {
    const { assignments, tests } = ctx.cabinetFor(user);
    const out = [];
    tests.filter((t) => t.result).forEach((t) => {
      const r = t.result;
      const wrong = r.wrong.length ? `\n❌ Xato: ${r.wrong.slice(0, 30).map((w) => w.n + (w.right ? `(${w.right})` : '')).join(', ')}${r.wrong.length > 30 ? '…' : ''}` : '\n🎉 Hammasi to\'g\'ri';
      out.push(`📝 <b>${esc(t.title || t.code)}</b>: ${r.correct}/${r.total} (${r.percent}%)${wrong}`);
    });
    assignments.forEach((a) => {
      const s = a.submissions[0];
      if (!s || (!s.grade && !s.total)) return;
      out.push(`📥 <b>${esc(a.title || a.code)}</b>: ${s.total ? `${s.correct}/${s.total}` : ''}${s.grade ? `${s.total ? ' · ' : ''}baho ${esc(s.grade)}` : ''}${s.comment ? `\n💬 ${esc(s.comment)}` : ''}`);
    });
    const todo = tests.filter((t) => !t.result && t.open);
    if (todo.length) out.push('⏳ Topshirilmagan testlar: ' + todo.map((t) => esc(t.title || t.code)).join(', '));
    await send(chat, out.length ? '📊 <b>Natijalarim</b>\n\n' + out.join('\n\n') : 'Hozircha natija yo\'q.', { reply_markup: mainKb });
  }
  async function live(chat) {
    const s = db().settings || {};
    if (!s.liveUrl) return send(chat, 'Jonli dars havolasi hali qo\'yilmagan.', { reply_markup: mainKb });
    const text = s.liveOn ? `🔴 <b>Dars hozir efirda!</b>${s.liveNote ? '\n' + esc(s.liveNote) : ''}\n\nQo'shilish uchun tugmani bosing 👇`
      : `Hozir jonli dars yo'q.${s.liveNote ? '\n' + esc(s.liveNote) : ''}\nDars boshlanganda shu tugma orqali kirasiz 👇`;
    await send(chat, text, { reply_markup: { inline_keyboard: [[{ text: s.liveOn ? '🎥 Darsga qo\'shilish' : '🎥 Dars guruhi', url: s.liveUrl }]] } });
  }
  async function recs(chat) {
    const ls = db().lessons.slice()
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt.localeCompare(a.createdAt)).slice(0, 15);
    if (!ls.length) return send(chat, 'Hozircha dars yozuvlari yo\'q.', { reply_markup: mainKb });
    await send(chat, '🎬 <b>Dars yozuvlari</b>\nKo\'rish uchun bosing 👇', {
      reply_markup: { inline_keyboard: ls.map((l) => [{ text: `${l.date ? l.date.slice(8, 10) + '.' + l.date.slice(5, 7) + ' · ' : ''}${l.title}`.slice(0, 60), url: l.url }]) },
    });
  }
  async function help(chat, user) {
    await send(chat, `ℹ️ <b>Yordam</b>\n\n`
      + `<b>${MENU.hw}</b> — vazifani tanlang, rasmlarni yuboring, javob bo'lsa yozing va «${SEND}» ni bosing.\n`
      + `<b>${MENU.test}</b> — testni tanlang, javoblarni bitta xabarda yozing (<code>ABCDA</code>) va tasdiqlang.\n`
      + `<b>${MENU.myHw}</b> — topshirilgan/topshirilmagan vazifalar, baho va izohlar.\n`
      + `<b>${MENU.myRes}</b> — test natijalari va xato savollar.\n`
      + `<b>${MENU.live}</b>, <b>${MENU.recs}</b> — darslar.\n\n`
      + `Siz: ${esc(user.lastName)} ${esc(user.firstName)} (kod ${esc(user.code)})\n🔒 Kodingizni boshqalarga bermang: bitta kod bilan faqat bitta odam kira oladi.`
      + (ctx.siteUrl ? `\n🌐 Sayt: ${esc(ctx.siteUrl)}` : ''), { reply_markup: mainKb });
  }

  // ---------- Xabarlarni qayta ishlash ----------
  async function onMessage(m) {
    const chat = String(m.chat.id);
    if (m.chat.type !== 'private') return;
    const text = (m.text || '').trim();
    const user = studentOf(chat);
    if (user && (text === '/chiqish' || text === '/logout')) {
      return send(chat, 'Botdan chiqish yoki boshqa kod bilan kirish uchun o\'qituvchingizga murojaat qiling.', { reply_markup: mainKb });
    }
    if (!user) {
      if (!db().students.length) return send(chat, 'O\'qituvchi hali o\'quvchilar ro\'yxatini qo\'shmagan. Keyinroq urinib ko\'ring.');
      if (!text || text.startsWith('/') || [...Object.values(MENU), SEND, CANCEL].includes(text)) return askCode(chat);
      return tryLogin(chat, text);
    }
    const st = states.get(chat);
    if (text === '/start' || text === '/menu') { states.delete(chat); return send(chat, `Salom, <b>${esc(user.lastName)} ${esc(user.firstName)}</b>! Bo'limni tanlang 👇`, { reply_markup: mainKb }); }
    if (text === CANCEL) { states.delete(chat); return send(chat, 'Bekor qilindi.', { reply_markup: mainKb }); }
    const photo = m.photo && m.photo[m.photo.length - 1];
    const doc = m.document && /^image\//.test(m.document.mime_type || '') ? m.document : null;
    if (photo || doc) {
      if (!st || st.mode !== 'hw') return send(chat, `Rasmni yuborishdan oldin <b>${MENU.hw}</b> ni bosib, vazifani tanlang.`, { reply_markup: mainKb });
      return photo ? hwPhoto(chat, st, photo.file_id, photo.file_size) : hwPhoto(chat, st, doc.file_id, doc.file_size, doc.file_name);
    }
    if (m.document) return send(chat, 'Faqat rasm yuboring (JPG, PNG, HEIC…).');
    switch (text) {
      case MENU.hw: states.delete(chat); return listHw(chat);
      case MENU.test: states.delete(chat); return listTests(chat, user);
      case MENU.myHw: return myHw(chat, user);
      case MENU.myRes: return myResults(chat, user);
      case MENU.live: return live(chat);
      case MENU.recs: return recs(chat);
      case MENU.help: case '/help': return help(chat, user);
      default:
    }
    if (text === SEND && (!st || st.mode !== 'hw')) return send(chat, `Avval <b>${MENU.hw}</b> ni bosib, vazifani tanlang.`, { reply_markup: mainKb });
    if (st && st.mode === 'hw') {
      if (text === SEND) return finishHw(chat, user, st);
      const c = db().codes.find((x) => x.code === st.code);
      const a = ctx.parseAnswers(text);
      if (!a.replace(/-/g, '')) return send(chat, `Rasm yuboring yoki javoblarni <code>ABCDA</code> ko'rinishida yozing. Tayyor bo'lsa <b>${SEND}</b> ni bosing.`);
      st.answers = text;
      const n = c && c.key ? c.key.length : 0;
      return send(chat, `📝 Javoblar qabul qilindi: <code>${esc(a)}</code> (${a.length} ta)`
        + (n && a.length < n ? `\n⚠️ Vazifada ${n} ta savol bor, ${n - a.length} tasi yetishmayapti.` : '')
        + `\nO'zgartirish uchun qaytadan yozing. Tayyor bo'lsa <b>${SEND}</b> ni bosing.`);
    }
    if (st && st.mode === 'test' && text) return testAnswers(chat, st, text);
    return send(chat, 'Menyudan bo\'limni tanlang 👇', { reply_markup: mainKb });
  }

  async function onCallback(q) {
    const chat = String(q.message && q.message.chat.id);
    await call('answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
    const user = studentOf(chat);
    if (!user) return askCode(chat);
    const [kind, code] = String(q.data || '').split(':');
    const st = states.get(chat);
    if (kind === 'hw') return startHw(chat, code);
    if (kind === 'ts') return startTest(chat, user, code);
    if (kind === 'tsre' && st && st.mode === 'test' && st.code === code) { st.answers = null; return send(chat, 'Javoblarni qaytadan yozing.'); }
    if (kind === 'tsok') {
      if (!st || st.mode !== 'test' || st.code !== code || !st.answers) return send(chat, 'Bu test endi faol emas. Menyudan qayta tanlang.', { reply_markup: mainKb });
      return finishTest(chat, user, st);
    }
  }

  async function handle(update) {
    const m = update.message || null;
    const q = update.callback_query || null;
    const chat = String((m && m.chat.id) || (q && q.message && q.message.chat.id) || '');
    if (!chat) return;
    const prev = queues.get(chat) || Promise.resolve();
    const p = prev.then(async () => {
      try {
        if (m) await onMessage(m);
        else if (q) await onCallback(q);
      } catch (e) {
        console.error('Bot xatosi:', e.message);
        await send(chat, '❗ Xatolik yuz berdi. Birozdan keyin qayta urinib ko\'ring.').catch(() => {});
      }
    });
    queues.set(chat, p);
    p.finally(() => { if (queues.get(chat) === p) queues.delete(chat); });
    return p;
  }

  return {
    path: '/tg/webhook',
    // Kanal yoki guruhga xabar yuborish (natijalar uchun)
    async sendTo(chatId, text) {
      try {
        return await call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true });
      } catch (e) {
        if (/chat not found|not enough rights|not a member|have no rights|kicked|CHAT_WRITE_FORBIDDEN|need administrator/i.test(e.message)) {
          throw Object.assign(new Error(e.message), { user: 'Kanal topilmadi yoki bot kanalga admin qilinmagan. Botni kanalga admin qilib qo\'shing («Xabar yuborish» huquqi bilan).' });
        }
        throw e;
      }
    },
    secret,
    handle,
    // Webhook manzilini Telegram'ga aytish (Render'da RENDER_EXTERNAL_URL avtomatik bor)
    async setup(baseUrl) {
      if (!baseUrl) { console.log('Bot: sayt manzili noma\'lum (PUBLIC_URL), webhook o\'rnatilmadi'); return; }
      await call('setWebhook', { url: baseUrl.replace(/\/$/, '') + '/tg/webhook', secret_token: secret, allowed_updates: ['message', 'callback_query'] });
      await call('setMyCommands', { commands: [
        { command: 'start', description: 'Menyuni ochish' },
        { command: 'help', description: 'Yordam' },
      ] }).catch(() => {});
      const me = await call('getMe');
      console.log(`Bot ishga tushdi: @${me.username}`);
    },
  };
}

module.exports = { createBot, MENU };
