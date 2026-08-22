# Architecture

Companion to [AGENT_CONTEXT.md](AGENT_CONTEXT.md) (read that first for status/gotchas) and
[README.md](README.md) (human-facing pitch/setup). This file is the technical map: data
flow, module boundaries, API surface, and data model.

---

## Stack

- **Server:** Express (`server/index.js`), single process, no framework beyond Express +
  `multer` (file upload) + `xlsx` (spreadsheet parsing) + `@arcadeai/arcadejs` (Calendar/
  Sheets).
- **Client:** React 18 + Vite, `react-router-dom` for routing, no state management library
  — session lives in a single `SessionContext` in `App.jsx`, page-level state is local
  `useState`.
- **Persistence:** one JSON file (`server/data/db.json`), read into memory on boot, written
  back with a 40ms debounce and atomic rename-on-write. See `server/lib/store.js`.
- **Auth:** bearer token per session, stored in `localStorage` client-side
  (`client/src/api.js`), scrypt-hashed passwords server-side, no external identity
  provider.
- **No LLM dependency** anywhere upstream of Arcade — extraction, scoring, and chat are all
  deterministic code. See AGENT_CONTEXT.md for why.

---

## Request lifecycle (adopter's core loop)

```
POST /api/auth/adopter/signup           -> validateProfile() -> hash password -> session token
GET  /api/deck                          -> scoreDeck(adopter, live dogs not yet swiped/requested)
POST /api/swipe        {dog_id, dir}    -> idempotent swipe record
POST /api/chat/:dogId/open              -> scoreMatch() + openingMessages() (assistant speaks first)
POST /api/chat/:dogId/message {text}    -> replyTo() routes to a topic, answers from dog.tags only
POST /api/requests     {dog_id}         -> creates a pending request, snapshots score+chat summary
GET  /api/requests                      -> adopter's own requests with live status
```

## Request lifecycle (shelter's core loop)

```
POST /api/auth/shelter/login
POST /api/shelter/upload           (multipart, field name "roster")
  -> parseRoster() [ingest.js]     fuzzy header match, per-row validation
  -> extractProfile() per row      [extract.js] tags + summary, confidence
  -> dogs saved as status: 'draft'
GET  /api/shelter/dashboard        -> dogs with unknownCount/editCount for review triage
PUT  /api/shelter/dogs/:id         -> staff overrides a tag; edit is logged to dog.edits[]
POST /api/shelter/dogs/:id/publish -> flips draft -> live, only now visible in adopter deck
GET  /api/shelter/requests         -> approval queue: adopter profile + chat summary per request
POST /api/shelter/requests/:id/approve
  -> arcade.createMeetEvent()      real or simulated Calendar event
  -> arcade.appendRosterRow()      real or simulated Sheets row
  -> request.status = 'approved', request.integration = {calendar, sheets} results
POST /api/shelter/requests/:id/decline
```

