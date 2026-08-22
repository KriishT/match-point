# Match Point

**See why a dog adoption might fail, before you swipe right.**

Every pet-adoption app shows you a good photo and lets you fall in love first. Match Point
shows you the reason a placement might fail *before* you swipe — the mismatch, or the thing
the shelter simply never recorded — and lets you talk it through with an assistant that only
knows what is actually in that dog's file.

Built for the AI Valley × Pet Zen Dog-a-thon, Arcade.dev challenge track.

---

## Quick start

```bash
npm install
npm run serve        # builds the client and starts the server
```

Open <http://localhost:5174>.

| Role | Login |
| --- | --- |
| Adopter | `tkriish@gmail.com` / `demo1234` |
| Shelter staff | `kriish2205@gmail.com` / `petzen2026` |

Demo data (one shelter, 12 dogs, one adopter) is seeded automatically on first run.

```bash
npm run dev     # vite dev server on :5173 + API on :5174, with hot reload
npm run seed    # reset the database back to the demo state
npm run smoke   # 80 end-to-end API assertions
node scripts/uiwalk.js   # 47 browser assertions + screenshots of every flow
```

---

## The rule that makes this work

> If the shelter's notes never mention cats, this app will never tell you the dog is fine
> with cats. It says **not recorded** and counts that against the match.

Every tag is `true`, `false`, or `unknown`, and a tag only becomes `true`/`false` when the
notes actually say so. Silence is always `unknown`. This is enforced in three places:

1. **Extraction** ([`server/lib/extract.js`](server/lib/extract.js)) is a deterministic,
   sentence-level rule engine rather than an LLM call. That is a deliberate trade: the rule
   engine can *prove* the rule, because every non-unknown tag stores the verbatim sentence
   that produced it. Shelter staff can audit it, and it cannot invent a temperament nobody
   observed. Rules are evaluated explicit-unknown → false → true, so "not tested with cats"
   resolves to `unknown`, never to `false`, and a negative observation always beats a
   positive one when two notes disagree.

2. **Scoring** ([`server/lib/scoring.js`](server/lib/scoring.js)) refuses to read silence as
   good news. Confidence is measured *only* over factors that needed knowledge of the dog,
   so a well-specified adopter profile can never mask an empty dog file, and confidence caps
   the displayed percentage. A dog with no notes lands near 50% with a low-confidence badge
   rather than 95% because nothing contradicted us.

3. **Chat** ([`server/lib/chat.js`](server/lib/chat.js)) answers only from tags and notes. It
   quotes the note when it knows something, says *"the shelter hasn't recorded that"* when it
   doesn't, and explicitly refuses to reason from breed.

### What that looks like

```
82% — meets your "no resource guarding" requirement, but Biscuit has not been
      tested with cats, and you have a cat, and you are away about 9 hours a day.
```

The assistant then opens the conversation *itself* with those mismatches, before the adopter
thinks to ask.

---

## Flows

**Adopter** — sign up (3-step profile) → swipe a deck where each card leads with the score
and its top reasons *above* the photo → chat with the dog's assistant → request a
meet-and-greet → see the shelter's decision, including declines with the reason.

**Shelter** — one login per shelter → upload a roster spreadsheet → review and hand-edit any
AI-extracted tag or summary before it goes live → work an approval queue showing each
adopter's profile and what came up in their chat → approve or decline.

A request is never an automatic match. The dog cannot consent, so a person always signs off.

---

## Roster upload

Spreadsheet upload is the only ingestion path — there is no form-per-dog UI. Upload `.csv`
or `.xlsx` with one row per dog, shaped like a PetPoint export:

| Name | Age | Breed | Sex | Weight | Size | Photo URL | Intake Date | Intake Notes | Medical Notes | Behavior Notes |
|---|---|---|---|---|---|---|---|---|---|---|

Column names are matched loosely — `Animal Name`, `name` and `Pet Name` all resolve to the
same field. Download a template from the dashboard, or grab
[`sample-data/petzen-roster.csv`](sample-data/petzen-roster.csv).

