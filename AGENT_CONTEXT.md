# Agent context: Match Point

**Read this first.** This file is written for whichever AI agent (Cursor, Claude Code,
etc.) picks up this project next. It tells you what exists, what's verified, what's
deliberately NOT done, and where to look before you start changing things.

For the human-facing pitch/setup/demo doc, see [README.md](README.md). This file is the
"resume work" doc — status, gotchas, and next steps.

---

## Status: feature-complete for the hackathon brief, unverified against live Arcade

Everything in the original brief is built and passing automated tests. The one thing
**not** verified is a real Google Calendar event / Sheets write, because this environment
has no `ARCADE_API_KEY`. See "What's not done" below — that's the top priority if you're
continuing this work.

- `npm run smoke` → 80/80 API assertions passing
- `node scripts/uiwalk.js` → 47/47 browser assertions passing (Playwright, screenshots in
  `screenshots/`)
- `npm run build` → clean, no errors
- Not a git repo yet — nothing has been committed. Consider `git init` before further work
  so history exists.

Run both suites after any change to `server/lib/*` or `client/src/*` before assuming
something works. They're fast (smoke ~5s, uiwalk ~30-40s) and they catch real bugs — see
"Bugs the test suites actually caught" below, which is the reason they exist.

---

## Quick orientation

```
npm install
npm run serve            # build client + start server on :5174
npm run dev               # vite (:5173) + API (:5174) with hot reload, proxied
npm run seed               # reset demo data
npm run smoke               # API test suite
node scripts/uiwalk.js       # browser test suite (needs: npx playwright install chromium)
```

Demo logins: `tkriish@gmail.com` / `demo1234` (adopter), `kriish2205@gmail.com` /
`petzen2026` (shelter staff).

---

## What's not done / needs a human

1. **Live Arcade verification.** `server/lib/arcade.js` is built against the real
   `@arcadeai/arcadejs` SDK and its error-shaping (401/403/404/network) has been exercised
   against the actual `api.arcade.dev` endpoint with a deliberately bad key — so the
   error paths are real, not guessed. But nobody has approved a request with a *valid* key
   and watched a real Google Calendar event and Sheets row appear. To do that:
   - Get an Arcade API key, set `ARCADE_API_KEY`, `ARCADE_USER_ID`,
     `MATCHPOINT_SHEET_ID` in `.env` (copy from `.env.example`).
   - Load the shelter dashboard — the Arcade status banner will report live tool schemas
     and any auth problems before you approve anything.
   - Approve a request in the shelter queue and confirm the calendar link + sheet row are
     real.
   - If Arcade has renamed `GoogleCalendar.CreateEvent` or
     `GoogleSheets.CreateOrEditSpreadsheet` since this was built (Aug 2026), the health
     endpoint (`/api/arcade/health`) will say so explicitly rather than failing silently —
     check there first if approval fails.

2. **Not a git repo.** `git init` and an initial commit haven't happened. Do that before
   making further changes so there's a baseline to diff against.

