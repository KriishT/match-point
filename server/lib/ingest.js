// Spreadsheet ingestion. CSV or XLSX, one row per dog, shaped like a PetPoint
// export -- there is deliberately no form-per-dog UI.
//
// Header matching is fuzzy because no two shelters export the same column
// names: "Animal Name", "name", "Pet Name" all mean the same thing.

import * as XLSX from 'xlsx';

// Canonical field -> accepted header spellings (normalised, lowercased).
const COLUMN_ALIASES = {
  name: ['name', 'animalname', 'petname', 'dogname', 'animal'],
  age: ['age', 'ageyears', 'ageinyears', 'estimatedage'],
  breed: ['breed', 'primarybreed', 'breedprimary', 'breeddescription'],
  sex: ['sex', 'gender'],
  weight: ['weight', 'weightlbs', 'weightlb', 'weightpounds'],
  size: ['size', 'sizecategory'],
  photo: ['photo', 'photourl', 'photofilename', 'image', 'imageurl', 'picture', 'photo_url'],
  intake_date: ['intakedate', 'dateintake', 'datein', 'intake'],
  intake_notes: ['intakenotes', 'intakenote', 'notesintake', 'intakecomments', 'intakememo'],
  medical_notes: ['medicalnotes', 'medicalnote', 'vetnotes', 'medicalcomments', 'healthnotes', 'medicalmemo'],
  behavior_notes: ['behaviornotes', 'behaviournotes', 'behavior', 'behaviour', 'behaviorcomments', 'temperamentnotes', 'behaviormemo'],
};

const REQUIRED = ['name'];

const normaliseHeader = (h) => String(h || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function buildHeaderMap(headers) {
  const map = {};
  const unmatched = [];
  headers.forEach((raw, idx) => {
    const norm = normaliseHeader(raw);
    if (!norm) return;
    let found = null;
    for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
      if (aliases.includes(norm)) { found = field; break; }
    }
    // Fall back to substring matching so "Behavior Notes (staff)" still lands.
    if (!found) {
      for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
        if (aliases.some((a) => norm.includes(a) || a.includes(norm))) { found = field; break; }
      }
    }
    if (found && map[found] === undefined) map[found] = idx;
    else if (!found) unmatched.push(raw);
  });
  return { map, unmatched };
}

function cell(row, idx) {
  if (idx === undefined || idx === null) return '';
  const v = row[idx];
  if (v === undefined || v === null) return '';
  return String(v).trim();
}

function parseNumber(v) {
  if (v === '' || v === null || v === undefined) return null;
  const m = String(v).match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
}

function parseAge(v) {
  const s = String(v || '').toLowerCase().trim();
  if (!s) return null;
  // "8 months" -> 0.67, "2 years" -> 2, "3" -> 3
  const monthMatch = s.match(/(\d+(?:\.\d+)?)\s*(month|mo)/);
  if (monthMatch) return Number((Number(monthMatch[1]) / 12).toFixed(2));
  const yearMatch = s.match(/(\d+(?:\.\d+)?)\s*(year|yr|y)/);
  if (yearMatch) return Number(yearMatch[1]);
  const bare = parseNumber(s);
  return bare;
}

function normaliseSex(v) {
  const s = String(v || '').toLowerCase().trim();
  if (!s) return '';
  if (/^m|male|neutered/.test(s) && !/fem/.test(s)) return 'Male';
  if (/^f|female|spay/.test(s)) return 'Female';
  return String(v).trim();
}

/**
 * Parse an uploaded buffer into candidate dog rows plus per-row validation.
 * Never throws on bad data -- it reports.
 *
 * @returns {{rows:Array, errors:Array, warnings:Array, headerMap:object, unmatchedHeaders:string[], totalRows:number}}
 */
export function parseRoster(buffer, filename = '') {
  const result = { rows: [], errors: [], warnings: [], headerMap: {}, unmatchedHeaders: [], totalRows: 0 };

  let workbook;
  try {
    workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  } catch (err) {
    result.errors.push({ row: null, message: `Could not read the file: ${err.message}. Upload a .csv or .xlsx export.` });
    return result;
  }

  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    result.errors.push({ row: null, message: 'The workbook has no sheets.' });
    return result;
  }

  const sheet = workbook.Sheets[sheetName];
  const table = XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: false, defval: '' });
  return parseRosterFromTable(table);
}

/**
 * Parse an already-materialised 2D table (header row + body). Used by file
 * upload and by the Arcade Google Sheets sync path.
 */
