'use strict';
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const texts = require('./texts');

// ---------- Configuración (variables de entorno) ----------
const ENV_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_PASSWORD = ENV_PASSWORD || 'cambiame';
// En producción (Vercel) sin contraseña propia el panel queda cerrado: la de por defecto es pública.
const LOGIN_DISABLED = store.onVercel && !ENV_PASSWORD;
const SECRET =
  process.env.SESSION_SECRET ||
  crypto.createHash('sha256').update('discreto:' + ADMIN_PASSWORD).digest('hex');
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const IG_USER_ID = process.env.IG_USER_ID || '';
const IG_ACCESS_TOKEN = process.env.IG_ACCESS_TOKEN || '';
const GRAPH = 'https://graph.facebook.com/v21.0';

// ---------- Validaciones ----------
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const money = (v) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 ? n : 0;
};
const moneyOrNull = (v) => (v === null || v === undefined || String(v).trim() === '' ? null : money(v));
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(new Date(v + 'T00:00:00'));
const isTime = (v) => v === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => res.status(500).json({ error: e.message }));

// Datos guardados con versiones anteriores: se completan sin tocar nada de lo cargado.
const BLOCKS = ['carta', 'events', 'feedback', 'visit'];
function normalize(db) {
  db.texts = db.texts || {};
  const c = db.config || {};
  db.config = {
    moderation: !!c.moderation,
    blocks: Object.fromEntries(BLOCKS.map((k) => [k, !c.blocks || c.blocks[k] !== false])),
  };
  return db;
}
const loadDb = async () => normalize(await store.load());

// ---------- Sesión de admin (cookie firmada, sin estado: sirve en serverless) ----------
const sign = (v) => crypto.createHmac('sha256', SECRET).update(v).digest('hex');
function makeToken() {
  const exp = String(Date.now() + 12 * 60 * 60 * 1000);
  return exp + '.' + sign(exp);
}
function validToken(t) {
  if (!t || !t.includes('.')) return false;
  const [exp, sig] = t.split('.');
  const good = sign(exp);
  if (sig.length !== good.length) return false;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return false;
  return Number(exp) > Date.now();
}
function cookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
const isAdmin = (req) => !LOGIN_DISABLED && validToken(cookies(req).de_admin);
function requireAdmin(req, res, next) {
  if (isAdmin(req)) return next();
  res.status(401).json({ error: 'No autorizado' });
}
function passwordOk(input) {
  const a = crypto.createHash('sha256').update(String(input)).digest();
  const b = crypto.createHash('sha256').update(ADMIN_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}
const attempts = new Map(); // ip -> { n, until }  (por instancia: freno básico)

// ---------- App ----------
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '4mb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

app.post('/api/login', (req, res) => {
  if (LOGIN_DISABLED) return res.status(503).json({ error: 'El panel está cerrado: definí ADMIN_PASSWORD en Vercel.' });
  const ip = req.ip;
  const a = attempts.get(ip) || { n: 0, until: 0 };
  if (a.until > Date.now()) return res.status(429).json({ error: 'Demasiados intentos. Probá en unos minutos.' });
  if (!passwordOk(req.body && req.body.password)) {
    a.n += 1;
    if (a.n >= 5) { a.until = Date.now() + 5 * 60 * 1000; a.n = 0; }
    attempts.set(ip, a);
    return res.status(401).json({ error: 'Contraseña incorrecta' });
  }
  attempts.delete(ip);
  const secure = req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `de_admin=${makeToken()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${secure}`);
  res.json({ ok: true });
});
app.post('/api/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'de_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  res.json({ ok: true });
});
app.get('/api/me', (req, res) =>
  res.json({
    admin: isAdmin(req),
    defaultPassword: !ENV_PASSWORD,
    loginDisabled: LOGIN_DISABLED,
    persistent: store.persistent,
  })
);

// ---------- API pública ----------
app.get('/api/public', async (req, res) => {
  let db;
  try {
    db = await loadDb();
  } catch (e) {
    console.error('Lectura de datos falló, uso la carta inicial:', e.message);
    db = normalize(store.seed()); // el sitio nunca queda en blanco
  }
  res.setHeader('Cache-Control', 'no-cache');
  res.json({
    settings: db.settings,
    categories: db.categories.filter((c) => !c.hidden).sort((a, b) => a.order - b.order),
    items: db.items.filter((i) => !db.categories.some((c) => c.hidden && c.id === i.categoryId)),
    texts: texts.merge(db.texts),
    config: db.config,
    events: [...db.events].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)),
  });
});

