/** Checks what pages do in a real browser: the book's drawer and search, scenery beside words, long values, failures and retries. */
const assert = require('node:assert/strict');
const os = require('node:os');
const test = require('node:test');
const {STATES, PHONE, DESKTOP, start, open, problems} = require('./site-pages.cjs');

const PATIENCE = 300000, PAGES = Math.min(5, os.availableParallelism());
let site;
test.before(async () => { site = await start(); });
test.after(() => site.stop());

/** Runs `check` for every item, a few pages at a time. */
async function each(t, items, check) {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  const queue = [...items];
  await Promise.all(Array.from({length: PAGES}, async () => { for (let item; (item = queue.shift());) await check(item); }));
}
const tall = width => ({width, height: width < 600 ? 844 : 900});

test('the longest version a release can have fits every place that shows one', {timeout: PATIENCE}, async t => {
  const wrong = {};
  await each(t, Object.keys(STATES).filter(name => /long-(version|build)$/.test(name)), async name => {
    for (const touch of [true, false]) {
      const page = await open(site, name, {viewport: touch ? PHONE : DESKTOP, touch});
      for (const width of [320, 390, 768, 1024, 1201, 1280, 1440].filter(width => (width < 1080) === touch)) {
        await page.setViewportSize(tall(width));
        await page.waitForTimeout(50);
        const {overflow, outside, clipped, overlap} = await problems(page, {accessibility: false});
        if (overflow || outside || clipped || overlap) wrong[`${name} ${width}`] = {overflow, outside, clipped, overlap};
      }
      await page.done();
    }
  });
  assert.deepEqual(wrong, {});
});

test('scenery never stands behind a heading, a line of text or a key', {timeout: PATIENCE}, async t => {
  const wrong = {};
  await each(t, ['home', 'home-offline', 'official-mod', 'mods', 'mods-signed-in', 'mods-session-failed', 'not-found'].flatMap(name => [[name, true], [name, false]]), async ([name, touch]) => {
    const page = await open(site, name, {viewport: touch ? PHONE : DESKTOP, touch});
    for (const width of [320, 344, 360, 390, 430, 480, 600, 640, 768, 900, 1024, 1100, 1200, 1280, 1440].filter(width => (width < 1080) === touch)) {
      await page.setViewportSize(tall(width));
      await page.waitForTimeout(250);
      // Reads the drawn pixels: the moon is the only large pale shape, and only crystals and ore glow red.
      const found = await page.evaluate(() => {
        const canvas = document.querySelector('canvas[data-scene="surface"]'), box = canvas.getBoundingClientRect(), unit = box.width / canvas.width;
        const {data} = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height), hero = canvas.parentElement.parentElement, hits = [];
        const seen = node => node.checkVisibility({visibilityProperty: true}) && !node.closest('.visually-hidden, [aria-hidden="true"]:not(.press), .channel-menu, .warning');
        const header = hero.matches('.hero, .lost') ? [...document.querySelectorAll('.site-header a')] : [];
        const places = [...hero.querySelectorAll('a, button'), ...header].filter(seen).map(node => [node, [node.getBoundingClientRect()]]);
        const walker = document.createTreeWalker(hero, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) { const node = walker.currentNode; if (!node.data.trim() || !seen(node.parentElement)) continue; const range = document.createRange(); range.selectNodeContents(node); places.push([node.parentElement, [...range.getClientRects()].filter(line => line.width > 1)]); }
        for (const [node, lines] of places) { let pale = 0, red = 0;
          for (const line of lines) for (let y = Math.max(0, Math.floor((line.top + line.height * .15 - box.top) / unit)); y < Math.min(canvas.height, (line.bottom - line.height * .15 - box.top) / unit); y++) for (let x = Math.max(0, Math.floor((line.left - box.left) / unit)); x < Math.min(canvas.width, (line.right - box.left) / unit); x++) {
            const at = (y * canvas.width + x) * 4, r = data[at], b = data[at + 2];
            if (r > 170 && r > b + 60) red++; else if (b > 130 && r > 75) pale++;
          }
          if (red > 5 || pale > 14) hits.push(`${node.tagName.toLowerCase()} "${node.textContent.trim().slice(0, 28)}": ${red} red, ${pale} pale`);
        }
        return hits;
      });
      if (found.length) wrong[`${name} ${width}`] = found;
    }
    await page.done();
  });
  assert.deepEqual(wrong, {});
});

