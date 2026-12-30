/** Checks the built benchmarks page in a real browser: layout, targets, contrast, focus and layout shift in every state. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');
const {chromium} = require('playwright-core');

const output = process.env.CINNABAR_SITE_OUTPUT || path.resolve(__dirname, '../dist');
const axe = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const recorded = fs.readFileSync(path.join(__dirname, 'fixtures/benchmarks-index.synthetic.json'), 'utf8');
const live = change => { const value = JSON.parse(recorded); if (change) change(value); return value; };
const EMPTY = {updatedAt: null, runs: [], rigs: []};
const PHONE = {width: 390, height: 844}, DESKTOP = {width: 1440, height: 900};
// Both sides of every breakpoint, and the widths between them.
const WIDTHS = [320, 360, 390, 600, 601, 768, 900, 901, 1024, 1101, 1152, 1200, 1240, 1280, 1281, 1320, 1440];
const TYPES = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp'};
/** The longest driver, PC and run names the API accepts, on two PCs that need their names shown. */
const long = live(value => {
  const driver = '1' + 'a'.repeat(63), id = letter => letter.repeat(64);
  Object.assign(value.rigs[0], {rigId: id('A')});
  for (const series of value.rigs[0].series) { series.latest.driver = driver; for (const point of series.history) point.driver = driver; }
  value.runs.forEach((run, at) => Object.assign(run, {driver, runId: String(at) + id('r').slice(1), rigId: run.rigId === 'rig-a' ? id('A') : id('B'), hardware: value.rigs[0].hardware}));
});
const STATES = {
  empty: {body: EMPTY}, failed: {}, live: {body: live()}, long: {body: long}, longOther: {body: long, search: `?rig=${'B'.repeat(64)}`},
  withheldPc: {body: live(), search: '?rig=rig-b'}, highResolution: {body: live(), search: '?resolution=1440p'}, simplified: {body: live(), search: '?scene=vista_96_lod'},
  near: {body: live(), search: '?distance=12'}, join: {body: live(), search: '?scene=cold_join'}, sampleSimplified: {body: EMPTY, search: '?distance=96'},
  sameGpu: {body: live(value => { for (const run of value.runs) if (run.rigId === 'rig-b') run.hardware = value.rigs[0].hardware; })},
  unpaired: {body: live(value => { for (const series of value.rigs[0].series) series.latest.pairs = []; })},
  halfPaired: {body: live(value => { for (const series of value.rigs[0].series) series.latest.pairs = series.latest.pairs.filter(pair => ![pair.left, pair.right].includes('perlin')); })},
  mac: {body: EMPTY, search: '?rig=placeholder:macos'}, macFailed: {search: '?rig=placeholder:macos'},
  otherPc: {body: live(value => { value.runs = []; value.rigs[0].hardware = {os: 'linux', cpu: 'other', gpu: 'other', ram_gib: 16, refresh_hz: 60}; })},
};

