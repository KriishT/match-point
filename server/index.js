import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';

import { loadEnv, ROOT_DIR } from './lib/env.js';
import { db, uid, nowIso, hashPassword, verifyPassword, logAudit } from './lib/store.js';
import { extractProfile, TAG_META, TAG_KEYS, UNKNOWN, buildSummary } from './lib/extract.js';
import { scoreMatch, scoreDeck } from './lib/scoring.js';
import { openingMessages, replyTo, summariseChat } from './lib/chat.js';
import { parseRoster, buildTemplateCsv } from './lib/ingest.js';
import * as rosterSync from './lib/rosterSync.js';
import * as arcade from './lib/arcade.js';
import { seed } from './lib/seed.js';

loadEnv();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 5174);
const app = express();

app.use(express.json({ limit: '2mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = /\.(csv|xlsx|xls)$/i.test(file.originalname || '');
    cb(ok ? null : new Error('Upload a .csv or .xlsx roster export.'), ok);
  },
});

// --- helpers --------------------------------------------------------------

const send = (res, status, body) => res.status(status).json(body);
const bad = (res, message, details) => send(res, 400, { error: message, details });

function findShelter(id) { return db.data.shelters.find((s) => s.id === id); }
function findAdopter(id) { return db.data.adopters.find((a) => a.id === id); }
function findDog(id) { return db.data.dogs.find((d) => d.id === id); }

function publicDog(dog) {
  const { shelter_id, edits, ...rest } = dog;
  const shelter = findShelter(shelter_id);
  return { ...rest, shelter: shelter ? { id: shelter.id, name: shelter.name, address: shelter.address, phone: shelter.phone } : null };
}

function publicAdopter(a) {
  if (!a) return null;
  const { password_hash, ...rest } = a;
  return rest;
}

// --- sessions -------------------------------------------------------------

function createSession(role, userId) {
  const token = crypto.randomBytes(24).toString('hex');
  db.data.sessions.push({ token, role, user_id: userId, created_at: nowIso() });
  // Keep the session table from growing without bound in a long demo.
  if (db.data.sessions.length > 200) db.data.sessions.splice(0, db.data.sessions.length - 200);
  db.save();
  return token;
}

function sessionFrom(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return null;
  return db.data.sessions.find((s) => s.token === token) || null;
}

function requireAdopter(req, res, next) {
  const s = sessionFrom(req);
  if (!s || s.role !== 'adopter') return send(res, 401, { error: 'Sign in as an adopter to do that.' });
  const a = findAdopter(s.user_id);
  if (!a) return send(res, 401, { error: 'Your account no longer exists. Sign in again.' });
  req.adopter = a;
  next();
}

function requireShelter(req, res, next) {
  const s = sessionFrom(req);
  if (!s || s.role !== 'shelter') return send(res, 401, { error: 'Sign in as shelter staff to do that.' });
  const sh = findShelter(s.user_id);
  if (!sh) return send(res, 401, { error: 'That shelter account no longer exists. Sign in again.' });
  req.shelter = sh;
  next();
}