// ---------- Comentarios y sugerencias (público) ----------
const PAGE = 6;
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_IP = 8; // holgado: varios clientes comparten el wifi del local
const MAX_TOTAL = 60;
const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]{2,}\.(com|net|org|info|xyz|ru|io|ly)\b)/i;
const clean = (v, max) => str(String(v ?? '').replace(/[\u0000-\u0009\u000B-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, ' ').replace(/\n{3,}/g, '\n\n'), max);
const publicComment = (m) => ({ id: m.id, name: m.name, message: m.message, createdAt: m.createdAt });
const publicWrap = (msg, fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  console.error(msg, e.message);
  res.status(500).json({ error: msg });
});

app.get('/api/comments', publicWrap('No pudimos cargar los comentarios.', async (req, res) => {
  const offset = Math.min(Math.max(0, Math.floor(Number(req.query.offset)) || 0), 100000);
  const db = await loadDb();
  res.setHeader('Cache-Control', 'no-cache');
  if (!db.config.blocks.feedback) return res.json({ comments: [], hasMore: false });
  const rows = await store.fbList({ type: 'comment', status: 'published' }, offset, PAGE + 1);
  res.json({ comments: rows.slice(0, PAGE).map(publicComment), hasMore: rows.length > PAGE });
}));

app.post('/api/feedback', publicWrap('No pudimos enviar tu mensaje. Probá de nuevo en un rato.', async (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ ok: true, status: 'pending' }); // campo trampa: solo lo completan los bots
  const type = b.type;
  if (type !== 'comment' && type !== 'suggestion') return res.status(400).json({ error: 'Tipo inválido' });
  const name = clean(b.name, 40).replace(/\s+/g, ' ');
  const message = clean(b.message, 500);
  if (type === 'comment' && name.length < 2) return res.status(400).json({ error: 'Decinos tu nombre.' });
  if (message.length < 3) return res.status(400).json({ error: 'Escribí un mensaje un poco más largo.' });
  if (type === 'comment' && LINK.test(name + ' ' + message)) return res.status(400).json({ error: 'Los comentarios no pueden incluir links.' });

  const db = await loadDb();
  if (!db.config.blocks.feedback) return res.status(403).json({ error: 'Esta sección está desactivada.' });

  const from = sign('ip:' + req.ip).slice(0, 16); // no se guarda la IP, solo una huella
  const recent = await store.fbList({ since: new Date(Date.now() - WINDOW_MS).toISOString() }, 0, MAX_TOTAL);
  const mine = recent.filter((m) => m.from === from);
  if (mine.some((m) => m.type === type && m.message === message)) return res.status(409).json({ error: 'Ese mensaje ya lo recibimos.' });
  if (mine.length >= MAX_PER_IP || recent.length >= MAX_TOTAL) return res.status(429).json({ error: 'Llegaron muchos mensajes seguidos. Probá en unos minutos.' });

  const status = type === 'suggestion' ? 'new' : db.config.moderation ? 'pending' : 'published';
  const msg = {
    id: 'fb_' + crypto.randomUUID(), type, status, name, message,
    contact: type === 'suggestion' ? clean(b.contact, 80) : '',
    createdAt: new Date().toISOString(), from,
  };
  await store.fbInsert(msg);
  res.json({ ok: true, status, comment: status === 'published' ? publicComment(msg) : null });
}));

// ---------- API admin ----------
const admin = express.Router();
admin.use(requireAdmin);

admin.get('/db', wrap(async (req, res) => res.json(await loadDb())));

admin.put('/settings', wrap(async (req, res) => {
  const db = await loadDb();
  const b = req.body || {};
  db.settings = {
    name: str(b.name, 80) || db.settings.name,
    tagline: str(b.tagline, 160),
    whatsapp: str(b.whatsapp, 20).replace(/\D/g, ''),
    phoneDisplay: str(b.phoneDisplay, 30),
    instagram: str(b.instagram, 40).replace(/^@/, ''),
    address: str(b.address, 160),
    mapsUrl: str(b.mapsUrl, 500),
    hours: str(b.hours, 200),
    hoursWeekend: str(b.hoursWeekend, 200),
  };
  await store.save(db);
  res.json(db.settings);
}));

