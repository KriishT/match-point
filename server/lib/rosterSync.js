// Pull the shelter dog roster from Google Sheets via Arcade, on a schedule.
// Reuses the same parse + extract path as manual CSV upload so behaviour stays
// identical whether a human uploaded a file or Arcade fetched the sheet.

import { createHash } from 'node:crypto';
import { loadEnv } from './env.js';
import { db, uid, nowIso } from './store.js';
import { extractProfile } from './extract.js';
import { parseRoster, parseRosterFromTable } from './ingest.js';
import {
  isConfigured,
  defaultUserId,
  drivePickerUrl,
  TOOL_NAMES,
} from './arcade.js';
import Arcade from '@arcadeai/arcadejs';

loadEnv();

const SHEETS_INSPECT = TOOL_NAMES.SHEETS_INSPECT_TOOL;

let lastSync = {
  at: null,
  ok: false,
  message: 'No sync has run yet.',
  imported: 0,
  updated: 0,
  skipped: 0,
  drivePickerUrl: null,
  unchanged: false,
};

let lastFingerprint = null;

function spreadsheetId() {
  return process.env.MATCHPOINT_SHEET_ID || process.env.MATCHPOINT_ROSTER_SHEET_ID || '';
}

/** Prefer ROSTER_SYNC_SECONDS for near-instant polling; else ROSTER_SYNC_HOURS. */
function intervalMs() {
  if (process.env.ROSTER_SYNC_SECONDS != null && process.env.ROSTER_SYNC_SECONDS !== '') {
    const sec = Number(process.env.ROSTER_SYNC_SECONDS);
    if (Number.isFinite(sec) && sec > 0) return Math.max(sec, 10) * 1000; // floor 10s
  }
  const hours = Number(process.env.ROSTER_SYNC_HOURS || 6);
  if (!Number.isFinite(hours) || hours <= 0) return 6 * 60 * 60 * 1000;
  return Math.max(hours, 1 / 60) * 60 * 60 * 1000; // allow fractional hours
}

function intervalLabel() {
  const ms = intervalMs();
  if (ms < 60_000) return `every ${Math.round(ms / 1000)} seconds`;
  if (ms < 3_600_000) return `every ${Math.round(ms / 60_000)} minutes`;
  return `every ${Math.round(ms / 3_600_000)} hours`;
}

