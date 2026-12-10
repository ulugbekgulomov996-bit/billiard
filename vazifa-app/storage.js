// Ma'lumot saqlash joyi: SUPABASE_URL va SUPABASE_SERVICE_KEY bo'lsa — Supabase
// (bepul, server uxlab qolsa ham hech narsa o'chmaydi), aks holda — lokal disk.
const fs = require('fs');
const path = require('path');

const TYPES = {
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.heic': 'image/heic', '.heif': 'image/heif', '.bmp': 'image/bmp', '.tif': 'image/tiff',
  '.tiff': 'image/tiff', '.avif': 'image/avif',
};
const contentType = (name) => TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream';

function localStore(dataDir) {
  const uploads = path.join(dataDir, 'uploads');
  const dbFile = path.join(dataDir, 'db.json');
  return {
    kind: 'lokal disk (' + dataDir + ')',
    async init() { fs.mkdirSync(uploads, { recursive: true }); },
    async readDb() { return fs.existsSync(dbFile) ? fs.readFileSync(dbFile, 'utf8') : null; },
    async writeDb(json) {
      fs.writeFileSync(dbFile + '.tmp', json);
      fs.renameSync(dbFile + '.tmp', dbFile);
    },
    async putFile(name, tmpPath) { fs.copyFileSync(tmpPath, path.join(uploads, name)); },
    async getFile(name) {
      const f = path.join(uploads, path.basename(name));
      return fs.existsSync(f) ? fs.readFileSync(f) : null;
    },
    async removeFiles(names) { names.forEach((n) => fs.unlink(path.join(uploads, path.basename(n)), () => {})); },
  };
}

function supabaseStore(url, key, bucket, client) {
  const sb = client || require('@supabase/supabase-js').createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const st = () => sb.storage.from(bucket);
  const must = (r, what) => { if (r.error) throw new Error(`Supabase (${what}): ${r.error.message}`); return r.data; };
  return {
    kind: `Supabase (bucket "${bucket}")`,
    async init() {
      const r = await sb.storage.createBucket(bucket, { public: false });
      if (r.error && !/exist/i.test(r.error.message)) throw new Error('Supabase bucket yaratib bo\'lmadi: ' + r.error.message);
    },
    async readDb() {
      // birinchi ishga tushishda db.json hali yo'q — ro'yxat orqali tekshiramiz
      const list = must(await st().list('', { search: 'db.json' }), 'ro\'yxat');
      if (!list.some((o) => o.name === 'db.json')) return null;
      const r = await st().download('db.json');
      if (r.error) throw new Error('Supabase (db o\'qish): ' + r.error.message);
      return Buffer.from(await r.data.arrayBuffer()).toString('utf8');
    },
    async writeDb(json) {
      must(await st().upload('db.json', Buffer.from(json), { contentType: 'application/json', upsert: true, cacheControl: '0' }), 'db yozish');
    },
    async putFile(name, tmpPath) {
      must(await st().upload('uploads/' + name, fs.readFileSync(tmpPath), { contentType: contentType(name), upsert: false }), 'rasm yuklash');
    },
    async getFile(name) {
      const r = await st().download('uploads/' + path.basename(name));
      return r.error ? null : Buffer.from(await r.data.arrayBuffer());
    },
    async removeFiles(names) {
      if (names.length) await st().remove(names.map((n) => 'uploads/' + path.basename(n)));
    },
  };
}

function createStore(env, dataDir, client) {
  const url = (env.SUPABASE_URL || '').trim();
  const key = (env.SUPABASE_SERVICE_KEY || '').trim();
  if (url && key) return supabaseStore(url, key, env.SUPABASE_BUCKET || 'vazifa', client);
  return localStore(dataDir);
}

module.exports = { createStore, contentType };