// Comentarios y sugerencias
const STATUSES = { comment: ['published', 'pending', 'hidden'], suggestion: ['new', 'read', 'done'] };
admin.get('/feedback', wrap(async (req, res) => {
  const [comments, suggestions] = await Promise.all([
    store.fbList({ type: 'comment' }, 0, 500),
    store.fbList({ type: 'suggestion' }, 0, 500),
  ]);
  const strip = ({ from, ...m }) => m;
  res.json({ comments: comments.map(strip), suggestions: suggestions.map(strip) });
}));
admin.put('/feedback/:id', wrap(async (req, res) => {
  const m = await store.fbGet(req.params.id);
  if (!m) return res.status(404).json({ error: 'No existe' });
  const status = req.body && req.body.status;
  if (!STATUSES[m.type].includes(status)) return res.status(400).json({ error: 'Estado inválido' });
  m.status = status;
  await store.fbUpdate(m);
  res.json({ ok: true });
}));
admin.delete('/feedback/:id', wrap(async (req, res) => {
  if (!/^fb_[0-9a-f-]{36}$/.test(req.params.id)) return res.status(400).json({ error: 'Id inválido' });
  await store.fbRemove(req.params.id);
  res.json({ ok: true });
}));

// Textos y bloques de la página
admin.get('/texts', wrap(async (req, res) => {
  const db = await loadDb();
  res.json({ schema: texts.schema, values: texts.merge(db.texts) });
}));
admin.put('/texts', wrap(async (req, res) => {
  const db = await loadDb();
  for (const [key, value] of Object.entries((req.body && req.body.values) || {})) {
    if (!Object.prototype.hasOwnProperty.call(texts.FIELDS, key)) continue;
    const f = texts.FIELDS[key];
    const v = str(String(value ?? '').replace(/\r/g, ''), f.max);
    if (v === f.def || (!v && f.req)) delete db.texts[key]; // vuelve al original
    else db.texts[key] = v;
  }
  await store.save(db);
  res.json({ values: texts.merge(db.texts) });
}));
admin.put('/config', wrap(async (req, res) => {
  const db = await loadDb();
  const b = req.body || {};
  if (b.moderation !== undefined) db.config.moderation = !!b.moderation;
  BLOCKS.forEach((k) => { if (b.blocks && b.blocks[k] !== undefined) db.config.blocks[k] = !!b.blocks[k]; });
  await store.save(db);
  res.json(db.config);
}));

// Grupos de la carta (BEBIDAS, PARA COMER…): renombrar afecta a todas sus secciones
admin.put('/groups', wrap(async (req, res) => {
  const db = await loadDb();
  const from = str(req.body && req.body.from, 40);
  const to = str(req.body && req.body.to, 40);
  if (!to) return res.status(400).json({ error: 'Falta el nombre' });
  const list = db.categories.filter((c) => c.group === from);
  if (!list.length) return res.status(404).json({ error: 'No existe ese grupo' });
  list.forEach((c) => { c.group = to; });
  await store.save(db);
  res.json({ ok: true });
}));

// Orden: reciben la lista de ids en el orden nuevo
const sameIds = (ids, list) => Array.isArray(ids) && ids.length === list.length && new Set(ids).size === ids.length && list.every((x) => ids.includes(x.id));
admin.put('/order/categories', wrap(async (req, res) => {
  const db = await loadDb();
  const ids = req.body && req.body.ids;
  if (!sameIds(ids, db.categories)) return res.status(409).json({ error: 'La carta cambió. Recargá la página.' });
  db.categories.forEach((c) => { c.order = ids.indexOf(c.id) + 1; });
  await store.save(db);
  res.json({ ok: true });
}));
admin.put('/order/items', wrap(async (req, res) => {
  const db = await loadDb();
  const { ids, categoryId } = req.body || {};
  const list = db.items.filter((i) => i.categoryId === categoryId);
  if (!sameIds(ids, list)) return res.status(409).json({ error: 'La carta cambió. Recargá la página.' });
  const sorted = ids.map((id) => list.find((i) => i.id === id));
  let n = 0;
  db.items = db.items.map((i) => (i.categoryId === categoryId ? sorted[n++] : i));
  await store.save(db);
  res.json({ ok: true });
}));

