/** Checks every page of the built site in a real browser, in every state and at every width a layout changes. */
const assert = require('node:assert/strict');
const os = require('node:os');
const test = require('node:test');
const {STATES, PHONE, DESKTOP, start, open, problems} = require('./site-pages.cjs');

// The widths a visitor is likely to have, and both sides of every breakpoint. Below the book's wide layout the browser is a touch
// screen, because a drawer left open by narrowing a window covers the chapter until it is closed.
const WIDTHS = [320, 380, 390, 480, 600, 601, 700, 701, 768, 900, 901, 1024, 1079, 1080, 1101, 1200, 1201, 1280, 1360, 1440];
// Contrast, names and roles barely change with the width, and axe is the slowest check.
const AXE = new Set([320, 390, 768, 1024, 1440]);
// tests/benchmarks-browser.test.cjs covers the benchmarks page at more widths and in more states.
const NAMES = Object.keys(STATES).filter(name => !name.startsWith('benchmarks'));
// Only a browser that hangs should run out of time. A small CI machine shares its cores between the browser files.
const PATIENCE = 300000, PAGES = Math.min(6, os.availableParallelism());
let site;
test.before(async () => { site = await start(); });
test.after(() => site.stop());

/** Runs `check` for every item, a few pages at a time. */
async function each(t, items, check) {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  const queue = [...items];
  await Promise.all(Array.from({length: PAGES}, async () => { for (let item; (item = queue.shift());) await check(item); }));
}

for (const [label, touch] of [['phones and tablets', true], ['desktops', false]]) {
  test(`every state is accessible, fits, and keeps its controls large and clear on ${label}`, {timeout: PATIENCE}, async t => {
    const wrong = {};
    await each(t, NAMES, async name => {
      const page = await open(site, name, {viewport: touch ? PHONE : DESKTOP, touch});
      for (const width of WIDTHS.filter(width => (width < 1080) === touch)) {
        await page.setViewportSize({width, height: width < 600 ? 844 : 900});
        await page.waitForTimeout(50);
        // An orphaned word is a matter of taste that upstream chapter text decides, so it is not a failure here.
        const {orphans, ...found} = await problems(page, {scope: STATES[name].scope, target: touch ? 48 : 44, accessibility: AXE.has(width)});
        if (Object.keys(found).length) wrong[`${name} ${width}`] = found;
      }
      if (page.errors.length) wrong[`${name} errors`] = page.errors;
      await page.done();
    });
    assert.deepEqual(wrong, {});
  });
}

test('answers that arrive late barely move a page', {timeout: PATIENCE}, async t => {
  const shifts = {};
  await each(t, NAMES.filter(name => !STATES[name].act).flatMap(name => [[name, true], [name, false]]), async ([name, touch]) => {
    const page = await open(site, name, {viewport: touch ? PHONE : DESKTOP, touch, delay: 400});
    await page.waitForTimeout(400);
    const shift = await page.evaluate(() => window.shift);
    if (shift >= .05) shifts[`${name} ${touch ? 'phone' : 'desktop'}`] = shift;
    await page.done();
  });
  assert.deepEqual(shifts, {});
});

test('fonts that arrive late barely move a page', {timeout: PATIENCE}, async t => {
  const shifts = {};
  await each(t, Object.keys(STATES).filter(name => STATES[name].main).flatMap(name => [[name, true], [name, false]]), async ([name, touch]) => {
    const page = await open(site, name, {viewport: touch ? PHONE : DESKTOP, touch, fonts: 700});
    await page.waitForTimeout(300);
    const shift = await page.evaluate(() => window.shift);
    if (shift >= .1) shifts[`${name} ${touch ? 'phone' : 'desktop'}`] = shift;
    await page.done();
  });
  assert.deepEqual(shifts, {});
});

test('the first screen of every page shows what the visitor came for', {timeout: PATIENCE}, async t => {
  const hidden = [];
  await each(t, NAMES.filter(name => STATES[name].first && !STATES[name].act).flatMap(name => [[name, true], [name, false]]), async ([name, touch]) => {
    const page = await open(site, name, {viewport: touch ? PHONE : DESKTOP, touch});
    const bottom = await page.locator(STATES[name].first).first().evaluate(node => node.getBoundingClientRect().bottom);
    if (bottom > (touch ? PHONE : DESKTOP).height) hidden.push(`${name} ${touch ? 'phone' : 'desktop'}: ends at ${Math.round(bottom)}`);
    await page.done();
  });
  assert.deepEqual(hidden, []);
});

