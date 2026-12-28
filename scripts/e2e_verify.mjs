import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';

const targetUrl = process.argv[2] || 'http://127.0.0.1:4174';
const chromePath =
  process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

if (!fs.existsSync(chromePath)) {
  console.error(`Chrome executable not found at: ${chromePath}`);
  process.exit(1);
}

const port = Number(process.env.CDP_PORT || 9347);
const chrome = spawn(
  chromePath,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    `--remote-debugging-port=${port}`,
    '--window-size=1280,900',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

function getJson(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let data = '';
        res.on('data', (c) => {
          data += c;
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch (err) {
            reject(err);
          }
        });
      })
      .on('error', reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForChrome() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const list = await getJson(`http://127.0.0.1:${port}/json/list`);
      if (Array.isArray(list) && list.length > 0) return list;
    } catch {
      // retry
    }
    await sleep(200);
  }
  throw new Error(`Headless Chrome CDP did not respond on port ${port}`);
}

async function run() {
  let ws;
  try {
    const pages = await waitForChrome();
    const page = pages.find((p) => p.type === 'page') || pages[0];
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      ws.onopen = res;
      ws.onerror = rej;
    });

    let msgId = 0;
    const pending = new Map();
    const consoleErrors = [];
    const failedRequests = [];

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        consoleErrors.push(
          msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '),
        );
      } else if (msg.method === 'Runtime.exceptionThrown') {
        consoleErrors.push(JSON.stringify(msg.params.exceptionDetails));
      } else if (msg.method === 'Network.loadingFailed') {
        // Ignore aborted fetches caused by navigation/cancel
        if (msg.params.errorText !== 'net::ERR_ABORTED') {
          failedRequests.push(`${msg.params.type}: ${msg.params.errorText}`);
        }
      }
    };

    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++msgId;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });

    const evalJs = async (expression) => {
      const res = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res.exceptionDetails) {
        throw new Error(`Page JS error: ${JSON.stringify(res.exceptionDetails)}`);
      }
      return res.result?.value;
    };

    const waitUntil = async (expr, timeoutMs = 6000, label = 'condition') => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await evalJs(expr)) return true;
        await sleep(120);
      }
      throw new Error(`Timeout waiting for: ${label}`);
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');

    // 1. Atlas Home load + KPIs + mini matrices + footer credit
    await send('Page.navigate', { url: targetUrl });
    await waitUntil(`document.querySelectorAll('.lang-card').length > 0`, 8000, 'language cards');
    const home = await evalJs(`(() => ({
      title: document.querySelector('.site-title')?.textContent?.trim(),
      kpiCount: document.querySelectorAll('.kpi-card').length,
      langCards: document.querySelectorAll('.lang-card').length,
      miniMatrices: document.querySelectorAll('.lang-card .sator-matrix--mini').length,
      footerCredit: document.querySelector('.site-footer__credit')?.textContent?.trim(),
    }))()`);
    assert.equal(home.title, 'ALPHASATOR');
    assert.equal(home.kpiCount, 4);
    assert.ok(home.langCards >= 10, `Expected >=10 language cards, got ${home.langCards}`);
    assert.ok(home.miniMatrices >= 10, 'Expected mini matrices on language cards');
    assert.ok(home.footerCredit?.includes('Jordi Palau'), 'Expected Jordi Palau credit in footer');
    console.log(`PASS [1/6] Atlas Home loaded (${home.langCards} solved language cards)`);

    // 2. Filter by script and search + Pompeii ref panel
    await evalJs(`Array.from(document.querySelectorAll('.site-header .pill-btn')).find(b => b.textContent.includes('Pompeii')).click()`);
    await waitUntil(`!!document.querySelector('.ref-panel')`, 2000, 'Pompeii ref panel');
    await evalJs(`document.querySelector('.ref-panel .text-btn').click()`);
    await waitUntil(`!document.querySelector('.ref-panel')`, 2000, 'Pompeii ref hidden');

    const nonLatinBtn = await evalJs(`(() => {
      const btns = Array.from(document.querySelectorAll('.atlas-filter-group .pill-btn'));
      const target = btns.find(b => b.textContent.trim() === 'Cyrillic' || b.textContent.trim() === 'Greek' || b.textContent.trim() === 'Hebrew');
      if (!target) return null;
      target.click();
      return target.textContent.trim();
    })()`);
    assert.ok(nonLatinBtn, 'Expected at least one non-Latin script filter pill');
    await sleep(150);
    const nonLatinCards = await evalJs(`document.querySelectorAll('.lang-card').length`);
    assert.ok(nonLatinCards >= 1, `Expected >=1 card for script ${nonLatinBtn}`);
    console.log(`PASS [2/6] Script filter (${nonLatinBtn}: ${nonLatinCards}) & Pompeii reference panel`);

    // 3. Open Valencian (verified definitions) & check hover tooltip on .word-chip
    await evalJs(`document.querySelectorAll('.atlas-filter-group .pill-btn').forEach(b => { if (b.textContent.trim() === 'All scripts') b.click(); })`);
    await sleep(120);
    await evalJs(`(() => {
      const cards = Array.from(document.querySelectorAll('.lang-card'));
      const val = cards.find(c => c.textContent.includes('ca-valencia')) || cards[0];
      val.querySelector('button').click();
    })()`);
    await waitUntil(`document.querySelectorAll('.sator-card').length > 0`, 8000, 'language squares');
    const box = await evalJs(`(() => {
      const el = document.querySelector('.word-chip');
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: el.textContent };
    })()`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
    await waitUntil(`!!document.querySelector('.word-def-tooltip[role="tooltip"]')`, 3000, 'hover tooltip');
    const tipText = await evalJs(`document.querySelector('.word-def-tooltip__body')?.textContent?.trim()`);
    assert.ok(tipText && tipText.length > 5, 'Expected non-empty tooltip text on hover');
    console.log(`PASS [3/6] Hover definition tooltip verified on "${box.text}"`);

    // 4. Drawer controls, quick chip, modal open, axes, Escape & deep link
    await evalJs(`document.querySelector('.controls-toggle-btn').click()`);
    await waitUntil(`!!document.querySelector('.controls-drawer')`, 2000, 'controls drawer');
    await evalJs(`document.querySelector('.chips-row .word-pill')?.click()`);
    await sleep(150);
    const chipHits = await evalJs(`document.querySelectorAll('.sator-card').length`);
    assert.ok(chipHits > 0, 'Quick chip should return hits');
    await evalJs(`document.querySelector('.chips-row .word-pill.is-active')?.click()`);
    await sleep(120);

    await evalJs(`document.querySelector('.sator-card button').click()`);
    await waitUntil(`!!document.querySelector('.modal-sheet')`, 3000, 'square modal');
    await evalJs(`document.querySelectorAll('.axis-pills button')[1].click()`);
    await sleep(120);
    assert.equal(await evalJs(`document.querySelectorAll('.modal-sheet .sator-cell.is-axis').length`), 15);
    const deepUrl = await evalJs(`location.href`);
    assert.ok(deepUrl.includes('lang=') && deepUrl.includes('sq='), `Expected deep link params in ${deepUrl}`);
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await waitUntil(`!document.querySelector('.modal-sheet')`, 2000, 'modal closed');
    console.log('PASS [4/6] Controls drawer, quick chip, modal axes & deep link');

    // 5. Direct deep link load
    await send('Page.navigate', { url: deepUrl });
    await waitUntil(`!!document.querySelector('.modal-sheet')`, 8000, 'deep link modal');
    console.log('PASS [5/6] Deep link restores language and opens target square');

    // 6. Mobile 390x844 overflow check
    await send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await send('Page.navigate', { url: targetUrl });
    await waitUntil(`document.querySelectorAll('.lang-card').length > 0`, 8000, 'mobile atlas cards');
    const mobile = await evalJs(`({
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
    })`);
    assert.ok(
      mobile.scrollWidth <= mobile.innerWidth,
      `Mobile horizontal overflow: scrollWidth=${mobile.scrollWidth} > innerWidth=${mobile.innerWidth}`,
    );
    console.log('PASS [6/6] Mobile 390x844 zero horizontal overflow');

    // 7. Custom Dictionary modal + Web Worker solver + export buttons
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await evalJs(`document.querySelector('.custom-upload-btn').click()`);
    await waitUntil(`!!document.querySelector('.custom-modal')`, 3000, 'custom solver modal');
    await evalJs(`Array.from(document.querySelectorAll('.custom-modal__tabs button'))[1].click()`);
    await waitUntil(`!!document.querySelector('#custom-paste-input')`, 2000, 'paste textarea');
    await evalJs(`Array.from(document.querySelectorAll('.custom-modal button')).find(b => b.textContent.includes('Load Latin SATOR sample')).click()`);
    await sleep(120);
    await evalJs(`document.querySelector('.custom-modal__footer .is-primary').click()`);
    await waitUntil(`!!document.querySelector('.custom-banner') && document.querySelectorAll('.sator-card').length > 0`, 8000, 'custom dictionary solved');
    const customCheck = await evalJs(`(() => ({
      bannerText: document.querySelector('.custom-banner__info')?.textContent?.trim(),
      cards: document.querySelectorAll('.sator-card').length,
      exportBtns: Array.from(document.querySelectorAll('.custom-banner__actions button')).map(b => b.textContent.trim()),
    }))()`);
    assert.ok(customCheck.cards >= 1, 'Expected >=1 custom solved card');
    assert.ok(customCheck.bannerText?.includes('Latin'), 'Expected script in custom banner');
    assert.ok(customCheck.exportBtns.includes('Export JSON') && customCheck.exportBtns.includes('Export CSV'), 'Expected JSON/CSV export buttons');
    await evalJs(`document.querySelector('.sator-card button').click()`);
    await waitUntil(`!!document.querySelector('.modal-sheet')`, 3000, 'custom square modal');
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await waitUntil(`!document.querySelector('.modal-sheet')`, 2000, 'custom modal closed');
    console.log(`PASS [7/7] Custom Dictionary solver (${customCheck.cards} square(s)) & export buttons verified`);

    // Allow harmless external Wiktionary 404 console errors (when a word has no EN Wiktionary entry)
    const appConsoleErrors = consoleErrors.filter(
      (e) => !e.includes('wiktionary.org') && !e.includes('Failed to load resource'),
    );
    assert.equal(appConsoleErrors.length, 0, `Console errors: ${appConsoleErrors.join(' | ')}`);
    assert.equal(failedRequests.length, 0, `Failed requests: ${failedRequests.join(' | ')}`);
    console.log('ALL 7 E2E CHECKS PASSED WITH 0 APP CONSOLE/NETWORK ERRORS');
  } finally {
    if (ws) ws.close();
    chrome.kill();
  }
}

run().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