let browser, server, origin, unavailable;
test.before(async () => {
  server = http.createServer((request, response) => {
    const {pathname} = new URL(request.url, 'http://site.invalid'), file = path.join(output, pathname.endsWith('/') ? pathname + 'index.html' : pathname);
    if (!file.startsWith(output) || !fs.existsSync(file)) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, {'content-type': TYPES[path.extname(file)] || 'application/octet-stream'});
    response.end(fs.readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  const chrome = process.env.CHROME_BIN || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
  if (fs.existsSync(chrome)) browser = await chromium.launch({executablePath: chrome});
  // CI has a browser, so there a missing one is a failure and not a reason to skip.
  else if (process.env.CI) throw new Error('Chrome is missing: ' + chrome);
  else unavailable = 'Chrome unavailable for browser checks';
});
test.after(async () => { if (browser) await browser.close(); server.close(); });

/** Opens the page with one API answer, `delay` milliseconds after it is asked. */
async function open(t, {body, search = '', delay = 0}, viewport) {
  if (unavailable) return t.skip(unavailable);
  const context = await browser.newContext({viewport, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write']}), page = await context.newPage();
  const answer = {body}, errors = [];
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => { window.shift = 0; new PerformanceObserver(list => { for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.shift += entry.value; }).observe({type: 'layout-shift', buffered: true}); });
  await page.route(url => url.origin !== origin, async route => {
    await new Promise(resolve => setTimeout(resolve, delay));
    return answer.body ? route.fulfill({status: 200, headers: {'access-control-allow-origin': '*'}, json: answer.body}) : route.abort();
  });
  await page.goto(`${origin}/benchmarks/${search}`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForSelector('#benchmark-refresh:not([hidden])');
  return Object.assign(page, {answer, errors, done: () => context.close()});
}

/** Collects everything wrong with the page as it stands. */
async function problems(page) {
  await page.evaluate(() => { for (const drawer of document.querySelectorAll('details')) drawer.open = true; });
  if (!await page.evaluate(() => 'axe' in window)) await page.addScriptTag({content: axe});
  return page.evaluate(async () => {
    // Bars that stick would cover whatever the page is scrolled to.
    scrollTo(0, 0);
    // A box can fit while the words in it run past its edge, so both are measured.
    const extent = node => { const range = document.createRange(), box = node.getBoundingClientRect(); range.selectNodeContents(node); const text = node.children.length ? box : range.getBoundingClientRect();
      return text.width ? {left: Math.min(box.left, text.left), right: Math.max(box.right, text.right), top: Math.min(box.top, text.top), bottom: Math.max(box.bottom, text.bottom)} : box; };
    // Words kept only for screen readers sit in a box of one pixel.
    const seen = node => { const {width, height} = node.getBoundingClientRect(); return width > 1 && height > 1 && !node.closest('.skip-to-content, .visually-hidden'); };
    const name = node => (node.id || node.className || node.tagName) + ': ' + node.textContent.trim().slice(0, 40), all = selector => [...document.querySelectorAll(selector)].filter(seen);
    const report = await axe.run(document, {runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']});
    // Only links inside a sentence are exempt from the target size.
    const small = all('a, button, select, summary').filter(node => getComputedStyle(node).display !== 'inline')
      .filter(node => { const {width, height} = node.getBoundingClientRect(); return width < 47.9 || height < 47.9; }).map(name);
    const inline = all('a').filter(node => getComputedStyle(node).display === 'inline' && !node.closest('p, small')).map(name);
    const digits = [], walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) { const {data, parentElement: node} = walker.currentNode; if (/\d/.test(data) && !node.closest('script, style') && !getComputedStyle(node).fontVariantNumeric.includes('tabular-nums')) digits.push(name(node)); }
    const edge = document.documentElement.clientWidth, strips = node => node.closest('.keys, thead');
    const outside = all('body *').filter(node => !strips(node) && extent(node).right > edge + .5).map(name);
    const clipped = all('tbody th, tbody td, .value, .pill, button, dd, .badge').filter(node => node.scrollWidth > node.clientWidth + 1).map(name);
    const boxes = all('.scores tbody :is(th, td), .rows tbody :is(th, td), .rows tbody :is(a, button), .digest > *, .digest-note, .lead-line > *, .evidence > *, .rows tbody small, .keys button, .facts dt, .proof > *, .pill, .value > *, .word, .notice p, .notice button, .chart figcaption, .chart li, .plot .scale, .plot .date, .headline h2, .verdict, caption > *, .jump a');
    const overlap = [];
    boxes.forEach((first, at) => { for (const second of boxes.slice(at + 1)) {
      if (first.contains(second) || second.contains(first)) continue;
      const a = extent(first), b = extent(second);
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) overlap.push(name(first) + ' / ' + name(second));
    } });
    // A point just inside each edge of a control has to reach that control.
    const blocked = all('main :is(a, button, select, summary)').filter(node => getComputedStyle(node).display !== 'inline').filter(node => {
      node.scrollIntoView({block: 'center', inline: 'nearest', behavior: 'instant'});
      const {left, right, top, bottom} = node.getBoundingClientRect(), middle = (top + bottom) / 2;
      return [[left + 2, middle], [(left + right) / 2, middle], [right - 2, middle], [(left + right) / 2, top + 2], [(left + right) / 2, bottom - 2]].some(([x, y]) => { const hit = document.elementFromPoint(x, y); return !hit || !(node.contains(hit) || hit.contains(node) && hit.matches('label')); });
    }).map(name);
    scrollTo(0, 0);
    const found = {blocked, axe: report.violations.map(entry => entry.id + ': ' + entry.nodes[0].target), unsure: report.incomplete.filter(entry => entry.id === 'color-contrast').flatMap(entry => entry.nodes.map(node => String(node.target))),
      small, inline, digits, outside, clipped, overlap, overflow: document.documentElement.scrollWidth > edge ? ['page'] : []};
    return Object.fromEntries(Object.entries(found).filter(([, list]) => list.length));
  });
}

// CI needs about 100 seconds for this on its own, and more beside the other browser file.
test('every state is accessible, fits and keeps 48px targets at every width', {timeout: 300000}, async t => {
  const jobs = Object.entries(STATES), wrong = {};
  await Promise.all(Array.from({length: 6}, async () => {
    for (let job; (job = jobs.shift());) {
      const [name, state] = job, page = await open(t, state, DESKTOP);
      if (!page) return;
      for (const width of WIDTHS) {
        await page.setViewportSize({width, height: width < 600 ? 844 : 900});
        // Crossing 600px redraws the page, which must not close the drawers in the middle of the checks.
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        const found = await problems(page);
        if (Object.keys(found).length) wrong[`${name} ${width}`] = found;
      }
      assert.deepEqual(page.errors, [], name);
      await page.done();
    }
  }));
  assert.deepEqual(wrong, {});
});

test('results that arrive late barely move the page', {timeout: 60000}, async t => {
  const shifts = {};
  await Promise.all(['empty', 'failed', 'live', 'mac', 'withheldPc'].flatMap(name => [PHONE, DESKTOP, {width: 1920, height: 1080}].map(async size => {
    const page = await open(t, {...STATES[name], delay: 400}, size);
    if (!page) return;
    await page.waitForTimeout(300);
    const shift = await page.evaluate(() => window.shift);
    if (shift >= .05) shifts[`${name} ${size.width}`] = shift;
    await page.done();
  })));
  assert.deepEqual(shifts, {});
});

test('a shared link shows its whole result the moment it is ready', async t => {
  // Reduced motion gives every element a short transition, which would uncover nested text one level per frame.
  for (const size of [PHONE, DESKTOP]) for (const name of ['withheldPc', 'highResolution', 'mac']) {
    if (unavailable) return t.skip(unavailable);
    const context = await browser.newContext({viewport: size, reducedMotion: 'reduce'}), page = await context.newPage();
    await page.addInitScript(() => { window.covered = null; new MutationObserver(() => {
      if (window.covered || 'choosing' in document.documentElement.dataset || !document.querySelector('#benchmark-refresh:not([hidden])')) return;
      window.covered = [...document.querySelectorAll('main :is(button, h2, p, th, td, span, b)')].filter(node => !node.closest('[hidden]') && getComputedStyle(node).visibility !== 'visible').map(node => node.textContent.slice(0, 30));
    }).observe(document, {subtree: true, attributes: true, childList: true}); });
    await page.route(url => url.origin !== origin, route => route.fulfill({status: 200, headers: {'access-control-allow-origin': '*'}, json: STATES[name].body}));
    await page.goto(`${origin}/benchmarks/${STATES[name].search}`);
    await page.waitForFunction(() => window.covered);
    assert.deepEqual(await page.evaluate(() => window.covered), [], `${name} ${size.width}`);
    await context.close();
  }
});

test('a shared link waits under one line, without a word about the sample', async t => {
  if (unavailable) return t.skip(unavailable);
  const context = await browser.newContext({viewport: PHONE}), page = await context.newPage();
  await page.route(url => url.origin !== origin, () => {});
  await page.goto(`${origin}/benchmarks/?rig=rig-b`);
  await page.waitForTimeout(500);
  assert.equal((await page.locator('.notice > div').innerText()).trim(), 'Checking for live results…');
  assert.equal(await page.locator('.headline').isVisible(), false);
  await context.close();
});

test('a blocked copy explains itself under its own key, and the whole SHA-256 fits', async t => {
  const digest = live().runs[0].sha256, wrong = [];
  for (const width of [320, 390, 600, 1281, 1440]) {
    const page = await open(t, STATES.live, {width, height: 844});
    if (!page) return;
    await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new DOMException('Denied', 'NotAllowedError')); });
    for (const place of ['runs', 'setup']) {
      await page.click(`#${place}-digest-fixture-08`);
      await page.waitForFunction(place => document.getElementById(place + '-status').textContent, place);
      // The text itself is measured, because a box can fit while the words in it run past its edge.
      const {shown, overflow, below} = await page.evaluate(([digest, id]) => {
        const text = node => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect(); };
        const notes = [...document.querySelectorAll('p, span')].filter(node => !node.children.length && node.textContent.includes(digest) && !node.closest('.visually-hidden') && node.getBoundingClientRect().width > 20);
        return {shown: notes.length, overflow: Math.max(0, ...notes.map(node => Math.round(text(node).right - innerWidth))), below: notes.map(node => Math.round(text(node).top - document.getElementById(id).getBoundingClientRect().bottom))};
      }, [digest, `${place}-digest-fixture-08`]);
      if (shown !== 1 || overflow || below[0] < 0 || below[0] > 24) wrong.push(`${place} ${width}: shown ${shown}, past the edge ${overflow}, below the key ${below}`);
      const found = await problems(page);
      if (Object.keys(found).length) wrong.push(`${place} ${width}: ${JSON.stringify(found)}`);
    }
    await page.done();
  }
  assert.deepEqual(wrong, []);
});