test('the book’s drawer keeps focus while it is open, gives it back, and makes way for search', {timeout: PATIENCE}, async t => {
  await each(t, [390, 768, 1024], async width => {
    const page = await open(site, 'docs-guide', {viewport: tall(width), touch: true});
    const drawer = () => page.locator('#mdbook-sidebar-toggle-anchor').isChecked(), toggle = page.locator('#mdbook-sidebar-toggle');
    const focused = () => page.evaluate(() => ({id: document.activeElement.id, inside: Boolean(document.activeElement.closest('#mdbook-sidebar'))}));
    await toggle.click();
    assert.equal(await drawer(), true);
    // Forwards past the last chapter and backwards past the first, nothing under the drawer takes focus.
    for (const [key, times] of [['Tab', 70], ['Shift+Tab', 12]]) for (let press = 0; press < times; press++) {
      await page.keyboard.press(key);
      const at = await focused();
      assert.ok(at.inside || at.id === 'mdbook-sidebar-toggle-anchor', `${width}: ${key} ${press + 1} reached ${JSON.stringify(at)}`);
    }
    await page.keyboard.press('Escape');
    assert.equal(await drawer(), false);
    assert.equal((await focused()).id, 'mdbook-sidebar-toggle-anchor', `${width}: Escape returns focus`);
    await toggle.click();
    await page.mouse.click(width - 12, 500);
    assert.equal(await drawer(), false, `${width}: a tap beside the drawer closes it`);
    assert.equal((await focused()).id, 'mdbook-sidebar-toggle-anchor', `${width}: a tap beside the drawer returns focus`);
    // Search opens over a closed drawer, by its key and by its shortcut, and its results can be reached.
    for (const way of ['key', 'shortcut']) {
      await toggle.click();
      if (way === 'key') await page.locator('#mdbook-search-toggle').click(); else await page.keyboard.press('/');
      assert.equal(await drawer(), false, `${width}: search by ${way} closes the drawer`);
      await page.waitForFunction(() => document.activeElement.id === 'mdbook-searchbar');
      await page.keyboard.type(way === 'key' ? 'hud' : 'camera');
      const result = page.locator('#mdbook-searchresults li').first();
      await result.waitFor();
      await page.waitForTimeout(400);
      assert.ok(await result.evaluate(node => { const {left, right, top, height} = node.getBoundingClientRect(); return [left + 8, (left + right) / 2, right - 8].every(x => node.contains(document.elementFromPoint(x, top + height / 2))); }), `${width}: the first result is clear`);
      assert.equal(await page.evaluate(() => document.querySelectorAll('[inert]').length), 0);
      await page.locator('#mdbook-search-toggle').click();
    }
    await page.done();
  });
});

test('the book’s footer links stay together on phones', {timeout: PATIENCE}, async t => {
  const wrong = {};
  await each(t, [320, 390, 480, 600, 700], async width => {
    const page = await open(site, 'docs-guide', {viewport: tall(width), touch: true});
    const gaps = await page.locator('.site-foot nav a').evaluateAll(nodes => nodes.map(node => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect(); })
      .flatMap((box, at, all) => at && Math.abs(all[at - 1].top - box.top) < 4 ? [Math.round(box.left - all[at - 1].right)] : []));
    if (Math.max(...gaps) - Math.min(...gaps) > 2 || Math.max(...gaps) > 32) wrong[width] = gaps;
    await page.done();
  });
  assert.deepEqual(wrong, {});
});

test('the book’s copy keys stand beside the code, and its tables never cut a word', {timeout: PATIENCE}, async t => {
  const wrong = [];
  await each(t, [['docs-guide', 390], ['docs-guide', 1440], ['docs-tables', 320], ['docs-tables', 390], ['docs-tables', 600], ['docs-tables', 768], ['docs-tables', 1440], ['docs-reference', 320], ['docs', 390]], async ([name, width]) => {
    const touch = width < 1080, page = await open(site, name, {viewport: tall(width), touch});
    wrong.push(...await page.evaluate(least => {
      const found = [];
      for (const key of document.querySelectorAll('.content pre > .buttons button')) {
        const box = key.getBoundingClientRect(), code = key.closest('pre').querySelector('code').getBoundingClientRect();
        if (box.width < least || box.height < least) found.push(`copy key ${Math.round(box.width)}×${Math.round(box.height)}`);
        if (box.left < code.right && box.right > code.left && box.top < code.bottom && box.bottom > code.top) found.push('copy key over the code');
      }
      const walker = document.createTreeWalker(document.querySelector('.content main'), NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) { const text = walker.currentNode; if (!text.parentElement.closest('td, th')) continue;
        for (const {0: word, index} of text.data.matchAll(/[^\s\-/]+[-/]?/g)) { const range = document.createRange(); range.setStart(text, index); range.setEnd(text, index + word.length); if (new Set([...range.getClientRects()].map(line => Math.round(line.top))).size > 1) found.push(`"${word}" is cut`); } }
      return [...new Set(found)];
    }, touch ? 48 : 44).then(found => found.map(problem => `${name} ${width}: ${problem}`)));
    await page.done();
  });
  assert.deepEqual(wrong, []);
});