export function parseRosterFromTable(table) {
  const result = { rows: [], errors: [], warnings: [], headerMap: {}, unmatchedHeaders: [], totalRows: 0 };

  if (!table?.length) {
    result.errors.push({ row: null, message: 'The sheet is empty.' });
    return result;
  }

  const headers = table[0].map((h) => String(h || ''));
  const { map, unmatched } = buildHeaderMap(headers);
  result.headerMap = map;
  result.unmatchedHeaders = unmatched;

  const missingRequired = REQUIRED.filter((f) => map[f] === undefined);
  if (missingRequired.length) {
    result.errors.push({
      row: 1,
      message: `Missing required column: ${missingRequired.join(', ')}. Found headers: ${headers.filter(Boolean).join(', ') || '(none)'}.`,
    });
    return result;
  }

  const noteCols = ['intake_notes', 'medical_notes', 'behavior_notes'].filter((f) => map[f] !== undefined);
  if (!noteCols.length) {
    result.warnings.push({
      row: 1,
      message: 'No intake, medical or behaviour note columns were found. Every dog will import with an empty profile and every tag will read "unknown".',
    });
  }

  const body = table.slice(1);
  result.totalRows = body.length;
  const seenNames = new Map();

  body.forEach((row, i) => {
    const rowNumber = i + 2; // 1-indexed with header
    const cells = Array.isArray(row) ? row : [];
    const isBlank = cells.every((c) => String(c ?? '').trim() === '');
    if (isBlank) return;

    const name = cell(cells, map.name);
    if (!name) {
      result.errors.push({ row: rowNumber, message: 'Row skipped: no dog name.' });
      return;
    }

    const age = parseAge(cell(cells, map.age));
    const weight = parseNumber(cell(cells, map.weight));

    if (map.age !== undefined && cell(cells, map.age) && age === null) {
      result.warnings.push({ row: rowNumber, message: `${name}: could not read age "${cell(cells, map.age)}", importing as unrecorded.` });
    }
    if (map.weight !== undefined && cell(cells, map.weight) && weight === null) {
      result.warnings.push({ row: rowNumber, message: `${name}: could not read weight "${cell(cells, map.weight)}", importing as unrecorded.` });
    }

    const key = name.toLowerCase();
    if (seenNames.has(key)) {
      result.warnings.push({ row: rowNumber, message: `Duplicate name "${name}" (also on row ${seenNames.get(key)}). Both imported; rename one to tell them apart.` });
    } else {
      seenNames.set(key, rowNumber);
    }

    let intakeDate = cell(cells, map.intake_date);
    if (intakeDate && /^\d{5}$/.test(intakeDate)) {
      const d = new Date(Date.UTC(1899, 11, 30) + Number(intakeDate) * 86400000);
      intakeDate = d.toISOString().slice(0, 10);
    } else if (intakeDate) {
      const d = new Date(intakeDate);
      if (!Number.isNaN(d.getTime())) intakeDate = d.toISOString().slice(0, 10);
    }

    const dog = {
      name,
      age,
      breed: cell(cells, map.breed),
      sex: normaliseSex(cell(cells, map.sex)),
      weight,
      size: cell(cells, map.size),
      photo: cell(cells, map.photo),
      intake_date: intakeDate,
      intake_notes: cell(cells, map.intake_notes),
      medical_notes: cell(cells, map.medical_notes),
      behavior_notes: cell(cells, map.behavior_notes),
      sourceRow: rowNumber,
    };

    const hasNotes = dog.intake_notes || dog.medical_notes || dog.behavior_notes;
    if (!hasNotes) {
      result.warnings.push({ row: rowNumber, message: `${name}: no notes of any kind. Every tag will import as "unknown" and the compatibility score will show low confidence.` });
    }

    result.rows.push(dog);
  });

  if (!result.rows.length && !result.errors.length) {
    result.errors.push({ row: null, message: 'No usable dog rows found in the file.' });
  }

  return result;
}

/** The template we hand shelters, so the demo has a known-good starting file. */
export const TEMPLATE_HEADERS = [
  'Name', 'Age', 'Breed', 'Sex', 'Weight', 'Size', 'Photo URL',
  'Intake Date', 'Intake Notes', 'Medical Notes', 'Behavior Notes',
];

export function buildTemplateCsv() {
  const example = [
    'Rosie', '4', 'Labrador mix', 'Female', '58', 'Large', '',
    '2026-07-14', 'Owner surrender, moving abroad.',
    'Spayed, up to date on vaccines. No known medical issues.',
    'Great with cats and other dogs. Gentle with children. Fully house trained. Walks well on leash.',
  ];
  const esc = (v) => (/[",\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v);
  return `${TEMPLATE_HEADERS.join(',')}\n${example.map(esc).join(',')}\n`;
}