Imports land as **drafts**. Nothing is visible to adopters until staff review it.

---

## Arcade.dev integration

On shelter approval — **and only on shelter approval** — the app calls Arcade to:

1. Create a **Google Calendar** meet-and-greet with the adopter and a shelter contact as
   attendees, at a proposed time and location staff can adjust before approving.
2. Append a row to the shelter's **Google Sheets** roster with the new match status.

### Setup

```bash
cp .env.example .env
```

```ini
ARCADE_API_KEY=arc_...            # from https://api.arcade.dev
ARCADE_USER_ID=you@yourshelter.org # the Google account Arcade acts for
MATCHPOINT_SHEET_ID=1AbC...        # from the sheet URL: /spreadsheets/d/<THIS>/edit
```

Restart, then open the shelter dashboard. The **Arcade status banner** reports exactly what
is and is not wired up before you demo it, and offers an authorization link if Google access
has not been granted yet. `GET /api/arcade/health` returns the same thing as JSON.

### Two things worth knowing about the implementation

**Tool names and parameters are verified against Arcade at runtime, not assumed.** Tool
schemas are fetched with `tools.get` and the keys we are about to send are checked against
the live schema. If Arcade renames a parameter, the health endpoint says so in plain English
instead of the call failing with an opaque 400 mid-demo. Tool names are also env-overridable
(`ARCADE_CALENDAR_TOOL`, `ARCADE_SHEETS_TOOL`) so drift never requires a code change.

**Without credentials, the app does not fake success.** It returns `mode: "simulated"` with a
clear reason and the UI badges it as *not real*. A demo that silently pretends to write to
Calendar is worse than one that admits it is unconfigured. Auth failures (401/403) surface as
actionable messages with an authorization link rather than a silent no-op.

The roster write inspects the sheet for the next empty row, then uses `updateCells`
(Arcade rejects `appendCells`), so it never overwrites an existing row. The sheet must
also be granted via Arcade's Drive file picker (`drive.file` scope).

---

## Edge cases handled

| Case | Behaviour |
| --- | --- |
| Dog with no notes at all | Every tag `unknown`, ~50% with a low-confidence badge, never a false high |
| Adopter with no strong matches | Banner stating the best score honestly rather than hiding it |
| Shelter with zero dogs | Explicit empty state for both roles, not a broken page |
| Duplicate swipe | Idempotent, returns a message instead of double-recording |
| Duplicate meet request | Returns the existing request rather than creating a second |
| Declined request | Adopter sees the status and the shelter's reason, never a silent void |
| Broken or missing photo | Falls back to generated placeholder art |
| Malformed spreadsheet | Per-row errors and warnings, with the offending row number |
| Row that imports fully unknown | Explicit warning that no trait was established |
| Re-uploading the same roster | Updates in place; already-reviewed dogs are left untouched |
| Arcade unconfigured / bad key / unauthorized | Distinct, actionable messages for each |

---

## Architecture

```
server/
  index.js          Express API + static client
  lib/extract.js    notes -> tags + summary   (the honesty core)
  lib/scoring.js    adopter x dog -> score + specific reasons
  lib/chat.js       grounded per-dog assistant
  lib/arcade.js     Calendar + Sheets, with runtime schema discovery
  lib/ingest.js     CSV/XLSX parsing and validation
  lib/store.js      JSON-file datastore, atomic writes
client/             React + Vite SPA
scripts/smoke.js    80 API assertions
scripts/uiwalk.js   47 browser assertions (Playwright) + screenshots
```

Auth is a bearer token per session: scrypt-hashed passwords, no plaintext at rest. Data lives
in `server/data/db.json` — swap `store.js` for Postgres without touching callers.

Deliberately no LLM dependency upstream of Arcade: matching and chat run entirely on the
seeded data, so the demo cannot fail on a rate limit or a missing key.