// Secciones de la carta
admin.post('/categories', wrap(async (req, res) => {
  const db = await loadDb();
  const name = str(req.body && req.body.name, 60);
  if (!name) return res.status(400).json({ error: 'Falta el nombre' });
  const order = Math.max(0, ...db.categories.map((c) => c.order)) + 1;
  const c = {
    id: crypto.randomUUID(), group: str(req.body.group, 40) || 'Carta', name,
    mainLabel: '', altLabel: '', note: '', order,
  };
  db.categories.push(c);
  await store.save(db);
  res.json(c);
}));
admin.put('/categories/:id', wrap(async (req, res) => {
  const db = await loadDb();
  const c = db.categories.find((x) => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: 'No existe' });
  const b = req.body || {};
  if (b.name !== undefined) c.name = str(b.name, 60) || c.name;
  if (b.group !== undefined) c.group = str(b.group, 40) || c.group;
  if (b.mainLabel !== undefined) c.mainLabel = str(b.mainLabel, 20);
  if (b.altLabel !== undefined) c.altLabel = str(b.altLabel, 20);
  if (b.note !== undefined) c.note = str(b.note, 400);
  if (b.order !== undefined) c.order = money(b.order);
  if (b.hidden !== undefined) c.hidden = !!b.hidden;
  await store.save(db);
  res.json(c);
}));
admin.delete('/categories/:id', wrap(async (req, res) => {
  const db = await loadDb();
  db.categories = db.categories.filter((x) => x.id !== req.params.id);
  db.items = db.items.filter((x) => x.categoryId !== req.params.id);
  await store.save(db);
  res.json({ ok: true });
}));

// Productos
admin.post('/items', wrap(async (req, res) => {
  const db = await loadDb();
  const b = req.body || {};
  if (!db.categories.some((c) => c.id === b.categoryId)) return res.status(400).json({ error: 'Sección inválida' });
  const name = str(b.name, 80);
  if (!name) return res.status(400).json({ error: 'Falta el nombre' });
  const item = {
    id: crypto.randomUUID(), categoryId: b.categoryId, name,
    description: str(b.description, 200), price: money(b.price), priceAlt: moneyOrNull(b.priceAlt),
    available: b.available !== false, tag: str(b.tag, 30),
  };
  db.items.push(item);
  await store.save(db);
  res.json(item);
}));
admin.put('/items/:id', wrap(async (req, res) => {
  const db = await loadDb();
  const it = db.items.find((x) => x.id === req.params.id);
  if (!it) return res.status(404).json({ error: 'No existe' });
  const b = req.body || {};
  if (b.name !== undefined) it.name = str(b.name, 80) || it.name;
  if (b.description !== undefined) it.description = str(b.description, 200);
  if (b.price !== undefined) it.price = money(b.price);
  if (b.priceAlt !== undefined) it.priceAlt = moneyOrNull(b.priceAlt);
  if (b.available !== undefined) it.available = !!b.available;
  if (b.tag !== undefined) it.tag = str(b.tag, 30);
  if (b.categoryId !== undefined && b.categoryId !== it.categoryId) {
    if (!db.categories.some((c) => c.id === b.categoryId)) return res.status(400).json({ error: 'Sección inválida' });
    it.categoryId = b.categoryId;
    db.items = [...db.items.filter((x) => x !== it), it]; // queda al final de la sección nueva
  }
  await store.save(db);
  res.json(it);
}));
admin.delete('/items/:id', wrap(async (req, res) => {
  const db = await loadDb();
  db.items = db.items.filter((x) => x.id !== req.params.id);
  await store.save(db);
  res.json({ ok: true });
}));

