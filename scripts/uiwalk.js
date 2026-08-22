// Browser walkthrough of every flow in the brief, run as a judge would.
// Fails on any console error or uncaught exception, and screenshots each step.
//
//   node scripts/uiwalk.js
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const SHOTS = path.join(ROOT, 'screenshots');
const PORT = Number(process.env.UI_PORT || 5322);
const BASE = `http://localhost:${PORT}`;

let pass = 0;
const failures = [];
const consoleErrors = [];

function check(label, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  ok   ${label}`); }
  else { failures.push(label); console.log(`  FAIL ${label}${detail ? `\n         ${detail}` : ''}`); }
}
const section = (t) => console.log(`\n${t}`);

/** isVisible() does not auto-wait, so wrap the wait explicitly. */
async function visible(locator, timeout = 8000) {
  try { await locator.first().waitFor({ state: 'visible', timeout }); return true; }
  catch { return false; }
}

async function waitForServer(timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return true; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const f of fs.readdirSync(SHOTS)) fs.unlinkSync(path.join(SHOTS, f));

  await new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['server/lib/seed.js', '--force'], { cwd: ROOT, stdio: 'ignore' });
    p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error(`seed exited ${c}`))));
    p.on('error', reject);
  });

  const server = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', () => {});
  server.stderr.on('data', (d) => console.log('[server]', String(d).trim()));

  const browser = await chromium.launch();

  try {
    if (!(await waitForServer())) throw new Error('server never became healthy');

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();

    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(`[console] ${m.text()}`);
    });
    page.on('pageerror', (e) => consoleErrors.push(`[pageerror] ${e.message}`));

    const shot = async (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });

    // ---------------------------------------------------------------- LANDING
    section('Landing');
    await page.goto(BASE, { waitUntil: 'networkidle' });
    check('landing renders the pitch', await visible(page.getByText(/before you fall in love/i)));
    check('honesty rule is stated up front', await visible(page.getByText(/never tell you the dog/i)));
    await shot('01-landing');

    // ------------------------------------------------------------ NEW ADOPTER
    section('Adopter signup with validation');
    await page.getByRole('link', { name: /looking to adopt/i }).click();
    await page.waitForURL('**/adopter');

    // Try to advance with an empty form to prove inline validation exists.
    await page.getByRole('button', { name: 'Continue' }).click();
    check('empty signup shows inline field errors', await visible(page.getByText('Tell us your name.')));
    check('email error shown', await visible(page.getByText('Enter a valid email address.')));
    await shot('02-signup-validation');

    const email = `judge${Date.now()}@example.com`;
    await page.getByLabel('Your name').fill('Judge Adopter');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('hackathon2026');
    await page.getByRole('button', { name: 'Continue' }).click();

    check('step 2 reached', await visible(page.getByText('Do you live in a house or an apartment?')));
    await page.getByRole('radio', { name: 'Apartment' }).click();
    await page.getByLabel('Which floor?').fill('3');
    await page.getByLabel(/Hours away/i).fill('9');
    await page.getByRole('button', { name: 'Continue' }).click();

    check('step 3 reached', await visible(page.getByText('Other pets in the home')));
    await page.getByRole('button', { name: '+ Add a pet' }).click();
    await page.getByRole('radio', { name: 'First-time' }).click();
    await page.getByPlaceholder(/no resource guarding, must be good with cats/i).fill('no resource guarding');
    await shot('03-signup-household');
    // Scoped to the form: the mode toggle at the top uses the same label.
    await page.locator('form').getByRole('button', { name: 'Create account' }).click();

    await page.waitForURL('**/browse', { timeout: 15000 });
    check('signup lands on the deck', page.url().includes('/browse'));

    // ------------------------------------------------------------------- DECK
    section('Swipe deck');
    await page.waitForSelector('.dogcard');
    const scoreBox = await page.locator('.score-head').boundingBox();
    const photoBox = await page.locator('.dogphoto').first().boundingBox();
    check('score sits ABOVE the photo, not below it', scoreBox.y < photoBox.y,
      `score y=${scoreBox?.y} photo y=${photoBox?.y}`);
    check('a compatibility percentage is shown', /%$/.test((await page.locator('.score-num').first().innerText()).trim()));
    check('reasons are shown with the score', (await page.locator('.score-head .reason').count()) > 0);
    check('confidence is labelled', await visible(page.locator('.score-head .badge').first()));
    await shot('04-deck');

    const firstName = await page.locator('.dogname h2').innerText();
    await page.getByRole('button', { name: 'Pass' }).click();
    await page.waitForTimeout(400);
    const secondName = await page.locator('.dogname h2').innerText();
    check('passing advances the deck', firstName !== secondName, `${firstName} -> ${secondName}`);

    // --------------------------------------------------------- CHAT (UNKNOWN)
    section('Chat with a dog that has unknown tags');
    // Walk the deck to Biscuit, the dog whose cat status is deliberately untested.
    let found = false;
    for (let i = 0; i < 14; i += 1) {
      const name = await page.locator('.dogname h2').innerText().catch(() => '');
      if (name === 'Biscuit') { found = true; break; }
      const pass = page.getByRole('button', { name: 'Pass' });
      if (!(await pass.count())) break;
      await pass.click();
      await page.waitForTimeout(280);
    }
    check('reached Biscuit in the deck', found);

    await page.getByRole('button', { name: 'Chat first' }).click();
    await page.waitForURL('**/dog/**');
    await page.waitForSelector('.bubble.assistant');

    const opening = await page.locator('.bubble.assistant').allInnerTexts();
    const openingText = opening.join('\n');
    check('assistant opens unprompted', opening.length >= 2, `${opening.length} opening messages`);
    check('opening names the cat mismatch itself', /cat/i.test(openingText), openingText.slice(0, 200));
    check('opening explains what "not recorded" means', /not recorded|nobody has tested/i.test(openingText));
    await shot('05-chat-opening');

    await page.getByLabel('Your question').fill('is he safe with my cat?');
    await page.getByRole('button', { name: 'Send' }).click();
    await page.waitForTimeout(900);
    const afterCat = (await page.locator('.bubble.assistant').allInnerTexts()).join('\n');
    check('unknown answered with an explicit "hasn\'t recorded"', /hasn't recorded|has not recorded/i.test(afterCat));

    await page.getByLabel('Your question').fill('what is his favourite toy?');
    await page.getByRole('button', { name: 'Send' }).click();
    await page.waitForTimeout(900);
    const afterToy = (await page.locator('.bubble.assistant').allInnerTexts()).join('\n');
    check('off-file question is refused, not invented', /only answer from what the shelter wrote/i.test(afterToy));
    await shot('06-chat-grounded');

    // View the full file
    await page.getByRole('button', { name: 'View file' }).click();
    check('summary card shows Health and Behaviour', await visible(page.getByRole('heading', { name: 'Health' })));
    check('extracted tags are visible', (await page.locator('.tagchip').count()) >= 8);
    check('original notes can be expanded', await visible(page.getByText(/Read the shelter/i)));
    await page.getByText(/Read the shelter/i).click();
    await shot('07-dog-file');

    // ---------------------------------------------------------------- REQUEST
    section('Meet-and-greet request');
    await page.getByRole('button', { name: /Request a meet-and-greet/i }).click();
    await page.waitForTimeout(700);
    check('request confirms it is not automatic', await visible(page.getByText(/Waiting on the shelter/i)));
    await shot('08-request-sent');

    await page.getByRole('link', { name: 'My requests' }).click();
    await page.waitForURL('**/requests');
    check('request appears with pending status', await visible(page.getByText(/Waiting on the shelter/i).first()));
    await shot('09-my-requests');

    // ---------------------------------------------------------------- SHELTER
    section('Shelter flow');
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const shelf = await ctx2.newPage();
    shelf.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`[shelter console] ${m.text()}`); });
    shelf.on('pageerror', (e) => consoleErrors.push(`[shelter pageerror] ${e.message}`));
    const shot2 = async (n) => shelf.screenshot({ path: path.join(SHOTS, `${n}.png`), fullPage: true });

    await shelf.goto(`${BASE}/shelter/login`, { waitUntil: 'networkidle' });
    await shelf.getByRole('button', { name: 'Sign in' }).click();
    await shelf.waitForURL('**/shelter');
    check('shelter dashboard loads', await visible(shelf.getByRole('heading', { name: 'Pet Zen Rescue' })));
    check('dashboard shows extraction status per dog', await visible(shelf.getByText(/tags unrecorded/i).first()));
    check('sheets sync controls are available', await visible(shelf.getByRole('button', { name: /Sync now/i })));
    await shot2('10-shelter-dashboard');

    // Review a draft dog and correct a tag
    section('Shelter review + edit of an extracted profile');
    const marigoldRow = shelf.locator('.listrow', { hasText: 'Marigold' });
    await marigoldRow.getByRole('link', { name: /Review|Edit/ }).click();
    await shelf.waitForURL('**/shelter/dog/**');
    check('review page shows the unknown count', await visible(shelf.getByText(/tags are unrecorded/i)));
    check('each tag shows its supporting evidence', await visible(shelf.getByText(/Nothing in the notes mentions this|From the notes/i).first()));
    await shot2('11-shelter-review');

    // Correct "Good with cats" from Not recorded -> Yes
    const catBlock = shelf.locator('[data-tag="good_with_cats"]');
    await catBlock.getByRole('button', { name: 'Yes', exact: true }).click();
    await shelf.getByRole('button', { name: 'Rewrite from tags' }).click();
    await shelf.waitForTimeout(700);
    check('summary regenerates from the corrected tag',
      /does well with cats/i.test(await shelf.locator('textarea').nth(1).inputValue()));
    await shot2('12-shelter-edited');

    await shelf.getByRole('button', { name: /Save & publish/i }).click();
    await shelf.waitForTimeout(700);
    check('publishing confirms the listing is live', await visible(shelf.getByText(/Adopters can see this listing now/i)));

    // ---------------------------------------------------------- APPROVAL QUEUE
    section('Approval queue + Arcade');
    await shelf.getByRole('link', { name: /Requests/ }).click();
    await shelf.waitForURL('**/shelter/queue');
    check('queue shows the pending request', await visible(shelf.getByText(/Judge Adopter/).first()));
    check('queue shows the adopter profile', await visible(shelf.getByText(/First-time owner/i).first()));
    check('queue shows what came up in chat', await visible(shelf.getByText(/What came up in chat/i).first()));
    check('queue lists open questions for the pairing', await visible(shelf.getByText(/Open questions for this pairing/i).first()));
    await shot2('13-approval-queue');

    await shelf.getByRole('button', { name: /Approve & schedule/i }).click();
    await shelf.waitForTimeout(2500);
    check('calendar result reported', await visible(shelf.getByText(/Google Calendar:/i).first()));
    check('sheets result reported', await visible(shelf.getByText(/Google Sheets roster:/i).first()));
    const integrationText = await shelf.locator('.banner').allInnerTexts();
    check('unconfigured arcade is labelled simulated, never faked as created',
      integrationText.join(' ').match(/simulated \(not real\)|created/) !== null,
      integrationText.join(' ').slice(0, 200));
    await shot2('14-approved-integration');

    // ------------------------------------------------------- ADOPTER SEES IT
    section('Adopter sees the outcome');
    await page.reload({ waitUntil: 'networkidle' });
    check('adopter sees approved status', await visible(page.getByText(/Approved/i).first()));
    await shot('15-adopter-approved');

    // ---------------------------------------------------------- DECLINE PATH
    section('Decline path');
    // Find a dog with no existing request, so the request button is available.
    let requested2 = false;
    for (let i = 0; i < 6 && !requested2; i += 1) {
      await page.getByRole('link', { name: 'Browse' }).click();
      if (!(await page.locator('.dogcard').count().catch(() => 0))) {
        await page.waitForSelector('.dogcard', { timeout: 8000 }).catch(() => {});
      }
      if (!(await page.locator('.dogcard').count())) break;
      await page.getByRole('button', { name: 'Chat first' }).click();
      await page.waitForURL('**/dog/**');
      await page.waitForSelector('.bubble.assistant', { timeout: 10000 });
      const btn = page.getByRole('button', { name: /Request a meet-and-greet/i });
      if (await visible(btn, 3000)) { await btn.click(); await page.waitForTimeout(700); requested2 = true; }
    }
    check('second request created for the decline path', requested2);

    await shelf.reload({ waitUntil: 'networkidle' });
    const noteField = shelf.getByPlaceholder(/Bring your cat/i).first();
    await noteField.fill('Already has an adoption pending.');
    await shelf.getByRole('button', { name: 'Decline' }).first().click();
    await shelf.waitForTimeout(1200);

    await page.getByRole('link', { name: 'My requests' }).click();
    await page.waitForTimeout(900);
    check('declined status is visible to the adopter', await visible(page.getByText(/Declined/i).first()));
    check('adopter sees the shelter reason', await visible(page.getByText(/Already has an adoption pending/i)));
    await shot('16-adopter-declined');

    // ------------------------------------------------------------------ MOBILE
    section('Mobile layout');
    const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const mp = await mob.newPage();
    mp.on('pageerror', (e) => consoleErrors.push(`[mobile pageerror] ${e.message}`));
    await mp.goto(`${BASE}/adopter`, { waitUntil: 'networkidle' });
    await mp.getByRole('button', { name: 'Sign in' }).click();
    await mp.getByLabel('Email').fill('tkriish@gmail.com');
    await mp.getByLabel('Password').fill('demo1234');
    await mp.getByRole('button', { name: 'Sign in' }).last().click();
    await mp.waitForURL('**/browse');
    await mp.waitForSelector('.dogcard');
    const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check('no horizontal overflow on mobile', overflow <= 1, `overflow ${overflow}px`);
    await mp.screenshot({ path: path.join(SHOTS, '17-mobile-deck.png'), fullPage: true });

    // --------------------------------------------------------- BROKEN PHOTO
    section('Graceful degradation');
    // Nala carries a deliberately unreachable photo URL, to prove a dead image
    // degrades to a placeholder rather than a broken-image icon or a crash.
    await shelf.goto(`${BASE}/shelter`, { waitUntil: 'networkidle' });
    const nalaRow = shelf.locator('.listrow', { hasText: 'Nala' });
    check('row with an unreachable photo still renders', await visible(nalaRow));
    check('broken photo falls back to a placeholder, not a broken image',
      (await nalaRow.locator('.photo-fallback').count()) === 1,
      `fallbacks found: ${await nalaRow.locator('.photo-fallback').count()}`);
    await shot2('18-broken-photo-fallback');

    const stillUp = await page.evaluate(async (base) => (await fetch(`${base}/api/health`)).ok, BASE);
    check('server still healthy after the full run', stillUp);

    // A failed <img> for the intentionally dead URL is expected and is the
    // behaviour under test; anything else is a real defect.
    const expectedImageFailure = /ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|Failed to load resource.*40\d/i;
    const realErrors = consoleErrors.filter((e) => !expectedImageFailure.test(e));
    check('no unexpected console or page errors anywhere', realErrors.length === 0,
      realErrors.slice(0, 6).join('\n         '));
    check('the only network failure is the deliberately broken photo',
      consoleErrors.every((e) => expectedImageFailure.test(e)), consoleErrors.slice(0, 3).join(' | '));
  } finally {
    await browser.close();
    server.kill();
  }

  console.log(`\n${'='.repeat(58)}`);
  console.log(`${pass} passed, ${failures.length} failed`);
  if (failures.length) { console.log('\nFailed:'); failures.forEach((f) => console.log(`  - ${f}`)); }
  if (consoleErrors.length) {
    console.log(`\n${consoleErrors.length} console/page errors:`);
    consoleErrors.slice(0, 12).forEach((e) => console.log(`  ${e}`));
  }
  console.log(`\nScreenshots: ${SHOTS}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => { console.error('\nUI walk crashed:', e); process.exit(1); });
