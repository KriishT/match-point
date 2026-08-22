// Arcade.dev integration: Google Calendar + Google Sheets.
//
// This runs on shelter approval and nowhere else. Nothing upstream in the app
// creates a calendar event or writes a roster row.
//
// Two deliberate choices:
//
// 1. Tool names and parameter names are NOT hardcoded assumptions. On first use
//    we pull each tool's live schema from Arcade (`tools.get`) and check the
//    keys we are about to send against it. If Arcade has renamed a parameter,
//    the health endpoint says so in plain English instead of the call failing
//    with a confusing 400 mid-demo.
//
// 2. Without credentials this module does NOT fake success. It returns
//    mode:'simulated' with a clear reason, and the UI badges it as not real.
//    A demo that silently pretends to write to Calendar is worse than one that
//    admits it is unconfigured.

import Arcade from '@arcadeai/arcadejs';
import { loadEnv } from './env.js';

loadEnv();

const CALENDAR_TOOL = process.env.ARCADE_CALENDAR_TOOL || 'GoogleCalendar.CreateEvent';
const SHEETS_TOOL = process.env.ARCADE_SHEETS_TOOL || 'GoogleSheets.CreateOrEditSpreadsheet';
const SHEETS_INSPECT_TOOL = process.env.ARCADE_SHEETS_INSPECT_TOOL || 'GoogleSheets.InspectSpreadsheet';

let client = null;
const schemaCache = new Map();

function apiKey() {
  return process.env.ARCADE_API_KEY || '';
}

export function isConfigured() {
  return Boolean(apiKey());
}

function getClient() {
  if (!isConfigured()) return null;
  if (!client) client = new Arcade({ apiKey: apiKey() });
  return client;
}

/** Default Arcade user id -- the Google account whose Calendar/Sheets we touch. */
export function defaultUserId(shelter) {
  return (
    process.env.ARCADE_USER_ID ||
    shelter?.arcade_user_id ||
    shelter?.contact_email ||
    ''
  );
}

// --- error shaping --------------------------------------------------------

function shapeError(err, toolName, userId) {
  const status = err?.status ?? err?.statusCode;
  const base = { ok: false, tool: toolName, status: status ?? null, raw: err?.message || String(err) };

  if (status === 401) {
    return { ...base, code: 'bad_api_key', needsAuth: false,
      message: 'Arcade rejected the API key (401). Check ARCADE_API_KEY in .env.' };
  }
  if (status === 403) {
    return { ...base, code: 'not_authorized', needsAuth: true,
      message: `Arcade has no Google authorization for "${userId}" on ${toolName}. Authorize this user, then approve again.` };
  }
  if (status === 404) {
    return { ...base, code: 'tool_not_found', needsAuth: false,
      message: `Arcade does not expose a tool named "${toolName}". The toolkit may have been renamed — check /api/arcade/health for the live tool list.` };
  }
  if (status === 429) {
    return { ...base, code: 'rate_limited', needsAuth: false, message: 'Arcade rate limit hit. Wait a moment and retry.' };
  }
  if (err?.name === 'APIConnectionError' || err?.name === 'APIConnectionTimeoutError' || /fetch failed|ENOTFOUND|ECONNREFUSED/i.test(base.raw)) {
    return { ...base, code: 'network', needsAuth: false, message: 'Could not reach Arcade. Check the network connection.' };
  }
  return { ...base, code: 'error', needsAuth: false, message: `Arcade call to ${toolName} failed: ${base.raw}` };
}

// --- schema discovery -----------------------------------------------------

/** Fetch and cache a tool's live definition so we can verify our call shape. */
export async function describeTool(toolName) {
  if (schemaCache.has(toolName)) return schemaCache.get(toolName);
  const c = getClient();
  if (!c) return null;
  try {
    const def = await c.tools.get(toolName);
    const params = (def?.input?.parameters || []).map((p) => ({
      name: p.name,
      required: Boolean(p.required),
      type: p.value_schema?.val_type || p.type || 'unknown',
      description: p.description || '',
    }));
    const entry = { name: def?.qualified_name || def?.name || toolName, params, found: true };
    schemaCache.set(toolName, entry);
    return entry;
  } catch (err) {
    const entry = { name: toolName, params: [], found: false, error: shapeError(err, toolName, '').message };
    schemaCache.set(toolName, entry);
    return entry;
  }
}