// Eventos
function readEvent(b) {
  const title = str(b.title, 90);
  const date = str(b.date, 10);
  const time = str(b.time, 5);
  if (!title) return { error: 'Falta el título' };
  if (!isDate(date)) return { error: 'Fecha inválida' };
  if (!isTime(time)) return { error: 'Hora inválida' };
  const count = (v) => { const n = Math.floor(Number(v)); return v === '' || v == null || !Number.isFinite(n) || n < 0 ? null : Math.min(n, 100000); };
  const capacity = count(b.capacity);
  const reserved = count(b.reserved) || 0;
  return { value: { title, date, time, description: str(b.description, 400), capacity, reserved } };
}
admin.post('/events', wrap(async (req, res) => {
  const db = await loadDb();
  const r = readEvent(req.body || {});
  if (r.error) return res.status(400).json({ error: r.error });
  const ev = { id: crypto.randomUUID(), ...r.value, storyUrl: '' };
  db.events.push(ev);
  await store.save(db);
  res.json(ev);
}));
admin.put('/events/:id', wrap(async (req, res) => {
  const db = await loadDb();
  const ev = db.events.find((x) => x.id === req.params.id);
  if (!ev) return res.status(404).json({ error: 'No existe' });
  const r = readEvent({ ...ev, ...(req.body || {}) });
  if (r.error) return res.status(400).json({ error: r.error });
  Object.assign(ev, r.value);
  await store.save(db);
  res.json(ev);
}));
admin.delete('/events/:id', wrap(async (req, res) => {
  const db = await loadDb();
  db.events = db.events.filter((x) => x.id !== req.params.id);
  await store.save(db);
  res.json({ ok: true });
}));

// ---------- Historias de Instagram ----------
const imageHosting = () => store.useSupabase || /^https:\/\//.test(PUBLIC_URL);
const igConfigured = () => !!(IG_USER_ID && IG_ACCESS_TOKEN && imageHosting());

admin.get('/instagram-status', (req, res) => {
  res.json({
    configured: igConfigured(),
    missing: [
      !IG_USER_ID && 'IG_USER_ID',
      !IG_ACCESS_TOKEN && 'IG_ACCESS_TOKEN',
      !imageHosting() && 'SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (o PUBLIC_URL con https)',
    ].filter(Boolean),
  });
});

async function graph(pathname, params, method = 'POST') {
  const body = new URLSearchParams({ ...params, access_token: IG_ACCESS_TOKEN });
  const url = method === 'GET' ? `${GRAPH}${pathname}?${body}` : `${GRAPH}${pathname}`;
  const r = await fetch(url, method === 'GET' ? {} : { method, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error((j.error && j.error.message) || `Instagram respondió ${r.status}`);
  return j;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function publishStory(imageUrl) {
  const container = await graph(`/${IG_USER_ID}/media`, { image_url: imageUrl, media_type: 'STORIES' });
  for (let i = 0; i < 10; i++) {
    const s = await graph(`/${container.id}`, { fields: 'status_code' }, 'GET');
    if (s.status_code === 'FINISHED') break;
    if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error('Instagram no pudo procesar la imagen');
    await sleep(1500);
  }
  return graph(`/${IG_USER_ID}/media_publish`, { creation_id: container.id });
}

admin.post('/events/:id/story', wrap(async (req, res) => {
  const db = await loadDb();
  const ev = db.events.find((x) => x.id === req.params.id);
  if (!ev) return res.status(404).json({ error: 'No existe el evento' });

  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec((req.body && req.body.image) || '');
  if (!m) return res.status(400).json({ error: 'Imagen inválida' });
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length < 1000 || buf.length > 3.5 * 1024 * 1024) return res.status(400).json({ error: 'Tamaño de imagen inválido' });

  const url = await store.saveStory(buf, `story-${ev.id.slice(0, 8)}-${Date.now()}.png`);
  ev.storyUrl = url;
  await store.save(db);

  if (!req.body.publish) return res.json({ saved: url, published: false });
  const abs = /^https:\/\//.test(url) ? url : PUBLIC_URL ? PUBLIC_URL + url : '';
  if (!igConfigured() || !abs.startsWith('https://')) {
    return res.status(400).json({ saved: url, published: false, error: 'Instagram todavía no está conectado (faltan variables de entorno).' });
  }
  try {
    const r = await publishStory(abs);
    res.json({ saved: url, published: true, mediaId: r.id });
  } catch (e) {
    res.status(502).json({ saved: url, published: false, error: e.message });
  }
}));

app.use('/api/admin', admin);
app.use('/api', (req, res) => res.status(404).json({ error: 'Ruta inexistente' }));

// ---------- Estáticos (solo en local; en Vercel los sirve la CDN) ----------
if (!store.onVercel) {
  app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'admin.html')));
  app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));
}

module.exports = app;
module.exports.LOGIN_DISABLED = LOGIN_DISABLED;