test('a blocked copy writes only under its own key, even when one run is named like the note of another', async t => {
  const wrong = [];
  for (const reversed of [false, true]) {
    const body = live(({runs}) => {
      const [first, second] = ['fixture-08', 'fixture-07'].map(id => runs.findIndex(run => run.runId === id));
      runs[second].runId = 'fixture-08-note';
      if (reversed) [runs[first], runs[second]] = [runs[second], runs[first]];
    });
    const page = await open(t, {body}, PHONE);
    if (!page) return;
    await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new DOMException('Denied', 'NotAllowedError')); });
    for (const id of ['runs-digest-fixture-08', 'runs-digest-fixture-08-note', 'setup-digest-fixture-08']) {
      const button = page.locator(`button[id="${id}"]`);
      await button.click();
      await page.waitForFunction(id => document.getElementById(id.split('-')[0] + '-status').textContent.includes(document.querySelector(`button[id="${id}"]`).dataset.digest), id);
      const found = await button.evaluate(button => {
        const ids = [...document.querySelectorAll('[id]')].map(node => node.id), own = button.closest('td, .proof').querySelector('.digest-note'), range = document.createRange();
        range.selectNodeContents(own);
        return {twice: ids.filter((id, at) => ids.indexOf(id) !== at), keys: [...document.querySelectorAll('[data-digest]')].filter(node => node.textContent !== 'Copy').map(node => node.id),
          own: own.textContent.includes(button.dataset.digest), others: [...document.querySelectorAll('.digest-note')].filter(node => node !== own && node.textContent).length, overflow: Math.max(0, Math.round(range.getBoundingClientRect().right - innerWidth))};
      });
      if (found.twice.length || found.keys.length || !found.own || found.others || found.overflow) wrong.push(`${id}${reversed ? ', reversed' : ''}: ${JSON.stringify(found)}`);
    }
    await page.done();
  }
  assert.deepEqual(wrong, []);
});