/**
 * Compare the keys we intend to send against the live schema.
 * Returns the input unchanged plus a list of warnings -- we never silently drop
 * a field, because a dropped attendee list is a bug you find at the demo.
 */
function verifyInput(schema, input) {
  const warnings = [];
  if (!schema || !schema.found || !schema.params.length) return { input, warnings };

  const known = new Set(schema.params.map((p) => p.name));
  for (const key of Object.keys(input)) {
    if (!known.has(key)) {
      warnings.push(`Arcade's schema for ${schema.name} has no parameter "${key}" (it accepts: ${[...known].join(', ')}). Sending anyway.`);
    }
  }
  for (const p of schema.params) {
    if (p.required && input[p.name] === undefined) {
      warnings.push(`Arcade requires "${p.name}" for ${schema.name} but we did not send it.`);
    }
  }
  return { input, warnings };
}

// --- execution ------------------------------------------------------------

async function execute(toolName, input, userId) {
  const c = getClient();
  if (!c) {
    return { ok: false, code: 'unconfigured', mode: 'simulated', tool: toolName,
      message: 'ARCADE_API_KEY is not set, so no live call was made.' };
  }
  if (!userId) {
    return { ok: false, code: 'no_user', tool: toolName,
      message: 'No Arcade user id configured. Set ARCADE_USER_ID in .env to the Google account that owns the shelter calendar.' };
  }

  const schema = await describeTool(toolName);
  const { warnings } = verifyInput(schema, input);

  try {
    const res = await c.tools.execute({ tool_name: toolName, input, user_id: userId });

    // Arcade can return an auth requirement inside a 200 response.
    const auth = res?.output?.authorization;
    if (auth && auth.status && auth.status !== 'completed') {
      return { ok: false, code: 'not_authorized', needsAuth: true, tool: toolName, authUrl: auth.url,
        message: `Google access for "${userId}" is not authorized yet. Open the authorization link, approve, then try again.`, warnings };
    }

    if (res?.output?.error) {
      return { ok: false, code: 'tool_error', tool: toolName,
        message: `${toolName} returned an error: ${res.output.error.message || JSON.stringify(res.output.error)}`, warnings };
    }

    if (res?.success === false) {
      return { ok: false, code: 'tool_failed', tool: toolName,
        message: `${toolName} reported failure (status ${res?.status || 'unknown'}).`, warnings };
    }

    return { ok: true, mode: 'live', tool: toolName, value: res?.output?.value ?? null,
      executionId: res?.execution_id || res?.id || null, warnings };
  } catch (err) {
    const shaped = shapeError(err, toolName, userId);
    if (shaped.needsAuth) {
      // Turn a 403 into an actionable authorization link.
      try {
        const authRes = await c.tools.authorize({ tool_name: toolName, user_id: userId });
        shaped.authUrl = authRes?.url || null;
        if (authRes?.url) shaped.message += ` Authorization link: ${authRes.url}`;
      } catch { /* keep the original message */ }
    }
    return { ...shaped, warnings };
  }
}

/** Ask Arcade for an authorization URL for a user + tool. */
export async function authorizeTool(toolName, userId) {
  const c = getClient();
  if (!c) return { ok: false, code: 'unconfigured', message: 'ARCADE_API_KEY is not set.' };
  if (!userId) return { ok: false, code: 'no_user', message: 'No Arcade user id configured.' };
  try {
    const res = await c.tools.authorize({ tool_name: toolName, user_id: userId });
    return { ok: true, status: res?.status || 'pending', url: res?.url || null, id: res?.id || null };
  } catch (err) {
    return shapeError(err, toolName, userId);
  }
}