test('the marketplace and the benchmarks can be reached from every chapter at every width', {timeout: PATIENCE}, async t => {
  await each(t, ['docs-guide', 'docs-staff'].flatMap(name => [320, 390, 700, 768, 900, 1024, 1100, 1200, 1440].map(width => [name, width])), async ([name, width]) => {
    const page = await open(site, name, {viewport: tall(width), touch: width < 1080}), links = href => page.locator(`.site-header a[href="${href}"], #mdbook-sidebar a[href="${href}"]`);
    const shown = async href => (await Promise.all((await links(href).all()).map(link => link.isVisible()))).some(Boolean);
    if (!await shown('/mods/') || !await shown('/benchmarks/')) await page.locator('#mdbook-sidebar-toggle').click();
    for (const href of ['/mods/', '/benchmarks/']) assert.ok(await shown(href), `${name} ${width}: ${href}`);
    await page.done();
  });
});

test('fonts that arrive late barely move a page at any common width', {timeout: PATIENCE}, async t => {
  const shifts = {};
  await each(t, ['home', 'official-mod', 'mods', 'docs-guide', 'dashboard', 'not-found'].flatMap(name => [390, 768, 1024, 1280, 1440].map(width => [name, width])), async ([name, width]) => {
    const page = await open(site, name, {viewport: tall(width), touch: width < 1080, fonts: 700});
    await page.waitForTimeout(300);
    const {shift, moved} = await page.evaluate(() => ({shift: window.shift, moved: [...new Set(window.shifted)].slice(0, 6).join(' | ')}));
    if (shift >= .05) shifts[`${name} ${width}`] = `${shift.toFixed(3)} ${moved}`;
    await page.done();
  });
  assert.deepEqual(shifts, {});
});

