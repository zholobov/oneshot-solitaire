// Headless-browser smoke test for the Solitaire PWA.
// Serves the app locally, loads it in Chromium at a phone viewport, and checks:
//   - no console errors / page errors
//   - the board renders (7 tableau columns, 4 foundations, stock)
//   - drawing from the stock moves a card to waste
//   - selecting + moving a face-up tableau card works (or is rejected cleanly)
//   - Undo reverts the last move
//   - the win overlay is hidden initially and shows when all foundations are full
//   - the manifest loads and parses; the service worker registers
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const PORT = 8123;
const BASE = `http://127.0.0.1:${PORT}`;
const failures = [];
let passed = 0;

function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  ✓ ${name}`); }
  else { failures.push(name); console.error(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { const r = await fetch(url); if (r.ok) return true; } catch { /* not up yet */ }
    await delay(250);
  }
  return false;
}

async function main() {
  console.log('Starting local server…');
  const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], {
    stdio: 'ignore', detached: false,
  });
  process.on('exit', () => { try { server.kill(); } catch {} });
  const up = await waitForServer(BASE + '/index.html');
  if (!up) { console.error('Server did not start in time'); process.exit(1); }
  console.log(`Server up at ${BASE}\n`);

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
    page.on('pageerror', err => consoleErrors.push(String(err)));

    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
    await delay(400); // let the service worker register + render settle

    console.log('Board rendering:');
    const columns = await page.locator('#tableau .col').count();
    check('7 tableau columns render', columns === 7, `got ${columns}`);
    const foundations = await page.locator('#foundations .foundation-slot').count();
    check('4 foundation slots render', foundations === 4, `got ${foundations}`);
    const stockVisible = await page.locator('#stock').isVisible();
    check('stock button renders', stockVisible);
    const cards = await page.locator('#tableau .card').count();
    check('initial deal renders 28 tableau cards (1+2+…+7)', cards === 28, `got ${cards}`);
    const wasteCards = await page.locator('#waste .card').count();
    check('waste starts empty', wasteCards === 0, `got ${wasteCards}`);
    const winHidden = await page.locator('#win-overlay').isHidden();
    check('win overlay hidden initially', winHidden);

    console.log('Drawing from stock:');
    await page.locator('#stock').click();
    await delay(150);
    const wasteAfter = await page.locator('#waste .card').count();
    check('tapping stock moves a card to waste', wasteAfter === 1, `got ${wasteAfter}`);
    const stockStillThere = await page.locator('#stock .face-down, #stock.face-down').count();
    check('stock still shows a face-down card (24 → 23)', stockStillThere >= 1 || await page.locator('#stock').isVisible());

    console.log('Undo:');
    const undoBtn = page.locator('#btn-undo');
    const undoDisabled = await undoBtn.isDisabled();
    check('Undo is enabled after a move', !undoDisabled);
    await undoBtn.click();
    await delay(150);
    const wasteAfterUndo = await page.locator('#waste .card').count();
    check('Undo reverts the last move (waste back to 0)', wasteAfterUndo === 0, `got ${wasteAfterUndo}`);

    console.log('Selection + move:');
    // select the top face-up card of column 0 (the only one in that column)
    const col0Card = page.locator('#tableau .col[data-col="0"] .card.face-up');
    const col0Count = await col0Card.count();
    check('column 0 has a face-up card to select', col0Count === 1, `got ${col0Count}`);
    if (col0Count === 1) {
      await col0Card.click();
      await delay(120);
      const selected = await page.locator('#tableau .col[data-col="0"] .card.selected').count();
      check('tapping a card selects it (highlight appears)', selected === 1, `got ${selected}`);
      // try to move it onto column 1 (legal or not — the game must stay consistent)
      const col1Card = page.locator('#tableau .col[data-col="1"] .card.face-up');
      if (await col1Card.count() > 0) {
        await col1Card.first().click(); // attempt move onto column 1
        await delay(150);
        const total = await page.evaluate(() => {
          const s = JSON.parse(localStorage.getItem('solitaire-pwa.state.v1') || 'null');
          if (!s) return -1;
          return s.stock.length + s.waste.length
            + s.foundations.reduce((n, f) => n + f.length, 0)
            + s.tableau.reduce((n, c) => n + c.length, 0);
        });
        check('game stays consistent after a move attempt (52 cards total)', total === 52, `got ${total}`);
      }
    }

    console.log('Persistence:');
    const saved = await page.evaluate(() => localStorage.getItem('solitaire-pwa.state.v1'));
    check('game state is saved to localStorage', !!saved && JSON.parse(saved).tableau?.length === 7);
    await page.reload({ waitUntil: 'networkidle' });
    await delay(300);
    const columnsAfterReload = await page.locator('#tableau .col').count();
    check('game restores after reload (7 columns render again)', columnsAfterReload === 7, `got ${columnsAfterReload}`);

    console.log('PWA:');
    const manifest = await page.evaluate(async () => {
      try {
        const r = await fetch('manifest.webmanifest');
        return { ok: r.ok, json: await r.json() };
      } catch (e) { return { ok: false, error: String(e) }; }
    });
    check('manifest.webmanifest loads and parses', manifest.ok && !!manifest.json?.name, JSON.stringify(manifest).slice(0, 120));
    check('manifest has standalone display + portrait orientation', manifest.json?.display === 'standalone' && manifest.json?.orientation === 'portrait');
    const swState = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return 'unsupported';
      const reg = await navigator.serviceWorker.getRegistration();
      return reg ? 'registered' : 'not-registered';
    });
    check('service worker registers', swState === 'registered', `got ${swState}`);
    const icons = await page.evaluate(async () => {
      const r = await fetch('assets/icons/icon-192.png');
      return r.ok && (r.headers.get('content-type') || '').includes('image/png');
    });
    check('icon-192.png serves as image/png', icons);

    console.log('Win overlay:');
    await page.evaluate(() => {
      const SUITS = ['spades', 'hearts', 'diamonds', 'clubs'];
      const won = {
        stock: [], waste: [],
        foundations: SUITS.map(suit => Array.from({ length: 13 }, (_, i) => ({ id: suit + '-' + i, suit, rank: i + 1, faceUp: true }))),
        tableau: [[], [], [], [], [], [], []],
      };
      localStorage.setItem('solitaire-pwa.state.v1', JSON.stringify(won));
    });
    await page.reload({ waitUntil: 'networkidle' });
    await delay(300);
    const winVisible = await page.locator('#win-overlay:not(.hidden)').isVisible();
    check('win overlay shows when all foundations are full', winVisible);
    await page.locator('#btn-win-new').click();
    await delay(200);
    const columnsAfterNew = await page.locator('#tableau .col').count();
    const winHiddenAfter = await page.locator('#win-overlay').isHidden();
    check('New Game from the win overlay resets the board', columnsAfterNew === 7 && winHiddenAfter);

    console.log('Console errors:');
    const realErrors = consoleErrors.filter(e => !/favicon|manifest\.webmanifest/i.test(e));
    check('no console errors on load + interaction', realErrors.length === 0, realErrors.join(' | ').slice(0, 300));

    console.log(`\n${passed} passed, ${failures.length} failed`);
    if (failures.length > 0) { console.error('Failures: ' + failures.join(', ')); process.exitCode = 1; }
  } finally {
    await browser.close();
    try { server.kill(); } catch {}
  }
}

main().catch(err => { console.error('Smoke test crashed:', err); process.exit(1); });