// --- validation -----------------------------------------------------------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateProfile(body, { partial = false } = {}) {
  const errors = {};
  const out = {};

  const need = (field) => !partial || body[field] !== undefined;

  if (need('name')) {
    const name = String(body.name || '').trim();
    if (!name) errors.name = 'Tell us your name.';
    else if (name.length > 80) errors.name = 'That name is too long.';
    else out.name = name;
  }

  if (need('housing')) {
    if (!['house', 'apartment'].includes(body.housing)) errors.housing = 'Choose house or apartment.';
    else out.housing = body.housing;
  }

  if (need('yard')) out.yard = Boolean(body.yard);

  if (need('floor')) {
    const housing = out.housing ?? body.housing;
    if (housing === 'apartment') {
      const floor = Number(body.floor);
      if (!Number.isFinite(floor) || floor < 0 || floor > 100) errors.floor = 'Enter your floor number (0 for ground).';
      else out.floor = floor;
    } else {
      out.floor = null;
    }
  }

  if (need('hours_away')) {
    const hours = Number(body.hours_away);
    if (!Number.isFinite(hours) || hours < 0 || hours > 24) errors.hours_away = 'Enter hours away between 0 and 24.';
    else out.hours_away = hours;
  }

  if (need('experience')) {
    if (!['first_time', 'some', 'experienced'].includes(body.experience)) errors.experience = 'Choose your experience level.';
    else out.experience = body.experience;
  }

  if (need('activity')) {
    if (!['low', 'moderate', 'high'].includes(body.activity)) errors.activity = 'Choose an activity level.';
    else out.activity = body.activity;
  }

  if (need('pets')) {
    const pets = Array.isArray(body.pets) ? body.pets : [];
    const clean = [];
    for (const [i, p] of pets.entries()) {
      const species = String(p?.species || '').toLowerCase().trim();
      if (!['cat', 'dog', 'other'].includes(species)) { errors[`pets.${i}`] = 'Pick cat, dog or other.'; continue; }
      clean.push({ species, note: String(p?.note || '').trim().slice(0, 300) });
    }
    if (clean.length > 12) errors.pets = 'That is a lot of pets — cap it at 12 for now.';
    else out.pets = clean;
  }

  if (need('kids') || need('has_kids')) {
    const kidsRaw = Array.isArray(body.kids) ? body.kids : [];
    const kids = [];
    for (const [i, k] of kidsRaw.entries()) {
      if (k?.age === '' || k?.age === null || k?.age === undefined) { kids.push({ age: null }); continue; }
      const age = Number(k.age);
      if (!Number.isFinite(age) || age < 0 || age > 25) { errors[`kids.${i}`] = 'Enter an age between 0 and 25, or leave it blank.'; continue; }
      kids.push({ age });
    }
    out.kids = kids;
    out.has_kids = body.has_kids !== undefined ? Boolean(body.has_kids) : kids.length > 0;
    if (out.has_kids === false) out.kids = [];
  }

  if (need('dealbreakers')) {
    const d = String(body.dealbreakers || '').trim();
    if (d.length > 500) errors.dealbreakers = 'Keep dealbreakers under 500 characters.';
    else out.dealbreakers = d;
  }

  return { out, errors, ok: Object.keys(errors).length === 0 };
}

// --- auth routes ----------------------------------------------------------

app.post('/api/auth/adopter/signup', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const errors = {};

  if (!EMAIL_RE.test(email)) errors.email = 'Enter a valid email address.';
  if (password.length < 8) errors.password = 'Use at least 8 characters.';
  if (db.data.adopters.some((a) => a.email === email)) errors.email = 'An account with that email already exists.';

  const { out, errors: profileErrors, ok } = validateProfile(req.body);
  Object.assign(errors, profileErrors);

  if (Object.keys(errors).length) return send(res, 400, { error: 'Please fix the highlighted fields.', fields: errors });

  const adopter = {
    id: uid('adp'),
    email,
    password_hash: hashPassword(password),
    ...out,
    created_at: nowIso(),
  };
  db.data.adopters.push(adopter);
  db.save();
  logAudit('adopter_signup', { adopter: adopter.id });

  const token = createSession('adopter', adopter.id);
  send(res, 201, { token, role: 'adopter', profile: publicAdopter(adopter) });
});

app.post('/api/auth/adopter/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const adopter = db.data.adopters.find((a) => a.email === email);
  if (!adopter || !verifyPassword(password, adopter.password_hash)) {
    return send(res, 401, { error: 'That email and password do not match an account.' });
  }
  const token = createSession('adopter', adopter.id);
  send(res, 200, { token, role: 'adopter', profile: publicAdopter(adopter) });
});

app.post('/api/auth/shelter/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const shelter = db.data.shelters.find((s) => s.email === email);
  if (!shelter || !verifyPassword(password, shelter.password_hash)) {
    return send(res, 401, { error: 'That email and password do not match a shelter account.' });
  }
  const token = createSession('shelter', shelter.id);
  const { password_hash, ...safe } = shelter;
  send(res, 200, { token, role: 'shelter', shelter: safe });
});

app.post('/api/auth/logout', (req, res) => {
  const s = sessionFrom(req);
  if (s) {
    const i = db.data.sessions.indexOf(s);
    if (i >= 0) db.data.sessions.splice(i, 1);
    db.save();
  }
  send(res, 200, { ok: true });
});