test('every Tab stop shows a ring, on screen and clear of the header', {timeout: PATIENCE}, async t => {
  const wrong = new Set();
  await each(t, NAMES.filter(name => !STATES[name].act).flatMap(name => [[name, true], [name, false]]), async ([name, touch]) => {
    const page = await open(site, name, {viewport: touch ? PHONE : DESKTOP, touch});
    for (let stops = 0; stops < 60; stops++) {
      await page.keyboard.press('Tab');
      const stop = await page.evaluate(async () => {
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        const node = document.activeElement;
        window.stops ||= new Set();
        if (!node || node === document.body || window.stops.has(node)) return null;
        window.stops.add(node);
        // The skip link slides in, which takes a frame or two more on a busy machine.
        for (let frames = 0; frames < 30 && node.getBoundingClientRect().bottom <= 0; frames++) await new Promise(requestAnimationFrame);
        // A field or a card draws the ring around its whole box, and the book's hidden checkbox draws it on its label.
        const ring = [node, node.closest('.search-wrap, .mod-card, #mdbook-searchresults li'), node.labels?.[0]].some(at => at && getComputedStyle(at).outlineStyle !== 'none' && parseFloat(getComputedStyle(at).outlineWidth) >= 2);
        const box = (node.labels?.[0] || node).getBoundingClientRect(), header = document.querySelector('.site-header').getBoundingClientRect();
        const floats = node.closest('.site-header, #mdbook-menu-bar, .skip-to-content') || node.id === 'mdbook-sidebar-toggle-anchor';
        return {name: (node.id || node.textContent.trim() || node.className).slice(0, 40), ring, seen: box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth, clear: Boolean(floats) || header.top !== 0 || box.top >= header.bottom - 1 || box.height > innerHeight - 90};
      });
      if (!stop) break;
      if (!stop.ring || !stop.seen || !stop.clear) wrong.add(`${name} ${touch ? 'phone' : 'desktop'}: ${JSON.stringify(stop)}`);
    }
    await page.done();
  });
  assert.deepEqual([...wrong], []);
});

test('nothing keeps moving for a visitor who asked for less motion', {timeout: PATIENCE}, async t => {
  const moving = [];
  await each(t, ['home', 'official-mod', 'mods', 'not-found', 'dashboard', 'docs'], async name => {
    const page = await open(site, name);
    await page.waitForTimeout(300);
    const read = () => page.evaluate(() => [...document.querySelectorAll('canvas')].map(node => node.toDataURL()));
    const before = await read();
    await page.waitForTimeout(400);
    if (JSON.stringify(before) !== JSON.stringify(await read())) moving.push(name);
    await page.done();
  });
  assert.deepEqual(moving, []);
});

test('names, summaries and versions line up from mod to mod and stay inside their rows', async t => {
  const wrong = {};
  await each(t, [320, 390, 768, 1024, 1201, 1440], async width => {
    const page = await open(site, 'mods', {viewport: {width, height: 900}, touch: width < 1080});
    const found = await page.evaluate(() => ({
      ...Object.fromEntries(['.mod-card-title', '.mod-card-summary', '.mod-category'].map(part => [part, new Set([...document.querySelectorAll(part)].map(node => Math.round(node.getBoundingClientRect().left))).size])),
      '.release-version': new Set([...document.querySelectorAll('.release-version')].map(node => Math.round(node.getBoundingClientRect().right))).size,
      past: [...document.querySelectorAll('.mod-card *')].filter(node => node.getBoundingClientRect().right > node.closest('.mod-card').getBoundingClientRect().right).length,
    }));
    if (JSON.stringify(Object.values(found)) !== '[1,1,1,1,0]') wrong[width] = found;
    await page.done();
  });
  assert.deepEqual(wrong, {});
});

test('a missing mod says so and leads back to the catalogue, and an outage offers another try', async t => {
  await each(t, ['mod-missing', 'mod-error'], async name => {
    const page = await open(site, name), text = await page.locator('#app').innerText();
    if (name === 'mod-missing') {
      assert.match(text, /That mod isn’t here/);
      assert.doesNotMatch(text, /could not load/);
      await page.getByRole('link', {name: 'Browse mods'}).click();
      await page.waitForSelector('.mod-card');
    } else {
      assert.match(text, /could not load/);
      assert.equal(await page.locator('#feedback').innerText(), '');
      assert.ok(await page.getByRole('button', {name: 'Try again'}).isVisible());
    }
    await page.done();
  });
});

test('a public mod is never described as waiting for review', async t => {
  await each(t, ['mod-detail-permissions'], async name => {
    const page = await open(site, name);
    assert.equal(await page.locator('.review-status .tag').innerText(), 'Published after review');
    await page.done();
  });
});

test('role changes are dated the way the rest of the site writes times', async t => {
  await each(t, ['dashboard-history'], async name => {
    const page = await open(site, name);
    assert.deepEqual(await page.locator('#app time').allInnerTexts(), ['20 Dec 2026, 15:45 UTC', '20 Dec 2026, 15:45 UTC', '20 Dec 2026, 14:55 UTC']);
    await page.done();
  });
});

test('a failed player history can be tried again at once', async t => {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  const page = await open(site, 'home-offline'), retry = page.locator('#history-retry');
  assert.ok(await retry.isVisible());
  await page.unroute(url => url.origin !== site.origin).catch(() => {});
  let asked = 0;
  await page.route('**/v1/presence/history**', route => { asked++; return route.abort(); });
  await retry.click();
  await page.waitForFunction(() => !document.getElementById('history-retry').hidden);
  assert.ok(asked >= 1);
  await page.done();
});