test('an unavailable comparison never reaches the status beside it', async t => {
  const wrong = [];
  for (const name of ['unpaired', 'halfPaired', 'live']) for (const width of [1281, 1320, 1440]) {
    const page = await open(t, STATES[name], {width, height: 900});
    if (!page) return;
    const {words, gap} = await page.evaluate(() => {
      const right = node => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect().right; };
      const lines = [...document.querySelectorAll('.compared tbody .lead-line i')];
      return {words: lines.map(node => node.textContent), gap: Math.min(...lines.map(node => node.closest('tr').querySelector('.pill').getBoundingClientRect().left - right(node)))};
    });
    assert.equal(words.includes('Unavailable'), name !== 'live');
    if (gap <= 0) wrong.push(`${name} ${width}: ${gap.toFixed(2)}px`);
    await page.done();
  }
  assert.deepEqual(wrong, []);
});

test('the accent marks the best value and never a client', async t => {
  for (const winner of ['cinnabar', 'retail', 'perlin']) {
    const page = await open(t, {body: live(value => { const {latest} = value.rigs[0].series[0]; latest.pairs = [];
      for (const {client, metrics} of latest.pooled) Object.assign(metrics, client === winner ? {avg_fps: 200, median_ms: 5} : {avg_fps: 100, median_ms: 10}); })}, DESKTOP);
    if (!page) return;
    const {accent, bars, marks} = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('i')), colour = (node, property) => getComputedStyle(node)[property];
      probe.style.color = 'var(--red-line)';
      const accent = colour(probe, 'color'), fills = [...document.querySelectorAll('.scores :is(.cell-fps, .cell-median) .bar span')];
      return {accent, bars: fills.map(node => [node.closest('tr').dataset.client, colour(node, 'backgroundColor')]),
        marks: [...document.querySelectorAll('.chart path, .chart i')].flatMap(node => [colour(node, 'stroke'), colour(node, 'backgroundColor'), colour(node, 'borderTopColor')])};
    });
    assert.equal(bars.length, 6);
    for (const [client, fill] of bars) assert.equal(fill === accent, client === winner, `${client} when ${winner} wins`);
    assert.ok(marks.length && !marks.includes(accent), 'a chart mark has the accent');
    await page.done();
  }
});