app.get('/api/auth/me', (req, res) => {
  const s = sessionFrom(req);
  if (!s) return send(res, 200, { role: null });
  if (s.role === 'adopter') {
    const a = findAdopter(s.user_id);
    return send(res, 200, a ? { role: 'adopter', profile: publicAdopter(a) } : { role: null });
  }
  const sh = findShelter(s.user_id);
  if (!sh) return send(res, 200, { role: null });
  const { password_hash, ...safe } = sh;
  send(res, 200, { role: 'shelter', shelter: safe });
});

// --- adopter profile ------------------------------------------------------

app.get('/api/adopter/profile', requireAdopter, (req, res) => {
  send(res, 200, { profile: publicAdopter(req.adopter) });
});

app.put('/api/adopter/profile', requireAdopter, (req, res) => {
  const { out, errors, ok } = validateProfile(req.body, { partial: true });
  if (!ok) return send(res, 400, { error: 'Please fix the highlighted fields.', fields: errors });
  Object.assign(req.adopter, out, { updated_at: nowIso() });
  db.save();
  send(res, 200, { profile: publicAdopter(req.adopter) });
});

// --- deck / swiping -------------------------------------------------------

const LOW_MATCH_THRESHOLD = 50;

app.get('/api/deck', requireAdopter, (req, res) => {
  const adopter = req.adopter;
  const swiped = new Set(db.data.swipes.filter((s) => s.adopter_id === adopter.id).map((s) => s.dog_id));
  // A dog you have already asked to meet is a decision you have made. Leaving
  // it in the deck means landing on it again with no hint you have acted --
  // it belongs in My Requests, not back in the pile.
  const requested = new Set(db.data.requests.filter((r) => r.adopter_id === adopter.id).map((r) => r.dog_id));
  const live = db.data.dogs.filter((d) => d.status === 'live');
  const remaining = live.filter((d) => !swiped.has(d.id) && !requested.has(d.id));

  const scored = scoreDeck(adopter, remaining).map(({ dog, match }) => ({ dog: publicDog(dog), match }));

  const allScored = scoreDeck(adopter, live);
  const best = allScored.length ? allScored[0].match.score : 0;

  send(res, 200, {
    cards: scored,
    exhausted: remaining.length === 0,
    totalLive: live.length,
    swipedCount: swiped.size,
    bestScore: best,
    lowMatchWarning: live.length > 0 && best < LOW_MATCH_THRESHOLD,
    emptyShelter: live.length === 0,
  });
});

app.post('/api/swipe', requireAdopter, (req, res) => {
  const dogId = String(req.body?.dog_id || '');
  const direction = req.body?.direction === 'right' ? 'right' : 'left';
  const dog = findDog(dogId);
  if (!dog) return send(res, 404, { error: 'That dog is no longer listed.' });
  if (dog.status !== 'live') return bad(res, 'That listing is not live yet.');

  const existing = db.data.swipes.find((s) => s.adopter_id === req.adopter.id && s.dog_id === dogId);
  if (existing) {
    // Duplicate swipe: idempotent, and we say so rather than silently double-recording.
    return send(res, 200, { ok: true, duplicate: true, swipe: existing, message: `You already swiped on ${dog.name}.` });
  }

  const swipe = { id: uid('swp'), adopter_id: req.adopter.id, dog_id: dogId, direction, at: nowIso() };
  db.data.swipes.push(swipe);
  db.save();
  send(res, 201, { ok: true, duplicate: false, swipe });
});

app.get('/api/dogs/:id', requireAdopter, (req, res) => {
  const dog = findDog(req.params.id);
  if (!dog) return send(res, 404, { error: 'Dog not found.' });
  send(res, 200, { dog: publicDog(dog), match: scoreMatch(req.adopter, dog) });
});

// --- chat -----------------------------------------------------------------

function getOrCreateChat(adopterId, dogId) {
  let chat = db.data.chats.find((c) => c.adopter_id === adopterId && c.dog_id === dogId);
  if (chat) return { chat, created: false };
  chat = {
    id: uid('cht'),
    adopter_id: adopterId,
    dog_id: dogId,
    messages: [],
    topicsCovered: [],
    askedShelter: [],
    created_at: nowIso(),
  };
  db.data.chats.push(chat);
  return { chat, created: true };
}

