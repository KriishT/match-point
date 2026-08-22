// Tiny JSON-file datastore. Atomic writes, in-memory cache, zero native deps.
// Good enough for a hackathon demo; swap for Postgres without touching callers.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

const EMPTY = {
  shelters: [],
  adopters: [],
  dogs: [],
  swipes: [],
  chats: [],
  requests: [],
  sessions: [],
  audit: [],
};

let cache = null;
let writeTimer = null;

function ensureDirs() {
  for (const d of [DATA_DIR, UPLOAD_DIR]) {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  }
}

function load() {
  if (cache) return cache;
  ensureDirs();
  if (fs.existsSync(DB_PATH)) {
    try {
      const raw = fs.readFileSync(DB_PATH, 'utf8');
      cache = { ...structuredClone(EMPTY), ...JSON.parse(raw) };
    } catch (err) {
      // Corrupt DB should not brick the demo: back it up and start clean.
      const backup = `${DB_PATH}.corrupt-${Date.now()}`;
      try { fs.renameSync(DB_PATH, backup); } catch { /* best effort */ }
      console.error(`[store] db.json unreadable (${err.message}); moved to ${backup}, starting fresh`);
      cache = structuredClone(EMPTY);
    }
  } else {
    cache = structuredClone(EMPTY);
  }
  return cache;
}

function flush() {
  if (!cache) return;
  ensureDirs();
  const tmp = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), 'utf8');
  fs.renameSync(tmp, DB_PATH); // atomic on same volume
}

// Debounced persistence so a burst of writes (bulk dog insert) costs one fsync.
function save() {
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = setTimeout(() => { writeTimer = null; flush(); }, 40);
}

export const db = {
  get data() { return load(); },
  save,
  flushNow() { if (writeTimer) { clearTimeout(writeTimer); writeTimer = null; } flush(); },
  reset() { cache = structuredClone(EMPTY); flush(); },
  paths: { DATA_DIR, DB_PATH, UPLOAD_DIR },
};

export function uid(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function nowIso() {
  return new Date().toISOString();
}

// --- password hashing (scrypt, no native deps) ---
export function hashPassword(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(plain), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(plain, stored) {
  if (typeof stored !== 'string' || !stored.includes(':')) return false;
  const [salt, expected] = stored.split(':');
  const derived = crypto.scryptSync(String(plain), salt, 64).toString('hex');
  const a = Buffer.from(derived, 'hex');
  const b = Buffer.from(expected, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function logAudit(kind, detail) {
  db.data.audit.push({ id: uid('aud'), kind, detail, at: nowIso() });
  if (db.data.audit.length > 500) db.data.audit.splice(0, db.data.audit.length - 500);
  db.save();
}