3. **No real photo storage.** Dog photos are either a placeholder SVG
   (`/api/photo/:slug.svg`, generated deterministically from the dog's name) or whatever
   URL was in the spreadsheet. There's no upload-an-image flow. If a real shelter needs to
   upload photos directly rather than link them, that's unbuilt.

4. **Single JSON file as the datastore** (`server/data/db.json`, atomic writes, debounced
   flush). Fine for a demo, not for concurrent multi-shelter production use. `store.js` is
   written so swapping in Postgres only touches that one file — every caller goes through
   `db.data.<collection>` and `db.save()`.

---

## Non-obvious things to know before you touch the code

### The extraction/chat engine is a rule engine, not an LLM — this is deliberate

`server/lib/extract.js` and `server/lib/chat.js` do NOT call an LLM. This was a conscious
choice, not a shortcut, because the brief has a hard requirement: **a tag must never be
inferred from silence in the notes** ("if the notes don't mention cats, good_with_cats =
unknown, full stop... a confidently wrong tag is worse than no data").

A rule engine can *prove* that rule — every non-unknown tag stores the verbatim sentence
that produced it (`tag.evidence`), auditable by shelter staff in the UI. An LLM can only be
asked nicely not to hallucinate, which is a weaker guarantee for exactly the property this
product is built to demonstrate.

**If you're tempted to swap this for an LLM call:** you can, but preserve the evidence-
citation contract (`{ value: true|false|'unknown', evidence: [...], mentioned: bool }` per
tag) and keep the eval harness in `scripts/smoke.js` (search for "never guess a tag from
silence" / "unknown" assertions) passing. Those tests are the actual spec.

### Scoring: confidence is measured only over dog-dependent factors

In `server/lib/scoring.js`, `add(weight, fit, confidence, dogDependent)` — the last
argument matters. Adopter-only factors (hours away, housing type) are marked
`dogDependent: false` so they don't inflate confidence when the *dog's* file is empty.
Without this, a fully-specified adopter profile could mask a zero-notes dog and produce a
false-high score. There's a regression test for this exact scenario in both `smoke.js` and
inline comments in `scoring.js` — don't remove the `dogDependent` flag without
re-verifying a zero-notes dog still scores ~50% at low confidence.

### Dealbreakers are capped, not averaged

An adopter's stated dealbreaker that the shelter's notes can't verify caps the score at 68%
(`dealbreakerUnverified` in `scoring.js`), regardless of how many *other* factors are
positive. This was a bug fix during self-review — averaging let four easy passes bury one
unverifiable dealbreaker. If you touch the scoring aggregate, re-run the "restrictive
adopter" scenario (search `scoring.js` comments for `dealbreakerUnverified`).

### DogPhoto component: always pass `size`, never raw `className="thumb"` + inline style

`client/src/components/ui.jsx` — `DogPhoto` has two modes. Pass `size={N}` for a fixed
square thumbnail (the wrapper clips and sizes; the `<img>` fills it via `object-fit:
cover`). The old pattern of `className="thumb" style={{ width, height }}` on the photo
directly was a real bug during self-review — a large source image ignored the inline style
and blew out the entire chat layout, because `.thumb` sizing was only ever scoped to
`.listrow` in CSS. Every call site was migrated; don't reintroduce the old pattern.

### Signup wizard: buttons need distinct `key`s across steps

`client/src/pages/AdopterAuth.jsx` — the "Continue" and "Create account" buttons occupy
the same JSX position across wizard steps. Without distinct `key` props, React reuses one
DOM node and can flip `type="button"` to `type="submit"` mid-click, causing the form to
submit early with default (unfilled) household data. There's a `key="next"` /
`key="create"` fix plus a defensive `if (step !== STEPS.length - 1) return;` guard in
`submit()`. Don't remove either — they cover the same bug from two angles.

### `Field` component wires `htmlFor` automatically — don't hand-roll `<label>`

`client/src/components/ui.jsx` — `Field` auto-generates an id via `React.useId()` and
clones its single native-input child to attach `id`/`aria-describedby`. This is required
for `getByLabel()` to work in tests and for real accessibility (label click focuses the
input). If a new form field doesn't get this wired, check that it has exactly one native
`<input>`/`<select>`/`<textarea>` child and no wrapping `<div>` between `Field` and the
control.

### `color-scheme: dark` is load-bearing

`client/src/styles.css` `:root` — without this, native controls (`<input
type="datetime-local">`, file pickers, scrollbars) render white-on-black on the dark theme
by default in Chromium. This was a real visual bug caught by screenshot review, not by any
automated assertion — the API/DOM tests can't see color.

---

## File map (see README.md Architecture section too)

```
server/
  index.js          Express routes, auth/session, validation, request wiring
  lib/extract.js     notes -> {tags, summary, confidence}   <- the honesty core, read first
  lib/scoring.js     (adopter, dog) -> {score, reasons, confidence}
  lib/chat.js        grounded per-dog assistant (topic router + evidence-quoting)
  lib/arcade.js      Calendar + Sheets via @arcadeai/arcadejs, runtime schema discovery
  lib/ingest.js       CSV/XLSX -> dog rows, fuzzy header matching, validation
  lib/store.js        JSON-file datastore: db.data.<collection>, db.save()
  lib/seed.js         demo data (12 dogs, deliberately varied note quality)
  lib/env.js           minimal .env loader (no dotenv dependency)
client/src/
  App.jsx             router + session context
  api.js              fetch wrapper, typed ApiError with .fields for inline form errors
  pages/*.jsx         one file per route
  components/ui.jsx   shared primitives (DogPhoto, ScoreNumber, Reasons, TagGrid, Field...)
  components/ProfileFields.jsx   the household-profile form, shared by signup + edit
  styles.css          the whole design system, no CSS framework
scripts/
  smoke.js            80 API assertions, spawns a real server per run
  uiwalk.js           47 Playwright assertions + screenshots, spawns a real server + browser
```

---

## Design intent, condensed

Two roles: adopter (public signup) and shelter (one login per shelter). Shelters upload a
spreadsheet (the ONLY dog-ingestion path — no per-dog form). Extraction reads free-text
notes once at upload and produces tags that are `true`/`false`/`unknown`, never guessed.
Adopters see a compatibility score with the mismatches/unknowns that drove it down, chat
with a grounded per-dog assistant that opens by naming those mismatches unprompted, and can
request a meet-and-greet. Shelters review/edit extracted profiles before publishing, and
work an approval queue where approval — and only approval — triggers a real Google
Calendar event + Sheets row via Arcade.

If a future change would let a tag get inferred from silence, or let the assistant fill a
gap with breed stereotype, or let anything besides shelter approval write to
Calendar/Sheets — that's a regression against the spec, not a refactor.