app.post('/api/chat/:dogId/open', requireAdopter, (req, res) => {
  const dog = findDog(req.params.dogId);
  if (!dog) return send(res, 404, { error: 'Dog not found.' });

  const match = scoreMatch(req.adopter, dog);
  const { chat, created } = getOrCreateChat(req.adopter.id, dog.id);

  if (created || chat.messages.length === 0) {
    chat.messages.push(...openingMessages(req.adopter, dog, match));
    db.save();
  }

  send(res, 200, { chat, dog: publicDog(dog), match });
});

app.get('/api/chat/:dogId', requireAdopter, (req, res) => {
  const dog = findDog(req.params.dogId);
  if (!dog) return send(res, 404, { error: 'Dog not found.' });
  const chat = db.data.chats.find((c) => c.adopter_id === req.adopter.id && c.dog_id === dog.id);
  send(res, 200, { chat: chat || null, dog: publicDog(dog), match: scoreMatch(req.adopter, dog) });
});

app.post('/api/chat/:dogId/message', requireAdopter, (req, res) => {
  const text = String(req.body?.text || '').trim();
  if (!text) return bad(res, 'Type a question first.');
  if (text.length > 1000) return bad(res, 'Keep questions under 1000 characters.');

  const dog = findDog(req.params.dogId);
  if (!dog) return send(res, 404, { error: 'Dog not found.' });

  const match = scoreMatch(req.adopter, dog);
  const { chat } = getOrCreateChat(req.adopter.id, dog.id);
  if (chat.messages.length === 0) chat.messages.push(...openingMessages(req.adopter, dog, match));

  chat.messages.push({ role: 'user', text, at: nowIso() });

  const reply = replyTo(req.adopter, dog, match, chat.messages, text);
  for (const m of reply.messages) chat.messages.push({ ...m, at: nowIso() });

  chat.topicsCovered = [...new Set([...(chat.topicsCovered || []), ...reply.topicsCovered])];
  chat.askedShelter = [...new Set([...(chat.askedShelter || []), ...reply.askedShelter])];
  db.save();

  send(res, 200, { chat, offerMeet: reply.offerMeet, match });
});

// --- meet-and-greet requests ---------------------------------------------

app.post('/api/requests', requireAdopter, (req, res) => {
  const dogId = String(req.body?.dog_id || '');
  const dog = findDog(dogId);
  if (!dog) return send(res, 404, { error: 'That dog is no longer listed.' });
  if (dog.status !== 'live') return bad(res, 'That listing is not live yet.');

  const existing = db.data.requests.find(
    (r) => r.adopter_id === req.adopter.id && r.dog_id === dogId && ['pending', 'approved'].includes(r.status),
  );
  if (existing) {
    return send(res, 200, { request: existing, duplicate: true, message: `You already have a ${existing.status} request for ${dog.name}.` });
  }

  const match = scoreMatch(req.adopter, dog);
  const chat = db.data.chats.find((c) => c.adopter_id === req.adopter.id && c.dog_id === dogId);

  const request = {
    id: uid('req'),
    adopter_id: req.adopter.id,
    dog_id: dogId,
    shelter_id: dog.shelter_id,
    status: 'pending',
    score: match.score,
    confidence: match.confidenceLabel,
    concerns: match.concerns.slice(0, 4).map((c) => c.text),
    chat_summary: summariseChat(chat, dog, match),
    note: String(req.body?.note || '').trim().slice(0, 500),
    created_at: nowIso(),
    decided_at: null,
    decision_note: '',
    integration: null,
  };
  db.data.requests.push(request);
  db.save();
  logAudit('request_created', { request: request.id, dog: dog.name });

  send(res, 201, { request, duplicate: false });
});

app.get('/api/requests', requireAdopter, (req, res) => {
  const rows = db.data.requests
    .filter((r) => r.adopter_id === req.adopter.id)
    .map((r) => {
      const dog = findDog(r.dog_id);
      const shelter = findShelter(r.shelter_id);
      return { ...r, dog: dog ? { id: dog.id, name: dog.name, photo: dog.photo, breed: dog.breed } : null, shelter: shelter ? { name: shelter.name, phone: shelter.phone, address: shelter.address } : null };
    })
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  send(res, 200, { requests: rows });
});