test('a page that arrives in pieces never moves what a phone already shows', {timeout: PATIENCE}, async t => {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  // Stops halfway through the HTML of a page, as a slow connection does, just before the element named by `cut`.
  const slow = require('node:http').createServer(async (request, response) => {
    const {pathname, searchParams} = new URL(request.url, 'http://site.invalid'), cut = searchParams.get('cut'), answer = await fetch(site.origin + pathname), body = Buffer.from(await answer.arrayBuffer());
    response.writeHead(answer.status, {'content-type': answer.headers.get('content-type')});
    if (!cut) return response.end(body);
    const html = body.toString(), at = html.indexOf(cut, html.indexOf('<main'));
    response.write(html.slice(0, at));
    setTimeout(() => response.end(html.slice(at)), 500);
  });
  await new Promise(resolve => slow.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${slow.address().port}`, wrong = {};
  try {
    await each(t, [['/benchmarks/', '<table class="scores"'], ['/', '<div class="hero-main"'], ['/', '<div class="actions"'], ['/', '<div class="warning"'], ['/mod/', '<div class="hero-side"'], ['/mod/', '<div class="warning"'], ['/404.html', '<nav ']], async ([url, cut]) => {
      // Emulating a phone in full makes the browser hold its first paint back, which would hide the very thing this looks for.
      const context = await site.browser.newContext({viewport: PHONE, hasTouch: true, reducedMotion: 'reduce'}), page = await context.newPage();
      await page.addInitScript(() => { window.shift = 0; new PerformanceObserver(list => { for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.shift += entry.value; }).observe({type: 'layout-shift', buffered: true}); });
      await page.route(address => address.origin !== origin, route => route.abort());
      await page.goto(`${origin}${url}?cut=${encodeURIComponent(cut)}`);
      await page.waitForTimeout(400);
      const shift = await page.evaluate(() => window.shift);
      if (shift >= .05) wrong[`${url} before ${cut}`] = shift;
      await context.close();
    });
  } finally { slow.closeAllConnections(); slow.close(); }
  assert.deepEqual(wrong, {});
});

test('the loading line never covers the tabs, and a tap on one goes through', {timeout: PATIENCE}, async t => {
  const wrong = {}, REST = /\/v1\/(?!me$)/;
  await each(t, ['mods', 'mods-signed-in', 'mods-review', 'dashboard-roles'].flatMap(name => [[320, 568], [360, 640], [390, 844], [568, 320], [640, 360], [844, 390], [1440, 900]].map(size => [name, ...size])), async ([name, width, height]) => {
    // The account answers, so the tabs are there, and nothing else ever does.
    const page = await open(site, name, {viewport: {width, height}, touch: width < 1080, hold: REST, until: '#navigation a'});
    const covered = await page.evaluate(() => {
      const line = document.querySelector('#app > [role="status"]'), found = [];
      if (!line || !line.checkVisibility({visibilityProperty: true})) return ['there is no loading line'];
      const text = document.createRange(); text.selectNodeContents(line);
      for (const at of [line.getBoundingClientRect(), text.getBoundingClientRect()]) for (const node of document.querySelectorAll('.site-header, .market-heading h1, .market-heading p, #account button, #navigation a')) {
        const box = node.getBoundingClientRect();
        if (box.width && Math.min(at.right, box.right) > Math.max(at.left, box.left) && Math.min(at.bottom, box.bottom) > Math.max(at.top, box.top)) found.push(node.textContent.trim().slice(0, 20) + ' is under it');
      }
      if (getComputedStyle(line).pointerEvents !== 'none') found.push('it takes taps');
      return [...new Set(found)];
    });
    if (covered.length) wrong[`${name} ${width}x${height}`] = covered;
    await page.done();
  });
  await each(t, ['mods', 'mods-signed-in'].flatMap(name => [[320, 568], [360, 640], [844, 390]].map(size => [name, ...size])), async ([name, width, height]) => {
    const page = await open(site, name, {viewport: {width, height}, touch: true, delay: 520, hold: REST, until: '#navigation a'}), box = await page.locator('#navigation a', {hasText: 'library'}).boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(100);
    const {hash} = new URL(page.url());
    if (hash !== '#/library') wrong[`${name} ${width}x${height}, a tap on Library`] = `leads to "${hash}"`;
    await page.done();
  });
  assert.deepEqual(wrong, {});
});

test('a slow device sees nothing jump while a screen loads', {timeout: PATIENCE}, async t => {
  const wrong = {};
  await each(t, ['mods-signed-in', 'mod-detail-moderator', 'mods-review', 'dashboard-roles'].flatMap(name => [[320, 568], [360, 640], [390, 844], [1440, 900]].map(size => [name, ...size])), async ([name, width, height]) => {
    // Slowly enough for each half-drawn screen to reach the display, as it does on an old phone.
    const page = await open(site, name, {viewport: {width, height}, touch: width < 1080, delay: 400, slow: 12});
    await page.waitForTimeout(500);
    const {shift, moved} = await page.evaluate(() => ({shift: window.shift, moved: window.shifted.join(' | ').slice(0, 160)}));
    if (shift >= .02) wrong[`${name} ${width}x${height}`] = `${shift.toFixed(3)} ${moved}`;
    await page.done();
  });
  assert.deepEqual(wrong, {});
});

test('a published release never contradicts how it was checked, and sensitive permissions say so', async t => {
  await each(t, ['mod-detail-automatic', 'mod-detail-permissions'], async name => {
    const page = await open(site, name), review = await page.locator('.review-status').innerText();
    if (name === 'mod-detail-automatic') {
      assert.match(review, /Published automatically/);
      assert.doesNotMatch(review, /Staff review every release by hand before it goes live/);
    } else {
      assert.match(review, /Staff review every release by hand/);
      const packets = page.locator('.project-content .perm-list li', {hasText: 'Session packets'});
      assert.equal(await packets.locator('.tag').innerText(), 'Sensitive');
      assert.equal(await page.locator('.project-content .perm-list li', {hasText: 'WASI runtime'}).locator('.tag').count(), 0);
    }
    await page.done();
  });
});

test('an account that fails to load says so beside its place, keeps the mods and can be tried again', async t => {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  const page = await open(site, 'mods-session-failed');
  assert.equal(await page.locator('.mod-card').count(), 8);
  assert.match(await page.locator('#account').innerText(), /account didn’t load/i);
  assert.equal(await page.locator('#feedback').innerText(), '');
  await page.route('**/v1/me', route => route.fulfill({status: 200, headers: {'access-control-allow-origin': site.origin, 'access-control-allow-credentials': 'true'}, json: {account: null, library: [], csrf: 'x'}}));
  await page.locator('#account').getByRole('button', {name: 'Try again'}).click();
  await page.locator('#account').getByRole('button', {name: 'Sign in with Google'}).waitFor();
  assert.equal(await page.locator('.mod-card').count(), 8);
  await page.done();
});

test('a picture that fails explains itself, and the chosen picture is marked', async t => {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  const page = await open(site, 'mod-detail'), keys = page.locator('.gallery-thumbs button');
  assert.deepEqual(await keys.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-pressed'))), ['true', 'false']);
  const frames = await keys.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).borderImageSource));
  assert.notEqual(frames[0], frames[1]);
  await page.route('**/media/**', route => route.abort());
  await keys.nth(1).click();
  const notice = page.locator('.project-content .notice');
  await notice.waitFor();
  assert.match(await notice.innerText(), /picture didn’t load/i);
  assert.doesNotMatch(await notice.innerText(), /session|release status/i);
  await page.unroute('**/media/**');
  await notice.getByRole('button', {name: 'Try again'}).click();
  await page.locator('.gallery-picture').waitFor();
  await page.done();
});

test('a report can be cancelled, and its key is away while the form is open', async t => {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  const page = await open(site, 'mod-report');
  assert.equal(await page.locator('.report-link').isVisible(), false);
  await page.getByRole('button', {name: 'Cancel'}).click();
  assert.equal(await page.locator('#report-details').count(), 0);
  assert.ok(await page.locator('.report-link').isVisible());
  assert.equal(await page.evaluate(() => document.activeElement.className.includes('report-link')), true);
  await page.done();
});

test('the score line drops yesterday’s figures when the chart fails, and the chart writes times one way', async t => {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  const page = await open(site, 'home'), score = name => page.locator(`[data-score="${name}"]`).innerText();
  assert.equal(await score('peak'), '207');
  const [first, , last] = await page.locator('#history-plot text:not([text-anchor="end"]), #history-plot text[text-anchor="end"]').evaluateAll(nodes => nodes.map(node => node.textContent).filter(text => /[A-Z]/i.test(text)));
  assert.match(first, /^Sat 14:05$/);
  assert.match(last, /^Sun 14:05$/);
  assert.match(await page.locator('#history-detail').innerText(), /UTC/);
  await page.route('**/v1/presence/history**', route => route.abort());
  await page.locator('[data-history-range="7d"]').click();
  await page.locator('#history-retry').waitFor();
  assert.deepEqual([await score('peak'), await score('average')], ['--', '--']);
  assert.equal(await page.locator('[data-trend]').isVisible(), false);
  await page.done();
});

test('every audit entry says when it happened', async t => {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  const page = await open(site, 'mods-audit'), rows = await page.locator('#app tbody tr').count();
  assert.equal(await page.locator('#app thead th').first().textContent(), 'When');
  const times = await page.locator('#app tbody time').allInnerTexts();
  assert.equal(times.length, rows);
  assert.ok(times.every(time => /^\d{1,2} \w{3,4} 2026, \d\d:\d\d UTC$/.test(time)), times[0]);
  await page.done();
});

test('everything in a hero stays between the page’s margins', {timeout: PATIENCE}, async t => {
  const wrong = {};
  await each(t, ['home', 'official-mod'].flatMap(name => [320, 390, 480, 640, 641, 700, 768, 800, 801, 900, 1024, 1100, 1280, 1440].map(width => [name, width])), async ([name, width]) => {
    const page = await open(site, name, {viewport: tall(width), touch: width < 1080});
    const past = await page.evaluate(() => {
      const hero = document.querySelector('.hero'), {paddingLeft, paddingRight} = getComputedStyle(hero), left = parseFloat(paddingLeft), right = hero.clientWidth - parseFloat(paddingRight);
      return [...hero.querySelectorAll('.hud, .scoreline, .warning, .hero-main, .hero-grid, .split')].filter(node => { const box = node.getBoundingClientRect(); return box.width && (box.left < left - 1 || box.right > right + 1); }).map(node => `${node.className} ends at ${Math.round(node.getBoundingClientRect().right)} of ${Math.round(right)}`);
    });
    if (past.length) wrong[`${name} ${width}`] = past;
    await page.done();
  });
  assert.deepEqual(wrong, {});
});

test('gallery frames in one row are equally tall', {timeout: PATIENCE}, async t => {
  const wrong = {};
  await each(t, [390, 768, 901, 1024, 1280, 1440, 1920], async width => {
    const page = await open(site, 'home', {viewport: {width, height: 1000}, touch: width < 1080});
    const boxes = await page.evaluate(async () => {
      for (const image of document.querySelectorAll('.gallery img')) { image.loading = 'eager'; await image.decode().catch(() => {}); }
      return Object.fromEntries([...document.querySelectorAll('.gallery .frame')].map(node => { const {height, width} = node.getBoundingClientRect(), image = node.querySelector('img').getBoundingClientRect(), own = node.getBoundingClientRect();
        return [node.parentElement.className, {height, width, inside: image.left >= own.left + 10 && image.right <= own.right - 10 && image.top >= own.top + 10 && image.bottom <= own.bottom - 10}]; }));
    });
    // One column makes every frame a row of its own, and all of them the same shape.
    const rows = width > 900 ? [['shot-forest', 'shot-pvp'], ['shot-cave', 'shot-river']] : [Object.keys(boxes)];
    const uneven = rows.filter(row => Math.max(...row.map(name => boxes[name].height)) - Math.min(...row.map(name => boxes[name].height)) > .5).map(row => row.map(name => `${name} ${boxes[name].height.toFixed(1)}`));
    const loose = Object.keys(boxes).filter(name => !boxes[name].inside);
    if (uneven.length || loose.length) wrong[width] = {uneven, loose};
    await page.done();
  });
  assert.deepEqual(wrong, {});
});

test('a release in the review queue stays inside its own entry', {timeout: PATIENCE}, async t => {
  const wrong = {};
  await each(t, [320, 390, 481, 600, 768, 901, 1024, 1201, 1440], async width => {
    const page = await open(site, 'mods-review-long-build', {viewport: tall(width), touch: width < 1080});
    assert.match(await page.locator('.queue').innerText(), /developmentbuild2026122900|develop/);
    const past = await page.locator('.queue a').evaluateAll(nodes => nodes.flatMap(node => { const own = node.getBoundingClientRect(), walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT), found = [];
      while (walker.nextNode()) { const range = document.createRange(); range.selectNodeContents(walker.currentNode); for (const line of range.getClientRects()) if (line.right > own.right - 4 || line.left < own.left) found.push(`${walker.currentNode.data.slice(0, 34)} ends at ${Math.round(line.right)} of ${Math.round(own.right)}`); }
      return found; }));
    if (past.length) wrong[width] = past;
    await page.done();
  });
  assert.deepEqual(wrong, {});
});

test('an outage has one way back, and an account that stays down says so once the mods return', async t => {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  for (const viewport of [PHONE, DESKTOP]) {
    const page = await open(site, 'mods-offline', {viewport, touch: viewport === PHONE}), retries = page.getByRole('button', {name: 'Try again'}), google = page.getByRole('button', {name: 'Sign in with Google'});
    assert.equal(await retries.count(), 1, 'one retry while everything is down');
    assert.equal(await google.count(), 0, 'signing in cannot work while the account cannot be read');
    const api = async (status, json) => ({status, headers: {'access-control-allow-origin': site.origin, 'access-control-allow-credentials': 'true'}, json});
    const working = await open(site, 'mods'), listing = await working.evaluate(() => fetch(window.CINNABAR_DOWNLOADS.marketplace.api_url + '/mods', {credentials: 'include'}).then(answer => answer.json()));
    await working.done();
    await page.route('**/v1/mods', async route => route.fulfill(await api(200, listing)));
    await retries.click();
    await page.waitForSelector('.mod-card');
    assert.equal(await page.locator('.mod-card').count(), 8);
    assert.match(await page.locator('#account').innerText(), /account didn’t load/i);
    assert.equal(await google.count(), 0);
    assert.equal(await retries.count(), 1, 'the account has its own retry');
    await page.route('**/v1/me', async route => route.fulfill(await api(200, {account: null, library: [], csrf: 'x'})));
    await retries.click();
    await google.waitFor();
    assert.equal(await retries.count(), 0);
    assert.equal(await page.locator('.mod-card').count(), 8);
    await page.done();
  }
});

test('an empty day of player counts clears yesterday’s figures too', async t => {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  const page = await open(site, 'home'), score = name => page.locator(`[data-score="${name}"]`).innerText();
  assert.equal(await score('peak'), '207');
  await page.locator('[data-history-range="7d"]').click();
  await page.waitForSelector('#history-plot:not([hidden])');
  assert.equal(await score('peak'), '207', 'another range leaves the day’s figures alone');
  await page.route('**/v1/presence/history**', route => route.fulfill({status: 200, headers: {'access-control-allow-origin': '*'}, json: {range: '24h', from: 1797688800000, to: 1797775200000, interval_ms: 60000, points: []}}));
  await page.locator('[data-history-range="24h"]').click();
  await page.getByText('No history yet').waitFor();
  assert.deepEqual([await score('peak'), await score('average')], ['--', '--']);
  assert.equal(await page.locator('[data-trend]').isVisible(), false);
  assert.equal(await page.locator('#history-retry').isVisible(), false, 'an empty answer is not a failure');
  await page.done();
});

test('the actions under a mod never cover each other', {timeout: PATIENCE}, async t => {
  const wrong = {};
  await each(t, [320, 390, 768, 1024, 1280, 1440], async width => {
    const page = await open(site, 'mod-detail-moderator', {viewport: tall(width), touch: width < 1080});
    const found = await page.locator('.project-actions > *').evaluateAll(nodes => {
      const boxes = nodes.map(node => { node.scrollIntoView({block: 'center', behavior: 'instant'}); const box = node.getBoundingClientRect(), y = (box.top + box.bottom) / 2; return {name: node.textContent, left: box.left, right: box.right, top: box.top + scrollY, bottom: box.bottom + scrollY, reached: [box.left + 3, box.right - 3].every(x => node.contains(document.elementFromPoint(x, y)))}; });
      return boxes.flatMap((a, at) => [...(a.reached ? [] : [a.name + ' cannot be clicked near an edge']), ...boxes.slice(at + 1).filter(b => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0).map(b => `${a.name} / ${b.name}`)]);
    });
    if (found.length) wrong[width] = found;
    await page.done();
  });
  assert.deepEqual(wrong, {});
});

test('on phones no table in any chapter cuts a word or lets a label touch its value', {timeout: PATIENCE}, async t => {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  const fs = require('node:fs'), path = require('node:path'), book = path.join(path.resolve(process.env.CINNABAR_SITE_OUTPUT || path.join(__dirname, '../dist')), 'docs/modding');
  const chapters = fs.readdirSync(book, {recursive: true}).filter(file => file.endsWith('.html') && /<table/.test(fs.readFileSync(path.join(book, file), 'utf8')) && !/toc\.html$/.test(file)), wrong = {};
  let tables = 0;
  assert.ok(chapters.length > 40);
  await each(t, chapters, async chapter => {
    const context = await site.browser.newContext({viewport: PHONE, hasTouch: true, isMobile: true, reducedMotion: 'reduce'}), page = await context.newPage();
    await page.route(url => url.origin !== site.origin, route => route.abort());
    await page.goto(`${site.origin}/docs/modding/${chapter}`);
    await page.evaluate(() => document.fonts.ready);
    for (const width of [320, 390]) {
      await page.setViewportSize({width, height: 844});
      const {count, found} = await page.evaluate(() => {
        const found = new Set(), all = [...document.querySelectorAll('.content main table')];
        for (const cell of document.querySelectorAll('.content main table :is(td, th)')) {
          const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT); let first = null;
          while (walker.nextNode()) { const text = walker.currentNode; if (!text.data.trim()) continue;
            // A joined name such as MouseMiddle may break between its words, but not inside one.
            for (const {0: word, index} of text.data.matchAll(/[A-Z]?[a-z]{2,}|[A-Z]{2,}/g)) { const range = document.createRange(); range.setStart(text, index); range.setEnd(text, index + word.length); const lines = [...range.getClientRects()].filter(line => line.width > 0); if (new Set(lines.map(line => Math.round(line.top))).size > 1) found.add(`"${word}" is cut`); }
            const range = document.createRange(); range.selectNodeContents(text); first ||= [...range.getClientRects()].find(line => line.width > 0); }
          const label = getComputedStyle(cell, '::before');
          if (first && label.content !== 'none' && label.content !== 'normal' && label.display !== 'none' && cell.dataset.label) {
            // The label is drawn on the first line at the cell's left edge, so its own width says where it ends.
            const own = cell.getBoundingClientRect(), ruler = document.createElement('span'); ruler.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${label.font}`; ruler.textContent = cell.dataset.label; document.body.append(ruler);
            const drawn = Math.min(ruler.getBoundingClientRect().width, parseFloat(label.width) || Infinity); ruler.remove();
            if (first.top < own.top + 24 && first.left - (own.left + drawn) < 8) found.add(`label "${cell.dataset.label}" ends ${Math.round(first.left - own.left - drawn)}px from its value`);
          }
        }
        for (const table of all) if (table.getBoundingClientRect().width > table.parentElement.clientWidth + 1 && !/auto|scroll/.test(getComputedStyle(table.parentElement).overflowX)) found.add('a table runs past its frame');
        return {count: all.length, found: [...found]};
      });
      if (width === 390) tables += count;
      if (found.length) wrong[`${chapter} ${width}`] = found;
    }
    await context.close();
  });
  assert.ok(tables >= 190, `${tables} tables`);
  assert.deepEqual(wrong, {});
});

