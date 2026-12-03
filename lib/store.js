'use strict';
// Almacenamiento de datos e imágenes de historias.
//  - Con SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY: tabla `site_data` (una fila con todo el JSON)
//    y bucket público `stories`. Es lo que hay que usar en Vercel (no tiene disco persistente).
//  - Sin eso: archivo data/db.json (sirve para correrlo en tu compu).
const fs = require('fs');
const path = require('path');
const seed = require('./seed');

const SB_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';
const useSupabase = !!(SB_URL && SB_KEY);
const onVercel = !!process.env.VERCEL;
const persistent = useSupabase || !onVercel;

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const STORIES_DIR = path.join(__dirname, '..', 'public', 'stories');
const BUCKET = 'stories';
const FB_FILE = path.join(DATA_DIR, 'feedback.json');

const NO_DISK = 'Este servidor no puede guardar datos: falta conectar Supabase (ver README).';

async function sb(pathname, opts = {}) {
  const headers = { apikey: SB_KEY, ...(opts.headers || {}) };
  // Las claves nuevas (sb_secret_...) no son JWT: van solo en `apikey`.
  if (!SB_KEY.startsWith('sb_')) headers.Authorization = `Bearer ${SB_KEY}`;
  const r = await fetch(SB_URL + pathname, { ...opts, headers });
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    throw new Error(`Supabase ${r.status}: ${t.slice(0, 200)}`);
  }
  return r;
}

async function load() {
  if (useSupabase) {
    const r = await sb('/rest/v1/site_data?id=eq.main&select=data');
    const rows = await r.json();
    if (rows[0] && rows[0].data) return rows[0].data;
    const db = seed();
    await save(db); // primera vez: guarda la carta inicial
    return db;
  }
  if (fs.existsSync(DB_FILE)) return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  return seed();
}

async function save(db) {
  if (useSupabase) {
    await sb('/rest/v1/site_data', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ id: 'main', data: db, updated_at: new Date().toISOString() }),
    });
    return;
  }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_FILE);
  } catch (e) {
    throw new Error(NO_DISK);
  }
}

// ---------- Comentarios y sugerencias ----------
// Cada mensaje es una fila propia (id 'fb_...') en la misma tabla `site_data`. Así dos clientes que
// escriben a la vez, o el panel guardando la carta, nunca se pisan entre sí.
const FB = '/rest/v1/site_data';
const readLocal = () => (fs.existsSync(FB_FILE) ? JSON.parse(fs.readFileSync(FB_FILE, 'utf8')) : []);
function writeLocal(list) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FB_FILE + '.tmp', JSON.stringify(list, null, 2));
    fs.renameSync(FB_FILE + '.tmp', FB_FILE);
  } catch (e) {
    throw new Error(NO_DISK);
  }
}
function fbQuery({ type, status, since }) {
  const q = new URLSearchParams({ id: 'like.fb_*' });
  if (type) q.set('data->>type', 'eq.' + type);
  if (status) q.set('data->>status', 'eq.' + status);
  if (since) q.set('updated_at', 'gte.' + since); // updated_at = fecha de envío (no cambia al moderar)
  return q;
}
const fbMatch = ({ type, status, since }) => (m) =>
  (!type || m.type === type) && (!status || m.status === status) && (!since || m.createdAt >= since);

// Más nuevos primero.
async function fbList(filter = {}, offset = 0, limit = 200) {
  if (useSupabase) {
    const q = fbQuery(filter);
    q.set('select', 'data');
    q.set('order', 'updated_at.desc,id.desc');
    q.set('offset', offset);
    q.set('limit', limit);
    const r = await sb(`${FB}?${q}`);
    return (await r.json()).map((x) => x.data);
  }
  return readLocal().filter(fbMatch(filter))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    .slice(offset, offset + limit);
}
async function fbGet(id) {
  if (useSupabase) {
    const r = await sb(`${FB}?${new URLSearchParams({ id: 'eq.' + id, select: 'data' })}`);
    const rows = await r.json();
    return rows[0] ? rows[0].data : null;
  }
  return readLocal().find((m) => m.id === id) || null;
}
async function fbInsert(msg) {
  if (useSupabase) {
    await sb(FB, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ id: msg.id, data: msg, updated_at: msg.createdAt }),
    });
    return;
  }
  writeLocal([...readLocal(), msg]);
}
async function fbUpdate(msg) {
  if (useSupabase) {
    await sb(`${FB}?${new URLSearchParams({ id: 'eq.' + msg.id })}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ data: msg }),
    });
    return;
  }
  writeLocal(readLocal().map((m) => (m.id === msg.id ? msg : m)));
}
async function fbRemove(id) {
  if (useSupabase) {
    await sb(`${FB}?${new URLSearchParams({ id: 'eq.' + id })}`, { method: 'DELETE' });
    return;
  }
  writeLocal(readLocal().filter((m) => m.id !== id));
}

// Devuelve la URL de la imagen (absoluta si está en Supabase, relativa si es archivo local).
async function saveStory(buf, name) {
  if (useSupabase) {
    await sb(`/storage/v1/object/${BUCKET}/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png', 'x-upsert': 'true' },
      body: buf,
    });
    return `${SB_URL}/storage/v1/object/public/${BUCKET}/${name}`;
  }
  try {
    fs.mkdirSync(STORIES_DIR, { recursive: true });
    fs.writeFileSync(path.join(STORIES_DIR, name), buf);
  } catch (e) {
    throw new Error(NO_DISK);
  }
  return `/stories/${name}`;
}

module.exports = { load, save, saveStory, fbList, fbGet, fbInsert, fbUpdate, fbRemove, seed, useSupabase, persistent, onVercel };