// --- shelter dashboard ----------------------------------------------------

app.get('/api/shelter/dashboard', requireShelter, (req, res) => {
  const dogs = db.data.dogs.filter((d) => d.shelter_id === req.shelter.id);
  const pending = db.data.requests.filter((r) => r.shelter_id === req.shelter.id && r.status === 'pending').length;

  send(res, 200, {
    shelter: { id: req.shelter.id, name: req.shelter.name, contact_email: req.shelter.contact_email, address: req.shelter.address, roster_sheet_id: req.shelter.roster_sheet_id },
    dogs: dogs.map((d) => ({
      ...publicDog(d),
      unknownCount: TAG_KEYS.filter((k) => d.tags?.[k]?.value === UNKNOWN).length,
      totalTags: TAG_KEYS.length,
      editCount: (d.edits || []).length,
    })),
    counts: {
      total: dogs.length,
      live: dogs.filter((d) => d.status === 'live').length,
      draft: dogs.filter((d) => d.status === 'draft').length,
      adopted: dogs.filter((d) => d.status === 'adopted').length,
      pendingRequests: pending,
    },
    empty: dogs.length === 0,
  });
});

app.post('/api/shelter/upload', requireShelter, (req, res) => {
  upload.single('roster')(req, res, (err) => {
    if (err) return bad(res, err.message || 'Upload failed.');
    if (!req.file) return bad(res, 'Attach a .csv or .xlsx roster file.');

    const parsed = parseRoster(req.file.buffer, req.file.originalname);
    if (!parsed.rows.length) {
      return send(res, 400, { error: 'No dogs could be imported.', parseErrors: parsed.errors, warnings: parsed.warnings });
    }

    const applied = rosterSync.applyParsedRoster(req.shelter.id, parsed);
    logAudit('roster_upload', { shelter: req.shelter.id, count: applied.imported });

    send(res, 201, {
      imported: applied.imported,
      dogs: applied.dogs.map((d) => {
        const full = findDog(d.id);
        return full ? { ...publicDog(full), _updated: d._updated } : d;
      }),
      skipped: applied.skipped,
      parseErrors: applied.parseErrors,
      warnings: applied.warnings,
      unmatchedHeaders: applied.unmatchedHeaders,
      totalRows: applied.totalRows,
    });
  });
});

app.get('/api/shelter/roster-sync', requireShelter, (_req, res) => {
  send(res, 200, rosterSync.getSyncStatus());
});

app.post('/api/shelter/roster-sync', requireShelter, async (req, res) => {
  const result = await rosterSync.syncRosterFromSheet({ shelterId: req.shelter.id });
  send(res, 200, result);
});

app.get('/api/shelter/dogs/:id', requireShelter, (req, res) => {
  const dog = findDog(req.params.id);
  if (!dog || dog.shelter_id !== req.shelter.id) return send(res, 404, { error: 'Dog not found.' });
  send(res, 200, { dog: { ...publicDog(dog), edits: dog.edits || [] }, tagMeta: TAG_META });
});

const VALID_BOOL = [true, false, UNKNOWN];
const VALID_ENERGY = ['low', 'moderate', 'high', UNKNOWN];