test('a mod that asks for a sensitive permission says so in the catalogue and beside its install key', async t => {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  const list = await open(site, 'mods');
  const marked = await list.locator('.mod-card:has(.tag.sensitive) h3').allInnerTexts();
  assert.deepEqual(marked.sort(), ['Freelook', 'Keystrokes', 'Party Sync']);
  await list.done();
  for (const [name, count] of [['mod-detail-plain', 1], ['mod-detail', 0]]) {
    const page = await open(site, name), card = page.locator('.permission-disclosure');
    assert.equal(await card.evaluate(node => node.open), false);
    assert.equal(await card.locator('summary .tag.sensitive').count(), count, name);
    if (count) assert.ok(await card.locator('summary .tag.sensitive').isVisible());
    await page.done();
  }
});

test('the account keeps its distance from the install panel', {timeout: PATIENCE}, async t => {
  const wrong = {};
  await each(t, ['mod-detail', 'mod-detail-moderator'].flatMap(name => [768, 901, 1024, 1100, 1199, 1200, 1440].map(width => [name, width])), async ([name, width]) => {
    const page = await open(site, name, {viewport: tall(width), touch: width < 1080});
    const gap = await page.evaluate(() => { const panel = document.querySelector('.project-sidebar').getBoundingClientRect(); return Math.min(...[...document.querySelectorAll('#account button')].map(node => node.getBoundingClientRect()).map(box => panel.top - box.bottom)); });
    if (gap < 16) wrong[`${name} ${width}`] = gap;
    await page.done();
  });
  assert.deepEqual(wrong, {});
});