// --- the two integration calls -------------------------------------------

function isoLocal(date) {
  // Arcade's Calendar tool wants ISO 8601 without a trailing Z for local times.
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:00`;
}

/** Default proposed slot: 10:00 on the third day out, which staff can adjust. */
export function proposeSlot(daysOut = 3, hour = 10) {
  const start = new Date();
  start.setDate(start.getDate() + daysOut);
  start.setHours(hour, 0, 0, 0);
  const end = new Date(start.getTime() + 45 * 60 * 1000);
  return { start, end };
}

/**
 * Create the meet-and-greet event. Called only from the approval handler.
 */
export async function createMeetEvent({ shelter, adopter, dog, startsAt, endsAt, location, notes }) {
  const userId = defaultUserId(shelter);
  const slot = proposeSlot();
  const start = startsAt ? new Date(startsAt) : slot.start;
  const end = endsAt ? new Date(endsAt) : new Date(start.getTime() + 45 * 60 * 1000);

  const attendees = [adopter?.email, shelter?.contact_email].filter(Boolean);

  const input = {
    calendar_id: process.env.ARCADE_CALENDAR_ID || 'primary',
    summary: `Meet & greet: ${adopter?.name || 'Adopter'} x ${dog?.name || 'dog'}`,
    description: [
      `Match Point meet-and-greet.`,
      ``,
      `Dog: ${dog?.name}${dog?.breed ? ` (${dog.breed})` : ''}`,
      `Adopter: ${adopter?.name || ''} <${adopter?.email || ''}>`,
      ``,
      notes || '',
    ].join('\n').trim(),
    start_datetime: isoLocal(start),
    end_datetime: isoLocal(end),
    location: location || shelter?.address || shelter?.name || 'Shelter',
    attendee_emails: attendees,
  };

  const result = await execute(CALENDAR_TOOL, input, userId);
  return { ...result, kind: 'calendar', proposed: { start: start.toISOString(), end: end.toISOString(), location: input.location, attendees } };
}

function isDriveAccessError(message) {
  return /not been shared with this application|No matches were found among the files|Spreadsheet not found|Grant Drive Access|drive_picker/i.test(message || '');
}

/** Arcade's drive.file scope only sees sheets the user has explicitly granted. */
export async function drivePickerUrl(userId) {
  const uid = userId || process.env.ARCADE_USER_ID || '';
  if (!isConfigured() || !uid) return null;
  try {
    const res = await execute('GoogleSheets.GenerateGoogleFilePickerUrl', {}, uid);
    return res?.ok ? (res.value?.url || null) : null;
  } catch {
    return null;
  }
}

/**
 * Find the next empty 0-based row index so we can append with updateCells
 * (Arcade's CreateOrEditSpreadsheet schema does not accept appendCells).
 */
async function nextEmptyRowIndex(spreadsheetId, userId, sheetTabId) {
  const structure = await execute(SHEETS_INSPECT_TOOL, {
    spreadsheet_id: spreadsheetId,
    mode: 'structure',
  }, userId);

  if (!structure.ok) return { ok: false, ...structure };

  const value = structure.value || {};
  const sheets = value.sheets || [];
  const sheet =
    sheets.find((s) => Number(s.sheetId ?? s.properties?.sheetId ?? -1) === sheetTabId) ||
    sheets[0] ||
    null;

  const used = sheet?.used_range || sheet?.usedRange || value.used_range || '';
  const usedMatch = String(used).match(/([A-Z]+)(\d+):([A-Z]+)(\d+)/i);
  if (usedMatch) {
    // A1 rows are 1-based; next empty rowIndex is the last used row number.
    return { ok: true, rowIndex: Number(usedMatch[4]) };
  }

  // Fall back to counting column A via read mode.
  const read = await execute(SHEETS_INSPECT_TOOL, {
    spreadsheet_id: spreadsheetId,
    mode: 'read',
    range: 'A:A',
  }, userId);
  if (!read.ok) return { ok: false, ...read };

  const rows = read.value?.rows || read.value?.range?.rows || [];
  const filled = Array.isArray(rows)
    ? rows.filter((r) => {
      const cell = Array.isArray(r) ? r[0] : r;
      const text = cell == null ? '' : String(typeof cell === 'object' ? (cell.value ?? cell.formatted ?? '') : cell).trim();
      return text.length > 0;
    }).length
    : 0;
  return { ok: true, rowIndex: filled };
}

/**
 * Append a row to the shelter's Google Sheets roster reflecting the new status.
 * Arcade's Sheets tool rejects `appendCells`, so we inspect for the next empty
 * row and write with `updateCells` (fields auto-derived by Arcade).
 */
export async function appendRosterRow({ shelter, adopter, dog, status, eventLink, when }) {
  const userId = defaultUserId(shelter);
  const spreadsheetId = shelter?.roster_sheet_id || process.env.MATCHPOINT_SHEET_ID || '';
  const sheetTabId = Number(process.env.ARCADE_SHEET_TAB_ID ?? 0);

  // Report the same story as the calendar call when Arcade simply is not set
  // up, rather than blaming a missing sheet id for what is really a missing
  // API key. Only call it a failure once Arcade itself is configured.
  if (!isConfigured()) {
    return { ok: false, code: 'unconfigured', mode: 'simulated', kind: 'sheets', spreadsheetId: spreadsheetId || null,
      message: `ARCADE_API_KEY is not set, so no live call was made.${spreadsheetId ? '' : ' MATCHPOINT_SHEET_ID is also unset.'}` };
  }

  // Approval-time Sheets *write* is opt-in. Roster *read* sync uses the same
  // MATCHPOINT_SHEET_ID but does not need this flag.
  if (process.env.MATCHPOINT_SHEETS_WRITE !== '1') {
    return {
      ok: true,
      code: 'skipped',
      mode: 'skipped',
      kind: 'sheets',
      spreadsheetId: spreadsheetId || null,
      message: 'Sheets roster write on approval is off. Dog list sync still uses the spreadsheet separately.',
    };
  }

  if (!spreadsheetId) {
    return {
      ok: true,
      code: 'skipped',
      mode: 'skipped',
      kind: 'sheets',
      spreadsheetId: null,
      message: 'Sheets roster write is turned off for now.',
    };
  }

  const values = [
    dog?.name || '',
    dog?.breed || '',
    status || 'meet_scheduled',
    adopter?.name || '',
    adopter?.email || '',
    when || new Date().toISOString(),
    eventLink || '',
    'Match Point',
  ];

  const next = await nextEmptyRowIndex(spreadsheetId, userId, sheetTabId);
  if (!next.ok) {
    const picker = isDriveAccessError(next.message) ? await drivePickerUrl(userId) : null;
    return {
      ...next,
      kind: 'sheets',
      spreadsheetId,
      row: values,
      needsDriveAccess: Boolean(picker),
      drivePickerUrl: picker,
      message: picker
        ? `Google Sheets cannot see this spreadsheet yet (Arcade needs an explicit Drive file grant). Open Grant Drive Access, select your roster sheet, then approve again: ${picker}`
        : next.message,
    };
  }

  const input = {
    spreadsheet_id: spreadsheetId,
    requests: [
      {
        updateCells: {
          start: { sheetId: sheetTabId, rowIndex: next.rowIndex, columnIndex: 0 },
          rows: [{ values: values.map((v) => ({ userEnteredValue: { stringValue: String(v) } })) }],
        },
      },
    ],
  };

  const result = await execute(SHEETS_TOOL, input, userId);
  if (!result.ok && isDriveAccessError(result.message)) {
    const picker = await drivePickerUrl(userId);
    return {
      ...result,
      kind: 'sheets',
      spreadsheetId,
      row: values,
      needsDriveAccess: Boolean(picker),
      drivePickerUrl: picker,
      message: picker
        ? `Google Sheets cannot see this spreadsheet yet (drive.file scope). Open Grant Drive Access, select your roster sheet, then approve again: ${picker}`
        : result.message,
    };
  }
  return { ...result, kind: 'sheets', spreadsheetId, row: values, rowIndex: next.rowIndex };
}

// --- health ---------------------------------------------------------------

/**
 * Everything the shelter UI needs to tell the operator what is and is not
 * wired up, before they hit approve in front of an audience.
 */
export async function health() {
  const configured = isConfigured();
  const out = {
    configured,
    mode: configured ? 'live' : 'simulated',
    userId: process.env.ARCADE_USER_ID || null,
    calendarTool: CALENDAR_TOOL,
    sheetsTool: SHEETS_TOOL,
    spreadsheetId: process.env.MATCHPOINT_SHEET_ID || null,
    calendarId: process.env.ARCADE_CALENDAR_ID || 'primary',
    tools: [],
    problems: [],
  };

  if (!configured) {
    out.problems.push('ARCADE_API_KEY is not set. Approvals will complete, but the Calendar event and Sheets row will be simulated and clearly labelled as such.');
    return out;
  }
  if (!out.userId) {
    out.problems.push('ARCADE_USER_ID is not set. Set it to the Google account that owns the shelter calendar.');
  }

  // Calendar only unless MATCHPOINT_SHEETS_WRITE=1 (approval-time row append).
  const sheetsWrite = process.env.MATCHPOINT_SHEETS_WRITE === '1' && Boolean(out.spreadsheetId);
  const toolsToCheck = sheetsWrite ? [CALENDAR_TOOL, SHEETS_TOOL] : [CALENDAR_TOOL];
  out.sheetsEnabled = sheetsWrite;

  for (const toolName of toolsToCheck) {
    const schema = await describeTool(toolName);
    out.tools.push(schema);
    if (!schema?.found) {
      // Only call it "missing" when Arcade actually said 404. A failed lookup
      // for any other reason (usually a bad key) must report that reason, or
      // it sends you hunting for a renamed toolkit that was never the problem.
      out.problems.push(/not found|404/i.test(schema?.error || '')
        ? `Tool "${toolName}" was not found in your Arcade account. It may be renamed, or the toolkit may not be enabled.`
        : `Could not read the schema for "${toolName}": ${schema?.error || 'unknown error'}`);
    }
  }

  // Report whether the user is actually authorized, without side effects.
  if (out.userId) {
    for (const toolName of toolsToCheck) {
      const auth = await authorizeTool(toolName, out.userId);
      if (auth.ok && auth.status !== 'completed') {
        out.problems.push(`Google is not authorized for ${toolName} yet. Open: ${auth.url}`);
        out.authUrl = auth.url;
      } else if (!auth.ok) {
        out.problems.push(auth.message);
      }
    }
  }

  // drive.file scope probe only when approval-time Sheets write is enabled.
  if (out.userId && sheetsWrite) {
    const probe = await execute(SHEETS_INSPECT_TOOL, {
      spreadsheet_id: out.spreadsheetId,
      mode: 'structure',
    }, out.userId);
    if (!probe.ok && isDriveAccessError(probe.message)) {
      const picker = await drivePickerUrl(out.userId);
      out.drivePickerUrl = picker;
      out.problems.push(picker
        ? `Roster spreadsheet is not visible to Arcade yet. Open Grant Drive Access and select that sheet: ${picker}`
        : 'Roster spreadsheet is not visible to Arcade yet. Re-authorize Google Sheets and grant access to the file.');
    } else if (!probe.ok) {
      out.problems.push(`Could not reach the roster spreadsheet: ${probe.message}`);
    }
  }

  // The same root cause (a bad key, an unauthorized user) surfaces once per
  // tool. Collapse duplicates so the operator sees one clear instruction.
  out.problems = [...new Set(out.problems)];
  return out;
}

export const TOOL_NAMES = { CALENDAR_TOOL, SHEETS_TOOL, SHEETS_INSPECT_TOOL };