test('the best value is heavier than the ones it beats wherever it is marked', async t => {
  for (const [width, speeds] of [[1440, '.ladder thead small'], [1280, '.ladder .tops b']]) {
    const page = await open(t, STATES.live, {width, height: 900});
    if (!page) return;
    for (const place of ['.scores .cell-fps b', '.scores .cell-p99 b', '.compared .number', '.chart li b', speeds]) {
      const {best, beaten} = await page.evaluate(place => {
        const weigh = mark => [...document.querySelectorAll(place)].filter(node => node.closest(`[${mark}]`) && node.getBoundingClientRect().width > 1).map(node => Number(getComputedStyle(node.querySelector('b') || node).fontWeight));
        return {best: weigh('data-best'), beaten: weigh('data-beaten')};
      }, place);
      assert.ok(best.length && beaten.length, `${place} at ${width} shows no comparison`);
      assert.ok(Math.min(...best) > Math.max(...beaten), `${place} at ${width}: ${best} against ${beaten}`);
    }
    await page.done();
  }
});

test('two PCs with one GPU can be told apart on a phone', async t => {
  const page = await open(t, STATES.sameGpu, PHONE);
  if (!page) return;
  const notes = await page.locator('[data-rig] .tag').evaluateAll(nodes => nodes.map(node => [node.textContent, node.getBoundingClientRect().width > 20]));
  assert.deepEqual(notes, [['rig-a', true], ['rig-b', true]]);
  await page.done();
});

test('a phone shows the first FPS figure and its bar before any scrolling, and cuts no number in half', async t => {
  for (const name of ['empty', 'failed', 'live']) {
    const page = await open(t, STATES[name], PHONE);
    if (!page) return;
    const {bar, cut} = await page.evaluate(() => ({bar: document.querySelector('[data-client="cinnabar"] .cell-fps .bar').getBoundingClientRect().bottom,
      cut: [...document.querySelectorAll('.value b')].filter(node => { const {top, bottom} = node.getBoundingClientRect(); return top < innerHeight && bottom > innerHeight; }).map(node => node.textContent)}));
    assert.ok(bar <= PHONE.height, `${name}: the bar ends at ${bar}`);
    assert.deepEqual(cut, [], name);
    await page.done();
  }
});

test('choosing a scene from the table moves focus to its result, clear of everything that sticks', async t => {
  for (const size of [PHONE, DESKTOP]) {
    const page = await open(t, STATES.live, size);
    if (!page) return;
    await page.focus('#open-cave_surface');
    await page.keyboard.press('Enter');
    const {id, text, top, clear} = await page.evaluate(() => ({id: document.activeElement.id, text: document.activeElement.textContent, top: document.activeElement.getBoundingClientRect().top,
      clear: Math.max(...[...document.querySelectorAll('.site-header, .jump')].map(node => node.getBoundingClientRect()).filter(box => box.top <= 65).map(box => box.bottom))}));
    assert.deepEqual([id, text], ['headline-title', 'Cave to daylight']);
    assert.ok(top >= clear, `the heading starts at ${top}, under a bar that ends at ${clear}`);
    await page.done();
  }
});