app.put('/api/shelter/dogs/:id', requireShelter, (req, res) => {
  const dog = findDog(req.params.id);
  if (!dog || dog.shelter_id !== req.shelter.id) return send(res, 404, { error: 'Dog not found.' });

  const fields = {};
  const incomingTags = req.body?.tags || {};

  for (const [key, value] of Object.entries(incomingTags)) {
    if (!TAG_KEYS.includes(key)) { fields[key] = 'Unknown tag.'; continue; }
    const meta = TAG_META[key];
    if (meta.type === 'enum') {
      if (!VALID_ENERGY.includes(value)) { fields[key] = 'Choose low, moderate, high or unknown.'; continue; }
    } else if (!VALID_BOOL.includes(value)) {
      fields[key] = 'Choose yes, no or unknown.';
      continue;
    }
    const before = dog.tags[key].value;
    if (before !== value) {
      dog.tags[key] = { ...dog.tags[key], value, editedByStaff: true, editedAt: nowIso() };
      (dog.edits ||= []).push({ field: key, from: before, to: value, at: nowIso(), by: req.shelter.contact_name || req.shelter.name });
    }
  }

  if (req.body?.medical_details !== undefined) {
    const details = Array.isArray(req.body.medical_details)
      ? req.body.medical_details.map((d) => String(d).trim()).filter(Boolean).slice(0, 12)
      : [];
    dog.tags.medical_flags = { ...dog.tags.medical_flags, details };
  }

  if (Object.keys(fields).length) return send(res, 400, { error: 'Some tag values were invalid.', fields });

  // Summary: either take the staff's wording, or regenerate from edited tags.
  if (req.body?.summary && typeof req.body.summary === 'object') {
    const health = String(req.body.summary.health ?? dog.summary.health).trim().slice(0, 1500);
    const behavior = String(req.body.summary.behavior ?? dog.summary.behavior).trim().slice(0, 1500);
    if (health !== dog.summary.health || behavior !== dog.summary.behavior) {
      (dog.edits ||= []).push({ field: 'summary', at: nowIso(), by: req.shelter.contact_name || req.shelter.name });
    }
    dog.summary = { ...dog.summary, health, behavior, editedByStaff: true };
  } else if (req.body?.regenerate_summary) {
    dog.summary = buildSummary(dog, dog.tags);
  }

  dog.confidence = TAG_KEYS.filter((k) => dog.tags[k].value !== UNKNOWN).length / TAG_KEYS.length;
  dog.updated_at = nowIso();
  db.save();
  logAudit('dog_edited', { dog: dog.id, by: req.shelter.id });

  send(res, 200, { dog: { ...publicDog(dog), edits: dog.edits } });
});

app.post('/api/shelter/dogs/:id/publish', requireShelter, (req, res) => {
  const dog = findDog(req.params.id);
  if (!dog || dog.shelter_id !== req.shelter.id) return send(res, 404, { error: 'Dog not found.' });
  const live = req.body?.live !== false;
  dog.status = live ? 'live' : 'draft';
  dog.reviewed = true;
  if (live) dog.adopted_at = null;
  dog.updated_at = nowIso();
  db.save();
  logAudit('dog_published', { dog: dog.id, live, by: req.shelter.id });
  send(res, 200, { dog: publicDog(dog) });
});

/**
 * Mark a dog adopted after a successful meet & greet (or any placement).
 * Removes them from the adopter deck and closes open pending requests.
 */
app.post('/api/shelter/dogs/:id/adopt', requireShelter, (req, res) => {
  const dog = findDog(req.params.id);
  if (!dog || dog.shelter_id !== req.shelter.id) return send(res, 404, { error: 'Dog not found.' });
  if (dog.status === 'adopted') {
    return send(res, 200, { dog: publicDog(dog), alreadyAdopted: true, message: `${dog.name} is already marked adopted.` });
  }

  const note = String(req.body?.note || `${dog.name} was adopted.`).trim().slice(0, 500);
  const closed = [];
  for (const r of db.data.requests) {
    if (r.dog_id !== dog.id || r.shelter_id !== req.shelter.id) continue;
    if (r.status !== 'pending') continue;
    r.status = 'declined';
    r.decided_at = nowIso();
    r.decision_note = note;
    closed.push(r.id);
  }

  dog.status = 'adopted';
  dog.adopted_at = nowIso();
  dog.updated_at = dog.adopted_at;
  db.save();
  logAudit('dog_adopted', { dog: dog.id, by: req.shelter.id, closedRequests: closed.length });

  send(res, 200, {
    dog: publicDog(dog),
    closedRequests: closed.length,
    message: `${dog.name} marked adopted${closed.length ? ` · ${closed.length} pending request${closed.length === 1 ? '' : 's'} closed` : ''}.`,
  });
});

// --- approval queue -------------------------------------------------------

app.get('/api/shelter/requests', requireShelter, (req, res) => {
  const rows = db.data.requests
    .filter((r) => r.shelter_id === req.shelter.id)
    .map((r) => {
      const dog = findDog(r.dog_id);
      const adopter = findAdopter(r.adopter_id);
      const chat = db.data.chats.find((c) => c.adopter_id === r.adopter_id && c.dog_id === r.dog_id);
      return {
        ...r,
        dog: dog ? { id: dog.id, name: dog.name, breed: dog.breed, photo: dog.photo } : null,
        adopter: publicAdopter(adopter),
        chat_messages: chat ? chat.messages.length : 0,
      };
    })
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  send(res, 200, { requests: rows });
});