**The only place Arcade is called is inside the `/approve` handler.** Nothing else in the
app touches `server/lib/arcade.js`'s write functions. This is intentional per the spec
("Approval is the single trigger... nothing else in the app should create a calendar event
or log a match").

---

## The extraction pipeline in detail

```
dog row (name, intake_notes, medical_notes, behavior_notes, ...)
  │
  ├─ splitSentences() on each note field
  │
  ├─ for each of 8 tags (good_with_cats, good_with_dogs, good_with_kids,
  │  house_trained, leash_reactive, resource_guarding, energy_level, medical_flags):
  │
  │    resolveBoolTag() / resolveEnergy() / resolveMedical()
  │      scans sentences whose topic regex matches
  │      classifies each matching sentence: explicit-unknown > false > true (in that
  │        priority; a negative observation always beats a positive one on conflict)
  │      sentences that mention the topic but match nothing become "mentioned but
  │        unresolved" -> still UNKNOWN, but flagged explicitUnknown for a different
  │        summary sentence than true silence
  │
  ├─ each tag returns { value: true|false|'unknown', evidence: [sentences],
  │    mentioned: bool, explicitUnknown: bool, conflict: bool }
  │
  ├─ knownFraction(tags) -> confidence 0..1 (fraction of 8 tags that are non-unknown)
  │
  └─ buildSummary(dog, tags) -> { health, behavior, unknowns, unknownList }
       plain-English paragraphs generated ONLY from tag values + dog.name,
       never from raw notes directly (staff can still expand raw notes in the UI)
```

Staff edits in `PUT /api/shelter/dogs/:id` write directly into `dog.tags[key].value` and
set `editedByStaff: true`; the evidence array is left as-is (it's provenance, not a claim
staff endorsed the wording). `regenerate_summary: true` re-runs `buildSummary()` against
the (possibly staff-edited) tags.

---

## The scoring pipeline in detail

`scoreMatch(adopter, dog)` in `server/lib/scoring.js` walks a fixed sequence of factors —
species compatibility, kids, energy, housing, hours away, experience-vs-handling-needs,
house training, and parsed dealbreakers — each contributing `{ weight, fit (0..1),
confidence (0..1), dogDependent }` to a weighted aggregate:

```
base       = Σ(weight × fit) / Σ(weight)              -> raw compatibility 0..1
confidence = Σ(weight × confidence) / Σ(weight)        -> but ONLY over dogDependent factors
score      = base × 100, capped by:
               - confidenceCap = 50 + confidence×49    (low confidence can't read as high match)
               - 45 if any high-severity blocker
               - 68 if a dealbreaker is unverified (unknown tag collides with a stated dealbreaker)
               - 22 if a dealbreaker is actually violated
```

Every factor that pushes the score down also pushes a human-readable string into
`positives[]`, `concerns[]`, or `blockers[]` — these become `match.reasons`,
`match.topReasons` (what the swipe card shows above the photo), and the opening lines of
the chat assistant. The score and the explanation are computed from the same pass; there's
no separate "generate an explanation" step that could drift from the number.

`parseDealbreakers(text)` turns free-text adopter dealbreakers into checkable assertions
against tags, dog weight, or dog age via regex matching (see `DEALBREAKER_RULES`,
`SIZE_RULES`, `AGE_RULES`). Anything it can't parse is surfaced as `kind: 'unchecked'` in
concerns — "we could not automatically check X, ask about it in chat" — rather than
silently dropped.

---

## The chat pipeline in detail

`server/lib/chat.js` has no conversation memory beyond the stored message list and no
free-form generation. Every reply is one of:

1. **`openingMessages(adopter, dog, match)`** — always the first thing sent, unprompted.
   Names the top concerns from `match.concerns` before the adopter asks anything.
2. **`replyTo(adopter, dog, match, history, userText)`** — regex-routes the user's text to:
   - meet-and-greet intent → offer to submit, explain it's a request not a match
   - "ask the shelter about X" intent → attach a flagged topic to the eventual request
   - summary intent → re-render the two-section summary
   - alone-time / apartment-living intent → a canned cross-reference against
     `adopter.hours_away` / `adopter.housing` and the relevant tag
   - a known topic (cats, dogs, kids, house training, leash, guarding, energy, medical) →
     `answerTag()`, which quotes `tag.evidence[0]` verbatim when known, or returns the
     "the shelter hasn't recorded that" line when unknown
   - a known fact (age, size, breed, name, intake story) → `factAnswer()`, straight from
     the dog row
   - nothing matched → an explicit refusal listing what the file *does* cover
     (`knownInventory()`), never an invented answer

`summariseChat(chat, dog, match)` produces the digest shelter staff see in the approval
queue — topics discussed, still-open concerns, anything the adopter explicitly asked staff
to confirm.

---

## The Arcade integration in detail

`server/lib/arcade.js` wraps `@arcadeai/arcadejs`. Two behaviors worth understanding before
changing this file:

**Runtime schema verification.** `describeTool(toolName)` calls `client.tools.get()` and
caches the result. Before every `execute()` call, `verifyInput(schema, input)` diffs the
keys we're about to send against the live parameter list and collects warnings (never
drops a field — just warns) if something doesn't match. This means a renamed Arcade
parameter shows up as a warning in the approval result and in `/api/arcade/health`, not as
a mystery 400.