test('the moon never stands behind the logotype', {timeout: PATIENCE}, async t => {
  const wrong = {};
  await each(t, ['home', 'official-mod'].flatMap(name => [320, 324, 328, 332, 335, 340, 344, 360, 390, 768, 1440].map(width => [name, width])), async ([name, width]) => {
    const page = await open(site, name, {viewport: tall(width), touch: width < 1080});
    await page.waitForTimeout(250);
    const pale = await page.evaluate(() => {
      const canvas = document.querySelector('canvas[data-scene="surface"]'), box = canvas.getBoundingClientRect(), unit = box.width / canvas.width, logo = document.querySelector('.hero h1 img').getBoundingClientRect();
      const {data} = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height); let pale = 0;
      for (let y = Math.floor((logo.top + logo.height * .16 - box.top) / unit); y < (logo.bottom - logo.height * .16 - box.top) / unit; y++) for (let x = Math.max(0, Math.floor((logo.left - box.left) / unit)); x < Math.min(canvas.width, (logo.right - box.left) / unit); x++) { const at = (y * canvas.width + x) * 4; if (data[at + 2] > 130 && data[at] > 75) pale++; }
      return pale;
    });
    // A few single stars may shine through; the moon alone has more than fifty pale pixels.
    if (pale > 24) wrong[`${name} ${width}`] = pale;
    await page.done();
  });
  assert.deepEqual(wrong, {});
});