/**
 * Approval. This is the ONLY place the Arcade integration fires.
 */
app.post('/api/shelter/requests/:id/approve', requireShelter, async (req, res) => {
  const request = db.data.requests.find((r) => r.id === req.params.id);
  if (!request || request.shelter_id !== req.shelter.id) return send(res, 404, { error: 'Request not found.' });
  if (request.status === 'approved') return send(res, 200, { request, alreadyDecided: true, message: 'This request was already approved.' });
  if (request.status === 'declined') return bad(res, 'This request was already declined.');

  const dog = findDog(request.dog_id);
  const adopter = findAdopter(request.adopter_id);
  if (!dog || !adopter) return bad(res, 'The dog or adopter for this request no longer exists.');
  if (dog.status === 'adopted') return bad(res, `${dog.name} is already marked adopted.`);

  const startsAt = req.body?.starts_at || null;
  const location = String(req.body?.location || req.shelter.address || '').slice(0, 200);
  const decisionNote = String(req.body?.note || '').trim().slice(0, 500);

  const calendar = await arcade.createMeetEvent({
    shelter: req.shelter, adopter, dog, startsAt, location,
    notes: `Compatibility ${request.score}% (${request.confidence} confidence). Open questions: ${request.concerns.join('; ') || 'none'}.`,
  });

  const eventLink =
    (calendar.value && (calendar.value.htmlLink || calendar.value.html_link || calendar.value.link || calendar.value.url)) || '';

  const sheets = await arcade.appendRosterRow({
    shelter: req.shelter, adopter, dog,
    status: 'Meet & greet scheduled',
    eventLink,
    when: calendar.proposed?.start || nowIso(),
  });

  request.status = 'approved';
  request.decided_at = nowIso();
  request.decision_note = decisionNote;
  request.integration = {
    calendar: { ok: calendar.ok, mode: calendar.mode || (calendar.ok ? 'live' : 'failed'), message: calendar.message || null, code: calendar.code || null, needsAuth: Boolean(calendar.needsAuth), authUrl: calendar.authUrl || null, eventLink, proposed: calendar.proposed, warnings: calendar.warnings || [] },
    sheets: { ok: sheets.ok, mode: sheets.mode || (sheets.ok ? 'live' : 'failed'), message: sheets.message || null, code: sheets.code || null, needsAuth: Boolean(sheets.needsAuth), authUrl: sheets.authUrl || null, spreadsheetId: sheets.spreadsheetId || null, row: sheets.row || null, warnings: sheets.warnings || [] },
    at: nowIso(),
  };
  db.save();
  logAudit('request_approved', { request: request.id, calendar: calendar.ok, sheets: sheets.ok });

  send(res, 200, { request, integration: request.integration });
});

app.post('/api/shelter/requests/:id/decline', requireShelter, (req, res) => {
  const request = db.data.requests.find((r) => r.id === req.params.id);
  if (!request || request.shelter_id !== req.shelter.id) return send(res, 404, { error: 'Request not found.' });
  if (request.status !== 'pending') return bad(res, `This request is already ${request.status}.`);

  request.status = 'declined';
  request.decided_at = nowIso();
  request.decision_note = String(req.body?.note || '').trim().slice(0, 500);
  db.save();
  logAudit('request_declined', { request: request.id });
  send(res, 200, { request });
});

// --- Arcade admin ---------------------------------------------------------

app.get('/api/arcade/health', async (_req, res) => {
  try {
    send(res, 200, await arcade.health());
  } catch (err) {
    send(res, 200, { configured: arcade.isConfigured(), mode: 'error', problems: [`Health check failed: ${err.message}`], tools: [] });
  }
});

app.post('/api/arcade/authorize', requireShelter, async (req, res) => {
  const tool = String(req.body?.tool || arcade.TOOL_NAMES.CALENDAR_TOOL);
  const userId = arcade.defaultUserId(req.shelter);
  send(res, 200, await arcade.authorizeTool(tool, userId));
});

// --- assets ---------------------------------------------------------------