function fingerprintParsed(parsed) {
  const payload = (parsed.rows || []).map((r) => ([
    r.name, r.age, r.breed, r.sex, r.weight, r.size, r.photo,
    r.intake_date, r.intake_notes, r.medical_notes, r.behavior_notes,
  ]));
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function getSyncStatus() {
  const ms = intervalMs();
  return {
    ...lastSync,
    spreadsheetId: spreadsheetId() || null,
    configured: Boolean(isConfigured() && spreadsheetId()),
    intervalMs: ms,
    intervalSeconds: Math.round(ms / 1000),
    intervalLabel: intervalLabel(),
    viaArcade: true,
  };
}

function getClient() {
  if (!isConfigured()) return null;
  return new Arcade({ apiKey: process.env.ARCADE_API_KEY });
}

/** Normalise Arcade InspectSpreadsheet "read" output into a 2D string table. */
function tableFromInspectValue(value) {
  if (!value || typeof value !== 'object') return null;

  // Prefer structured rows when present.
  const rows = value.rows || value.range?.rows || value.data?.rows;
  if (Array.isArray(rows) && rows.length) {
    return rows.map((row) => {
      if (row && Array.isArray(row.cells)) {
        return row.cells.map((c) => (c == null ? '' : String(c)));
      }
      if (!Array.isArray(row)) return [String(row ?? '')];
      return row.map((cell) => {
        if (cell == null) return '';
        if (typeof cell === 'object') {
          return String(cell.formatted ?? cell.value ?? cell.stringValue ?? cell.userEnteredValue?.stringValue ?? '');
        }
        return String(cell);
      });
    });
  }

  const csv = value.export || value.csv || value.rendered || value.text;
  if (typeof csv === 'string' && csv.trim()) {
    return { __csv: csv, parsed: parseRoster(Buffer.from(csv, 'utf8'), 'arcade-sync.csv') };
  }

  return null;
}

async function readSheetTable(userId) {
  const id = spreadsheetId();
  const c = getClient();
  if (!c) return { ok: false, code: 'unconfigured', message: 'ARCADE_API_KEY is not set.' };
  if (!id) return { ok: false, code: 'no_sheet', message: 'MATCHPOINT_SHEET_ID is not set.' };
  if (!userId) return { ok: false, code: 'no_user', message: 'ARCADE_USER_ID is not set.' };

  try {
    const res = await c.tools.execute({
      tool_name: SHEETS_INSPECT,
      user_id: userId,
      input: {
        spreadsheet_id: id,
        mode: 'read',
        // 0 = full cell strings. Arcade defaults to a tiny cap that truncates notes.
        max_length: 0,
        a1_range: process.env.MATCHPOINT_SHEET_RANGE || 'A1:K500',
      },
    });

    if (res?.output?.authorization && res.output.authorization.status && res.output.authorization.status !== 'completed') {
      return {
        ok: false,
        code: 'not_authorized',
        needsAuth: true,
        authUrl: res.output.authorization.url || null,
        message: 'Google Sheets is not authorized yet for this Arcade user.',
      };
    }

    if (res?.output?.error) {
      const message = res.output.error.message || JSON.stringify(res.output.error);
      const picker = /not been shared|No matches were found|Spreadsheet not found|drive_picker/i.test(message)
        ? await drivePickerUrl(userId)
        : null;
      return {
        ok: false,
        code: 'tool_error',
        message,
        needsDriveAccess: Boolean(picker),
        drivePickerUrl: picker,
      };
    }

    const value = res?.output?.value ?? null;
    const tableOrCsv = tableFromInspectValue(value);
    if (!tableOrCsv) {
      return { ok: false, code: 'empty', message: 'Arcade returned no readable rows from the spreadsheet.' };
    }
    if (tableOrCsv.__csv) {
      return { ok: true, parsed: tableOrCsv.parsed };
    }
    return { ok: true, parsed: parseRosterFromTable(tableOrCsv) };
  } catch (err) {
    return { ok: false, code: 'network', message: err?.message || String(err) };
  }
}

/**
 * Apply parsed roster rows to a shelter.
 * The spreadsheet is the source of truth: every matching dog is refreshed from
 * the sheet (including already-reviewed / live ones), so edits in Sheets show
 * up in the app. Status + reviewed flags are preserved; tags are re-extracted
 * from the latest notes unless a tag was hand-edited by staff.
 */
export function applyParsedRoster(shelterId, parsed) {
  const created = [];
  const updated = [];
  const skipped = [];
  const warnings = [...(parsed.warnings || [])];

  for (const row of parsed.rows) {
    const existing = db.data.dogs.find(
      (d) => d.shelter_id === shelterId
        && d.name.toLowerCase() === row.name.toLowerCase()
        && String(d.intake_date || '') === String(row.intake_date || ''),
    );
    const profile = extractProfile(row);

    if (profile.confidence === 0) {
      warnings.push({
        row: row.sourceRow,
        message: `${row.name}: imported with every tag unknown. Nothing in the notes established a single trait, so this listing will show low confidence until someone reviews it.`,
      });
    }

    if (existing) {
      const mergedTags = { ...profile.tags };
      for (const [key, tag] of Object.entries(existing.tags || {})) {
        if (tag?.editedByStaff) mergedTags[key] = tag;
      }
      const known = Object.values(mergedTags).filter((t) => t && t.value !== 'unknown').length;
      const total = Object.keys(mergedTags).length || 8;

      Object.assign(existing, {
        age: row.age,
        breed: row.breed,
        sex: row.sex,
        weight: row.weight,
        size: row.size,
        photo: row.photo,
        intake_date: row.intake_date,
        intake_notes: row.intake_notes,
        medical_notes: row.medical_notes,
        behavior_notes: row.behavior_notes,
        tags: mergedTags,
        summary: profile.summary,
        confidence: known / total,
        updated_at: nowIso(),
      });
      updated.push(existing.name);
      created.push({ id: existing.id, name: existing.name, _updated: true });
      continue;
    }

    const dog = {
      id: uid('dog'),
      shelter_id: shelterId,
      ...row,
      tags: profile.tags,
      summary: profile.summary,
      confidence: profile.confidence,
      status: 'draft',
      reviewed: false,
      edits: [],
      created_at: nowIso(),
      updated_at: nowIso(),
    };
    db.data.dogs.push(dog);
    created.push({ id: dog.id, name: dog.name });
  }

  db.save();
  return {
    imported: created.length,
    updated: updated.length,
    skipped,
    warnings,
    parseErrors: parsed.errors || [],
    unmatchedHeaders: parsed.unmatchedHeaders || [],
    totalRows: parsed.totalRows || 0,
    dogs: created,
  };
}

export async function syncRosterFromSheet({ shelterId } = {}) {
  const shelter = shelterId
    ? db.data.shelters.find((s) => s.id === shelterId)
    : db.data.shelters[0];

  if (!shelter) {
    lastSync = { at: nowIso(), ok: false, message: 'No shelter exists to sync into.', imported: 0, updated: 0, skipped: 0, drivePickerUrl: null };
    return lastSync;
  }

  const userId = defaultUserId(shelter);
  const read = await readSheetTable(userId);
  if (!read.ok) {
    lastSync = {
      at: nowIso(),
      ok: false,
      message: read.message,
      imported: 0,
      updated: 0,
      skipped: 0,
      drivePickerUrl: read.drivePickerUrl || null,
      needsDriveAccess: read.needsDriveAccess || false,
      code: read.code || null,
    };
    return lastSync;
  }

  if (!read.parsed.rows.length) {
    lastSync = {
      at: nowIso(),
      ok: false,
      message: read.parsed.errors?.[0]?.message || 'No dog rows found in the spreadsheet.',
      imported: 0,
      updated: 0,
      skipped: 0,
      drivePickerUrl: null,
      parseErrors: read.parsed.errors,
      unchanged: false,
    };
    return lastSync;
  }

  const fp = fingerprintParsed(read.parsed);
  if (fp === lastFingerprint) {
    lastSync = {
      at: nowIso(),
      ok: true,
      unchanged: true,
      message: 'Sheet unchanged — nothing to update.',
      imported: 0,
      updated: 0,
      skipped: 0,
      drivePickerUrl: null,
    };
    return lastSync;
  }

  const applied = applyParsedRoster(shelter.id, read.parsed);
  lastFingerprint = fp;
  lastSync = {
    at: nowIso(),
    ok: true,
    unchanged: false,
    message: `Synced ${applied.imported} dog${applied.imported === 1 ? '' : 's'} from Google Sheets via Arcade (${applied.updated} updated, ${applied.skipped.length} left untouched).`,
    imported: applied.imported,
    updated: applied.updated,
    skipped: applied.skipped.length,
    skippedDetail: applied.skipped,
    warnings: applied.warnings,
    parseErrors: applied.parseErrors,
    drivePickerUrl: null,
  };
  console.log(`[roster-sync] ${lastSync.message}`);
  return lastSync;
}

let timer = null;

export function startRosterSyncScheduler() {
  if (timer) return;
  if (!isConfigured() || !spreadsheetId()) {
    console.log('[roster-sync] skipped — set ARCADE_API_KEY and MATCHPOINT_SHEET_ID to enable.');
    return;
  }
  const ms = intervalMs();
  console.log(`[roster-sync] ${intervalLabel()} via Arcade from sheet ${spreadsheetId()}`);

  // Kick once shortly after boot so a restart picks up sheet changes without waiting.
  setTimeout(() => {
    syncRosterFromSheet().catch((err) => console.error('[roster-sync]', err));
  }, 3_000);

  timer = setInterval(() => {
    syncRosterFromSheet().catch((err) => console.error('[roster-sync]', err));
  }, ms);
  if (typeof timer.unref === 'function') timer.unref();
}