test('searching from the drawer keeps a search that is already open', async t => {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  for (const way of ['shortcut', 'key']) {
    const page = await open(site, 'docs-guide', {viewport: PHONE, touch: true}), key = page.locator('#mdbook-search-toggle');
    await key.click();
    await page.keyboard.type('hud');
    await page.locator('#mdbook-searchresults li').first().waitFor();
    await page.locator('#mdbook-sidebar-toggle').click();
    if (way === 'shortcut') await page.keyboard.press('/'); else await key.click();
    assert.equal(await page.locator('#mdbook-sidebar-toggle-anchor').isChecked(), false, way);
    assert.equal(await key.getAttribute('aria-expanded'), 'true', `${way}: the search stays open`);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'mdbook-searchbar', way);
    assert.equal(await page.locator('#mdbook-searchbar').inputValue(), 'hud', way);
    await page.done();
  }
});

test('the cards to the next and previous chapter never cut a word', {timeout: PATIENCE}, async t => {
  const wrong = {};
  await each(t, ['docs', 'docs-guide', 'docs-reference', 'docs-tables'].flatMap(name => [320, 340, 360, 361, 390].map(width => [name, width])), async ([name, width]) => {
    const page = await open(site, name, {viewport: tall(width), touch: true});
    const cut = await page.locator('.nav-wrapper .chapter-name').evaluateAll(nodes => nodes.flatMap(node => [...node.firstChild.data.matchAll(/\S+/g)].filter(({0: word, index}) => { const range = document.createRange(); range.setStart(node.firstChild, index); range.setEnd(node.firstChild, index + word.length); return new Set([...range.getClientRects()].map(line => Math.round(line.top))).size > 1; }).map(([word]) => word)));
    if (cut.length) wrong[`${name} ${width}`] = cut;
    await page.done();
  });
  assert.deepEqual(wrong, {});
});