const PALETTE = ['#7c5cff', '#2fa8a0', '#e0803c', '#c2557a', '#4a7fd4', '#6f9a3a', '#b0623c', '#5c7a9e'];

/** Deterministic placeholder portrait so the demo never shows a broken image. */
app.get('/api/photo/:slug.svg', (req, res) => {
  const slug = String(req.params.slug || 'dog');
  const label = slug.charAt(0).toUpperCase() + slug.slice(1);
  let hash = 0;
  for (const ch of slug) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const c1 = PALETTE[hash % PALETTE.length];
  const c2 = PALETTE[(hash >> 3) % PALETTE.length];
  const initial = label.charAt(0).toUpperCase();

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800" role="img" aria-label="Portrait placeholder for ${label}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/>
  </linearGradient></defs>
  <rect width="800" height="800" fill="url(#g)"/>
  <g fill="rgba(255,255,255,0.92)">
    <ellipse cx="400" cy="452" rx="150" ry="132"/>
    <ellipse cx="286" cy="322" rx="62" ry="96" transform="rotate(-22 286 322)"/>
    <ellipse cx="514" cy="322" rx="62" ry="96" transform="rotate(22 514 322)"/>
  </g>
  <g fill="rgba(20,18,32,0.82)">
    <circle cx="352" cy="424" r="19"/><circle cx="448" cy="424" r="19"/>
    <ellipse cx="400" cy="486" rx="30" ry="21"/>
  </g>
  <text x="400" y="700" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,sans-serif"
        font-size="96" font-weight="700" fill="rgba(255,255,255,0.95)">${initial}</text>
</svg>`;

  res.set('Content-Type', 'image/svg+xml');
  res.set('Cache-Control', 'public, max-age=86400');
  res.send(svg);
});

app.get('/api/template.csv', (_req, res) => {
  res.set('Content-Type', 'text/csv');
  res.set('Content-Disposition', 'attachment; filename="match-point-roster-template.csv"');
  res.send(buildTemplateCsv());
});

app.get('/api/sample-roster.csv', (_req, res) => {
  const file = path.join(ROOT_DIR, 'sample-data', 'petzen-roster.csv');
  if (!fs.existsSync(file)) return send(res, 404, { error: 'Sample roster not generated yet. Run `npm run seed`.' });
  res.set('Content-Type', 'text/csv');
  res.set('Content-Disposition', 'attachment; filename="petzen-roster.csv"');
  res.send(fs.readFileSync(file, 'utf8'));
});

app.get('/api/health', (_req, res) => {
  send(res, 200, {
    ok: true,
    dogs: db.data.dogs.length,
    adopters: db.data.adopters.length,
    shelters: db.data.shelters.length,
    requests: db.data.requests.length,
    arcadeConfigured: arcade.isConfigured(),
  });
});

// --- error handling -------------------------------------------------------

app.use('/api', (err, _req, res, _next) => {
  console.error('[api]', err);
  send(res, 500, { error: err?.message || 'Something went wrong on the server.' });
});

app.use('/api', (_req, res) => send(res, 404, { error: 'No such endpoint.' }));

// --- static client --------------------------------------------------------

const DIST = path.join(ROOT_DIR, 'client', 'dist');
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST));
  app.get('*', (_req, res) => res.sendFile(path.join(DIST, 'index.html')));
} else {
  app.get('/', (_req, res) => {
    res.status(200).send('<pre>Match Point API is running.\n\nThe client has not been built yet. Run:\n\n  npm run build\n\nor for development:\n\n  npm run dev\n</pre>');
  });
}

// --- boot -----------------------------------------------------------------

const seedResult = seed();
if (seedResult.seeded) console.log(`[seed] demo data created: ${seedResult.dogs} dogs`);

rosterSync.startRosterSyncScheduler();

app.listen(PORT, () => {
  console.log(`\n  Match Point API  →  http://localhost:${PORT}`);
  console.log(`  Shelter login    →  kriish2205@gmail.com / petzen2026`);
  console.log(`  Adopter login    →  tkriish@gmail.com / demo1234`);
  console.log(`  Arcade           →  ${arcade.isConfigured() ? 'live (ARCADE_API_KEY set)' : 'SIMULATED (no ARCADE_API_KEY)'}\n`);
});

export default app;
