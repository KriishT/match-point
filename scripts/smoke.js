// End-to-end flow test. Boots a real server, walks every user journey in the
// brief, and asserts the behaviours that are easy to regress -- especially the
// honesty rules (unknown tags never become claims, unknown-heavy dogs never
// score high) and the edge cases (duplicate swipe, declined request, empty
// shelter, dog with no notes).
//
//   npm run smoke
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.SMOKE_PORT || 5311);
const BASE = `http://localhost:${PORT}`;

let pass = 0;
const failures = [];

function check(label, condition, detail = '') {
  if (condition) { pass += 1; console.log(`  ok   ${label}`); }
  else { failures.push(label); console.log(`  FAIL ${label}${detail ? `\n         ${detail}` : ''}`); }
}

function section(title) { console.log(`\n${title}`); }

async function api(pathname, { method = 'GET', token, body, raw } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body && !raw) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}${pathname}`, {
    method,
    headers,
    body: raw ? body : body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
  return { status: res.status, body: json, text };
}

async function waitForServer(timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return true;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function main() {
  // Reset to a known demo state so assertions are deterministic.
  await new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['server/lib/seed.js', '--force'], { cwd: ROOT, stdio: 'ignore' });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`seed exited ${code}`))));
    p.on('error', reject);
  });

  const server = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const serverLog = [];
  server.stdout.on('data', (d) => serverLog.push(String(d)));
  server.stderr.on('data', (d) => serverLog.push(String(d)));

  try {
    if (!(await waitForServer())) throw new Error(`Server never became healthy.\n${serverLog.join('')}`);

    // ---------------------------------------------------------------- ADOPTER
    section('Adopter signup + validation');

    const badSignup = await api('/api/auth/adopter/signup', {
      method: 'POST',
      body: { email: 'not-an-email', password: 'short', housing: 'castle', hours_away: 99, experience: 'guru', activity: 'extreme' },
    });
    check('invalid signup rejected with 400', badSignup.status === 400, `got ${badSignup.status}`);
    check('field-level errors returned', Boolean(badSignup.body?.fields?.email && badSignup.body?.fields?.password && badSignup.body?.fields?.housing),
      JSON.stringify(badSignup.body?.fields));

    const newEmail = `judge${Date.now()}@example.com`;
    const signup = await api('/api/auth/adopter/signup', {
      method: 'POST',
      body: {
        email: newEmail, password: 'hackathon2026', name: 'Judge Adopter',
        housing: 'house', yard: true, hours_away: 5, experience: 'experienced', activity: 'high',
        pets: [{ species: 'cat', note: 'elderly' }], has_kids: true, kids: [{ age: 7 }],
        dealbreakers: 'no resource guarding',
      },
    });
    check('valid signup returns 201 + token', signup.status === 201 && Boolean(signup.body?.token), `got ${signup.status}`);
    check('duplicate email rejected',
      (await api('/api/auth/adopter/signup', { method: 'POST', body: { email: newEmail, password: 'hackathon2026', name: 'Dup', housing: 'house', yard: true, hours_away: 5, experience: 'some', activity: 'low', pets: [], has_kids: false, kids: [], dealbreakers: '' } })).status === 400);

    const login = await api('/api/auth/adopter/login', { method: 'POST', body: { email: 'tkriish@gmail.com', password: 'demo1234' } });
    check('demo adopter can log in', login.status === 200 && Boolean(login.body?.token), `got ${login.status}`);
    const adopterToken = login.body.token;

    check('wrong password rejected',
      (await api('/api/auth/adopter/login', { method: 'POST', body: { email: 'tkriish@gmail.com', password: 'nope' } })).status === 401);
    check('unauthenticated deck blocked', (await api('/api/deck')).status === 401);

    // ------------------------------------------------------------------- DECK
    section('Swipe deck');
    const deck = await api('/api/deck', { token: adopterToken });
    check('deck loads', deck.status === 200 && Array.isArray(deck.body?.cards), `got ${deck.status}`);
    check('deck sorted best-first', deck.body.cards.every((c, i, a) => i === 0 || a[i - 1].match.score >= c.match.score));
    check('every card leads with a score', deck.body.cards.every((c) => Number.isFinite(c.match.score)));
    check('every card carries top reasons', deck.body.cards.every((c) => Array.isArray(c.match.topReasons) && c.match.topReasons.length > 0));

    const byName = Object.fromEntries(deck.body.cards.map((c) => [c.dog.name, c]));

    check('Ghost (no notes at all) has every tag unknown',
      Object.values(byName.Ghost.dog.tags).every((t) => t.value === 'unknown'));
    check('Ghost does not get a false-high score', byName.Ghost.match.score < 60, `score ${byName.Ghost.match.score}`);
    check('Ghost is flagged low confidence', byName.Ghost.match.confidenceLabel === 'low', byName.Ghost.match.confidenceLabel);

    check('Biscuit cat tag is unknown, not guessed', byName.Biscuit.dog.tags.good_with_cats.value === 'unknown');
    check('Biscuit surfaces the cat unknown as a concern',
      byName.Biscuit.match.concerns.some((c) => c.kind === 'unknown' && /cat/i.test(c.text)));
    check('Biscuit headline names the mismatch', /cat/i.test(byName.Biscuit.match.headline), byName.Biscuit.match.headline);

    check('Tank violates the stated dealbreaker and is capped', byName.Tank.match.score <= 25, `score ${byName.Tank.match.score}`);
    check('Rocket (not cat safe) scored below cat-unknown Biscuit', byName.Rocket.match.score < byName.Biscuit.match.score);
    check('draft dogs are not in the adopter deck', !byName.Marigold && !byName.Nala);

    // every known tag must carry evidence -- the auditability guarantee
    const missingEvidence = [];
    for (const c of deck.body.cards) {
      for (const [k, t] of Object.entries(c.dog.tags)) {
        if (t.value !== 'unknown' && (!t.evidence || t.evidence.length === 0)) missingEvidence.push(`${c.dog.name}.${k}`);
      }
    }
    check('every non-unknown tag cites evidence', missingEvidence.length === 0, missingEvidence.join(', '));

    // ----------------------------------------------------------------- SWIPES
    section('Swiping');
    const biscuitId = byName.Biscuit.dog.id;
    const swipe1 = await api('/api/swipe', { method: 'POST', token: adopterToken, body: { dog_id: biscuitId, direction: 'right' } });
    check('first swipe recorded', swipe1.status === 201 && swipe1.body.duplicate === false, `got ${swipe1.status}`);
    const swipe2 = await api('/api/swipe', { method: 'POST', token: adopterToken, body: { dog_id: biscuitId, direction: 'right' } });
    check('duplicate swipe is idempotent, not an error', swipe2.status === 200 && swipe2.body.duplicate === true);
    check('swiped dog leaves the deck',
      !(await api('/api/deck', { token: adopterToken })).body.cards.some((c) => c.dog.id === biscuitId));
    check('swiping an unknown dog 404s',
      (await api('/api/swipe', { method: 'POST', token: adopterToken, body: { dog_id: 'dog_nope', direction: 'left' } })).status === 404);

    // ------------------------------------------------------------------- CHAT
    section('Chat grounding');
    const open = await api(`/api/chat/${biscuitId}/open`, { method: 'POST', token: adopterToken });
    check('chat opens', open.status === 200 && open.body.chat.messages.length > 0, `got ${open.status}`);
    const openingText = open.body.chat.messages.map((m) => m.text).join('\n');
    check('assistant opens by naming the mismatch itself', /cat/i.test(openingText), openingText.slice(0, 160));
    check('assistant explains what "not recorded" means', /not recorded|hasn't recorded|has not been tested/i.test(openingText));

    const catQ = await api(`/api/chat/${biscuitId}/message`, { method: 'POST', token: adopterToken, body: { text: 'is he safe with my cat?' } });
    const catAnswer = catQ.body.chat.messages.at(-1).text;
    check('unknown tag answered with an explicit "hasn\'t recorded"', /hasn't recorded|has not recorded/i.test(catAnswer), catAnswer.slice(0, 160));
    check('assistant refuses to guess', /not going to guess|won't infer|than guess/i.test(catAnswer), catAnswer.slice(0, 200));

    // The assistant may append a "ready to request a meet?" nudge after the
    // answer, so assert over the recent turn rather than only the last message.
    const medQ = await api(`/api/chat/${biscuitId}/message`, { method: 'POST', token: adopterToken, body: { text: 'any health problems?' } });
    const medAnswer = medQ.body.chat.messages.slice(-3).map((m) => m.text).join(' ');
    check('known tag answered and quotes the note', /no known medical issues/i.test(medAnswer), medAnswer.slice(0, 160));

    const offQ = await api(`/api/chat/${biscuitId}/message`, { method: 'POST', token: adopterToken, body: { text: 'what is his favourite toy?' } });
    const offAnswer = offQ.body.chat.messages.map((m) => m.text).slice(-3).join(' ');
    check('off-file question does not invent an answer', /only answer from what the shelter wrote|don't see anything in the file/i.test(offAnswer), offAnswer.slice(0, 160));

    const emptyMsg = await api(`/api/chat/${biscuitId}/message`, { method: 'POST', token: adopterToken, body: { text: '   ' } });
    check('empty message rejected', emptyMsg.status === 400);

    // Chat against a fully-unknown dog
    const ghostId = byName.Ghost.dog.id;
    await api(`/api/chat/${ghostId}/open`, { method: 'POST', token: adopterToken });
    const ghostQ = await api(`/api/chat/${ghostId}/message`, { method: 'POST', token: adopterToken, body: { text: 'is she good with kids and other dogs?' } });
    const ghostAnswer = ghostQ.body.chat.messages.slice(-2).map((m) => m.text).join(' ');
    check('all-unknown dog answers honestly on every topic', /hasn't recorded|has not recorded/i.test(ghostAnswer), ghostAnswer.slice(0, 160));

    // ---------------------------------------------------------------- REQUEST
    section('Meet-and-greet request');
    const reqRes = await api('/api/requests', { method: 'POST', token: adopterToken, body: { dog_id: biscuitId, note: 'Happy to bring my cat carrier.' } });
    check('request created', reqRes.status === 201 && reqRes.body.request.status === 'pending', `got ${reqRes.status}`);
    check('request captures the chat summary', Boolean(reqRes.body.request.chat_summary));
    check('request captures open concerns', reqRes.body.request.concerns.length > 0);
    const requestId = reqRes.body.request.id;

    const dupReq = await api('/api/requests', { method: 'POST', token: adopterToken, body: { dog_id: biscuitId } });
    check('duplicate request does not create a second row', dupReq.body.duplicate === true);

    const adopterReqs = await api('/api/requests', { token: adopterToken });
    check('adopter can see their request status', adopterReqs.body.requests.some((r) => r.id === requestId && r.status === 'pending'));

    // ---------------------------------------------------------------- SHELTER
    section('Shelter review + approval');
    const shLogin = await api('/api/auth/shelter/login', { method: 'POST', body: { email: 'kriish2205@gmail.com', password: 'petzen2026' } });
    check('shelter can log in', shLogin.status === 200, `got ${shLogin.status}`);
    const shToken = shLogin.body.token;

    check('adopter token cannot reach shelter routes', (await api('/api/shelter/dashboard', { token: adopterToken })).status === 401);

    const dash = await api('/api/shelter/dashboard', { token: shToken });
    check('dashboard lists dogs with extraction status', dash.status === 200 && dash.body.dogs.length >= 12, `got ${dash.body?.dogs?.length}`);
    check('dashboard reports draft vs live', dash.body.counts.draft >= 1 && dash.body.counts.live >= 1);
    check('dashboard counts pending requests', dash.body.counts.pendingRequests >= 1);

    // Staff correct an extracted tag
    const marigold = dash.body.dogs.find((d) => d.name === 'Marigold');
    check('Marigold starts as an unreviewed draft', marigold.status === 'draft');
    const edit = await api(`/api/shelter/dogs/${marigold.id}`, {
      method: 'PUT', token: shToken,
      body: { tags: { good_with_cats: true, resource_guarding: false }, regenerate_summary: true },
    });
    check('staff edit accepted', edit.status === 200, `got ${edit.status}`);
    check('edited tag persisted', edit.body.dog.tags.good_with_cats.value === true);
    check('edit is attributed in an audit trail', edit.body.dog.edits.some((e) => e.field === 'good_with_cats' && e.from === 'unknown' && e.to === true));
    check('summary regenerated from the corrected tags', /does well with cats/i.test(edit.body.dog.summary.behavior), edit.body.dog.summary.behavior.slice(0, 120));

    const badEdit = await api(`/api/shelter/dogs/${marigold.id}`, { method: 'PUT', token: shToken, body: { tags: { good_with_cats: 'maybe' } } });
    check('invalid tag value rejected', badEdit.status === 400);

    const pub = await api(`/api/shelter/dogs/${marigold.id}/publish`, { method: 'POST', token: shToken, body: { live: true } });
    check('publish flips draft to live', pub.status === 200 && pub.body.dog.status === 'live');
    check('published dog now appears in the adopter deck',
      (await api('/api/deck', { token: adopterToken })).body.cards.some((c) => c.dog.name === 'Marigold'));

    // Approval queue
    const queue = await api('/api/shelter/requests', { token: shToken });
    check('approval queue shows the request', queue.status === 200 && queue.body.requests.some((r) => r.id === requestId));
    const queued = queue.body.requests.find((r) => r.id === requestId);
    check('queue shows the adopter profile', Boolean(queued.adopter?.housing && queued.adopter?.experience));
    check('queue shows what came up in chat', Boolean(queued.chat_summary));

    // ---------------------------------------------------------------- ARCADE
    section('Arcade integration (approval-triggered)');
    const arcadeHealth = await api('/api/arcade/health');
    check('arcade health endpoint responds', arcadeHealth.status === 200);
    check('arcade health states configured/simulated clearly', ['live', 'simulated', 'error'].includes(arcadeHealth.body.mode));
    check('unconfigured arcade explains itself', arcadeHealth.body.configured || arcadeHealth.body.problems.length > 0);

    const approve = await api(`/api/shelter/requests/${requestId}/approve`, {
      method: 'POST', token: shToken, body: { location: 'Pet Zen Rescue, Buffalo' },
    });
    check('approval succeeds', approve.status === 200 && approve.body.request.status === 'approved', `got ${approve.status}`);
    check('approval records a calendar attempt', Boolean(approve.body.integration?.calendar));
    check('approval records a sheets attempt', Boolean(approve.body.integration?.sheets));
    check('integration result never fakes success when unconfigured',
      arcadeHealth.body.configured || (approve.body.integration.calendar.ok === false && /not set/i.test(approve.body.integration.calendar.message || '')),
      JSON.stringify(approve.body.integration.calendar).slice(0, 200));
    check('calendar carries a proposed slot the shelter can adjust',
      Boolean(approve.body.integration.calendar.proposed?.start && approve.body.integration.calendar.proposed?.attendees?.length));

    const reApprove = await api(`/api/shelter/requests/${requestId}/approve`, { method: 'POST', token: shToken });
    check('re-approving is safe (no duplicate calendar event)', reApprove.body.alreadyDecided === true);

    check('adopter sees the approved status',
      (await api('/api/requests', { token: adopterToken })).body.requests.find((r) => r.id === requestId)?.status === 'approved');

    // ---------------------------------------------------------------- DECLINE
    section('Decline path');
    const juniper = (await api('/api/deck', { token: adopterToken })).body.cards.find((c) => c.dog.name === 'Juniper');
    const req2 = await api('/api/requests', { method: 'POST', token: adopterToken, body: { dog_id: juniper.dog.id } });
    const decline = await api(`/api/shelter/requests/${req2.body.request.id}/decline`, {
      method: 'POST', token: shToken, body: { note: 'Already has an adoption pending.' },
    });
    check('decline succeeds', decline.status === 200 && decline.body.request.status === 'declined');
    const declinedForAdopter = (await api('/api/requests', { token: adopterToken })).body.requests.find((r) => r.id === req2.body.request.id);
    check('adopter sees declined status, not a silent void', declinedForAdopter?.status === 'declined');
    check('adopter sees the shelter reason', /adoption pending/i.test(declinedForAdopter?.decision_note || ''));
    check('declining twice is rejected',
      (await api(`/api/shelter/requests/${req2.body.request.id}/decline`, { method: 'POST', token: shToken })).status === 400);

    // ---------------------------------------------------------------- ADOPT
    section('Mark adopted');
    const cloverCard = (await api('/api/deck', { token: adopterToken })).body.cards.find((c) => c.dog.name === 'Clover');
    check('Clover is live on the deck before adoption', Boolean(cloverCard));
    const pendingAdopt = await api('/api/requests', { method: 'POST', token: adopterToken, body: { dog_id: cloverCard.dog.id } });
    check('pending request exists for dog about to be adopted', pendingAdopt.status === 201 && pendingAdopt.body.request.status === 'pending');
    const adopt = await api(`/api/shelter/dogs/${cloverCard.dog.id}/adopt`, { method: 'POST', token: shToken });
    check('adopt marks dog adopted', adopt.status === 200 && adopt.body.dog.status === 'adopted', `got ${adopt.status}`);
    check('adopt records adopted_at', Boolean(adopt.body.dog.adopted_at));
    check('adopt closes pending requests', adopt.body.closedRequests === 1);
    check('adopted dog leaves the adopter deck',
      !(await api('/api/deck', { token: adopterToken })).body.cards.some((c) => c.dog.name === 'Clover'));
    const closedReq = (await api('/api/requests', { token: adopterToken })).body.requests.find((r) => r.id === pendingAdopt.body.request.id);
    check('adopter sees pending request closed after adoption', closedReq?.status === 'declined');
    check('dashboard counts adopted dogs',
      (await api('/api/shelter/dashboard', { token: shToken })).body.counts.adopted >= 1);
    const reAdopt = await api(`/api/shelter/dogs/${cloverCard.dog.id}/adopt`, { method: 'POST', token: shToken });
    check('re-adopting is idempotent', reAdopt.status === 200 && reAdopt.body.alreadyAdopted === true);
    const restore = await api(`/api/shelter/dogs/${cloverCard.dog.id}/publish`, { method: 'POST', token: shToken, body: { live: true } });
    check('publish can return adopted dog to live', restore.status === 200 && restore.body.dog.status === 'live');

    // ----------------------------------------------------------------- UPLOAD
    section('Roster upload');
    const goodCsv = [
      'Name,Age,Breed,Sex,Weight,Photo URL,Intake Date,Intake Notes,Medical Notes,Behavior Notes',
      'Pippin,2,Corgi mix,Male,28,,2026-08-20,Owner surrender.,No known medical issues.,"Great with cats and other dogs. House trained. Moderate energy, enjoys daily walks."',
      'Shadow,5,Unknown,Female,,,2026-08-21,Stray intake no records available.,,',
    ].join('\n');

    const form = new FormData();
    form.append('roster', new Blob([goodCsv], { type: 'text/csv' }), 'roster.csv');
    const up = await fetch(`${BASE}/api/shelter/upload`, { method: 'POST', headers: { Authorization: `Bearer ${shToken}` }, body: form });
    const upBody = await up.json();
    check('csv upload imports rows', up.status === 201 && upBody.imported === 2, JSON.stringify(upBody).slice(0, 200));
    check('sparse row warns that everything imported unknown',
      upBody.warnings.some((w) => /every tag unknown|no notes of any kind/i.test(w.message)),
      JSON.stringify(upBody.warnings).slice(0, 240));
    check('imported dogs land as drafts (review before live)',
      (await api('/api/shelter/dashboard', { token: shToken })).body.dogs.filter((d) => ['Pippin', 'Shadow'].includes(d.name)).every((d) => d.status === 'draft'));

    const dash2 = await api('/api/shelter/dashboard', { token: shToken });
    const pippin = dash2.body.dogs.find((d) => d.name === 'Pippin');
    check('extraction ran on upload', pippin.tags.good_with_cats.value === true && pippin.tags.house_trained.value === true);
    const shadow = dash2.body.dogs.find((d) => d.name === 'Shadow');
    check('sparse upload stays unknown', Object.values(shadow.tags).every((t) => t.value === 'unknown'));

    const badForm = new FormData();
    badForm.append('roster', new Blob(['Colour,Sound\nred,woof'], { type: 'text/csv' }), 'bad.csv');
    const badUp = await fetch(`${BASE}/api/shelter/upload`, { method: 'POST', headers: { Authorization: `Bearer ${shToken}` }, body: badForm });
    check('roster without a name column is rejected with a clear error', badUp.status === 400);
    const badUpBody = await badUp.json();
    check('rejection names the missing column', /name/i.test(JSON.stringify(badUpBody)), JSON.stringify(badUpBody).slice(0, 200));

    const wrongType = new FormData();
    wrongType.append('roster', new Blob(['not a spreadsheet'], { type: 'application/pdf' }), 'notes.pdf');
    const wrongRes = await fetch(`${BASE}/api/shelter/upload`, { method: 'POST', headers: { Authorization: `Bearer ${shToken}` }, body: wrongType });
    check('non-spreadsheet upload rejected', wrongRes.status === 400);

    // ------------------------------------------------------------------ MISC
    section('Assets and misc');
    const photo = await fetch(`${BASE}/api/photo/biscuit.svg`);
    check('placeholder portrait renders', photo.ok && (photo.headers.get('content-type') || '').includes('svg'));
    const template = await fetch(`${BASE}/api/template.csv`);
    check('roster template downloads', template.ok);
    check('unknown api route 404s', (await api('/api/nope')).status === 404);
  } finally {
    server.kill();
  }

  console.log(`\n${'='.repeat(58)}`);
  console.log(`${pass} passed, ${failures.length} failed`);
  if (failures.length) {
    console.log('\nFailed:');
    for (const f of failures) console.log(`  - ${f}`);
  }
  process.exit(failures.length ? 1 : 0);
}

main().catch((err) => { console.error('\nSmoke run crashed:', err); process.exit(1); });