**No silent success.** `execute()` returns `mode: 'simulated'` with an explicit reason
whenever `ARCADE_API_KEY` isn't set — it never fakes a `mode: 'live'` result. Error shaping
(`shapeError()`) turns Arcade's HTTP statuses into actionable `{ code, message, needsAuth,
authUrl }` — 401 → bad key, 403 → not authorized (triggers a follow-up `tools.authorize()`
call to fetch a real auth URL), 404 → tool not found (likely renamed), 429 → rate limited,
network errors → connectivity.

`createMeetEvent()` and `appendRosterRow()` are the only two exported functions that
actually write anything. `health()` is read-only — it fetches tool schemas and checks
authorization status without triggering any write, safe to call on every shelter dashboard
load (which the UI does).

---

## Data model (server/data/db.json shape)

```js
{
  shelters:  [{ id, name, email, password_hash, contact_name, contact_email, address,
                 phone, roster_sheet_id, arcade_user_id, created_at }],
  adopters:  [{ id, name, email, password_hash, housing, floor, yard, hours_away,
                 pets: [{species, note}], has_kids, kids: [{age}], experience, activity,
                 dealbreakers, created_at }],
  dogs:      [{ id, shelter_id, name, age, breed, sex, weight, size, photo, intake_date,
                 intake_notes, medical_notes, behavior_notes,
                 tags: { <8 tag keys>: {value, evidence, mentioned, explicitUnknown,
                                          conflict, details? /* medical only */} },
                 summary: { health, behavior, unknowns, unknownList },
                 confidence, status: 'draft'|'live', reviewed, edits: [{field, from, to,
                 at, by}], created_at, updated_at }],
  swipes:    [{ id, adopter_id, dog_id, direction, at }],
  chats:     [{ id, adopter_id, dog_id, messages: [{role, text, at}], topicsCovered,
                 askedShelter, created_at }],
  requests:  [{ id, adopter_id, dog_id, shelter_id, status: 'pending'|'approved'|'declined',
                 score, confidence, concerns, chat_summary, note, created_at, decided_at,
                 decision_note, integration: {calendar, sheets, at} | null }],
  sessions:  [{ token, role: 'adopter'|'shelter', user_id, created_at }],
  audit:     [{ id, kind, detail, at }],   // trimmed to last 500 entries
}
```

---

## Test suites as living documentation

`scripts/smoke.js` and `scripts/uiwalk.js` are not just regression guards — they encode
the actual acceptance criteria from the brief as executable assertions. When in doubt about
whether a behavior is "correct," check whether there's an assertion for it before assuming.
Notable ones to know about:

- `every non-unknown tag cites evidence` — the auditability guarantee, checked across the
  entire deck, not just one dog.
- `Ghost does not get a false-high score` / `Ghost is flagged low confidence` — the
  zero-notes-dog honesty requirement.
- `assistant refuses to guess` / `off-file question is refused, not invented` — the chat
  grounding requirement.
- `integration result never fakes success when unconfigured` — the Arcade honesty
  requirement.
- `declined status is visible to the adopter, not a silent void` — explicit edge case from
  the brief.
- `uiwalk.js`: `score sits ABOVE the photo, not below it` — a literal pixel-position
  assertion for the one UI requirement that's easy to silently regress in a redesign.

Both suites spawn a real server on a scratch port and tear it down after — they are not
mocked. `uiwalk.js` additionally captures every console error and page exception across the
whole run and fails on any unexpected one (the single expected one is the deliberately
broken photo URL on the seeded dog "Nala").
