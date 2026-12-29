const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const {parseHTML} = require('linkedom');
const benchmarks = require('../benchmarks.js');
const {readSample, liveRun, withhold} = require('./benchmark-fixtures.cjs');

const output = process.env.CINNABAR_SITE_OUTPUT || path.resolve(__dirname, '../dist');
const built = fs.readFileSync(path.join(output, 'benchmarks/index.html'), 'utf8');
const source = fs.readFileSync(path.join(__dirname, '../benchmarks.js'), 'utf8');
const sample = () => benchmarks.readRun(readSample(), true);
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

/** Runs the built page against one API reply and returns its document and controls. */
async function open({reply, search = '', clipboard} = {}) {
  const {document, window} = parseHTML(built);
  const calls = [], page = {reply, address: '/benchmarks/' + search};
  window.Element.prototype.scrollIntoView = () => {};
  window.Element.prototype.focus = function () { page.focused = this.id; };
  const context = vm.createContext({document, URLSearchParams, AbortSignal, Intl, setTimeout, clearTimeout, console,
    window: {CINNABAR_DOWNLOADS: {benchmarks_url: 'https://api.invalid/v1/benchmarks'}},
    location: {search, pathname: '/benchmarks/', hash: ''}, history: {replaceState: (_, __, address) => { page.address = address; }},
    navigator: {clipboard: {writeText: clipboard || (async () => {})}}, getSelection: () => ({selectAllChildren: node => { page.selected = node.id; }}),
    fetch: async (url, options) => { calls.push([url, options]); return page.reply(); }});
  vm.runInContext(source, context);
  await settle();
  const text = id => document.getElementById(id).textContent.replace(/\s+/g, ' ').trim();
  const click = async selector => { document.querySelector(selector).dispatchEvent(new window.Event('click', {bubbles: true})); await settle(); };
  return Object.assign(page, {document, calls, text, click});
}
const json = body => async () => ({ok: true, status: 200, json: async () => body});
const status = code => async () => ({ok: false, status: code, json: async () => ({runs: []})});

test('reads the sample with the numbers its own report publishes', () => {
  const run = sample(), scene = id => run.scenes.find(entry => entry.id === id);
  assert.equal(run.sample, true);
  assert.deepEqual(run.clients, ['cinnabar', 'perlin']);
  assert.deepEqual(run.scenes.map(entry => [entry.id, entry.clients.cinnabar.fps.toFixed(1), entry.clients.perlin.fps.toFixed(1)]), [
    ['vista_12', '123.5', '123.5'], ['vista_96_lod', '48.5', '54.5'], ['armor_200', '55.0', '75.5'], ['cave_surface', '80.5', '72.5'], ['dense_base', '71.5', '87.0']]);
  assert.deepEqual([scene('cave_surface').clients.cinnabar.low, scene('cave_surface').clients.cinnabar.median, scene('cave_surface').clients.cinnabar.p99]
    .map(value => value.toFixed(1)), ['30.2', '12.2', '23.7']);
  assert.deepEqual(['vista_12', 'armor_200', 'cave_surface', 'dense_base'].map(id => scene(id).leads.perlin.verdict), ['tie', 'loss', 'win', 'loss']);
  assert.deepEqual(scene('vista_96_lod').leads, {});
  assert.deepEqual([run.flights[0].clients.cinnabar.top, run.flights[0].clients.perlin.top], [64, 128]);
  assert.deepEqual(run.flights[0].clients.cinnabar.steps.map(step => step.status), ['sustained', 'sustained', 'failed', 'withheld']);
});

test('names every scene in the suite once', () => {
  assert.deepEqual(Object.keys(benchmarks.SCENES), readSample().plan.suite.scenes);
  assert.equal(new Set(Object.values(benchmarks.SCENES).map(([name]) => name)).size, Object.keys(benchmarks.SCENES).length);
});

test('the page is complete before any script or request runs', () => {
  const {document} = parseHTML(built);
  assert.doesNotMatch(built, /@@/);
  assert.match(document.querySelector('#benchmark-badge').textContent, /^Sample data · awaiting first live rig upload$/);
  assert.match(document.querySelector('.notice').textContent, /made up.*No client was measured/s);
  assert.equal(document.querySelectorAll('.scores tbody tr').length, 3);
  assert.equal(document.querySelector('.scores [data-client="cinnabar"] .cell-fps b').textContent, '123.5');
  assert.equal(document.querySelectorAll('#benchmark-scenes .rows tbody tr').length, 5);
  assert.deepEqual([...document.querySelectorAll('#benchmark-filters [data-rig] span')].map(node => node.textContent), ['Radeon RX 570', 'Mac mini']);
  assert.equal(document.querySelectorAll('.cta').length, 1);
  assert.equal(document.querySelector('h1').textContent, 'Benchmarks');
  assert.ok(document.querySelector('a[href="https://github.com/cinnabar-mc/client-benchmarks"]'));
});

test('the sample never claims a check, a client or a fact it does not have', () => {
  const {document} = parseHTML(built);
  const row = document.querySelector('.scores [data-client="retail"]');
  assert.match(row.textContent, /Not run.*The sample has no Retail Bedrock numbers\./);
  assert.doesNotMatch(row.textContent, /\d/);
  const pills = [...document.querySelectorAll('.headline .pill, .rows:not(.ladder) .pill')].map(node => node.dataset.status);
  assert.deepEqual([...new Set(pills)].sort(), ['absent', 'sample']);
  const facts = Object.fromEntries([...document.querySelectorAll('.facts div')].map(node => [node.querySelector('dt').textContent, node.querySelector('dd').textContent]));
  for (const name of ['GPU driver', 'Cinnabar commit', 'Recorded']) assert.equal(facts[name], 'Not recorded');
  assert.deepEqual([facts.GPU, facts.Resolution, facts.MSAA, facts.VSync], ['Radeon RX 570', '1920 × 1080', 'Off', 'Off']);
});

test('live runs replace the sample and say when they were updated', async () => {
  const page = await open({reply: json({runs: [liveRun()]})});
  assert.deepEqual(page.calls.map(([url]) => url), ['https://api.invalid/v1/benchmarks']);
  assert.equal(page.calls[0][1].credentials, 'omit');
  assert.equal(page.document.getElementById('benchmark-source').hidden, true);
  assert.match(page.text('benchmark-freshness'), /^Updated .+\. ?1 live run\.$/);
  assert.match(page.document.querySelector('#benchmark-freshness time').getAttribute('datetime'), /^\d{4}-\d\d-\d\dT/);
  assert.equal(page.document.querySelector('.headline .pill').dataset.status, 'reported');
  assert.match(page.text('benchmark-headline'), /Cinnabar is 2\.00× as fast as Retail Bedrock\. Cinnabar and Perlin tie\./);
  assert.match(page.text('benchmark-setup'), /Adrenalin 26\.10\.1.*0123456789.*20 Dec 2026, 14:05 UTC/);
  const verified = await open({reply: json({runs: [liveRun({provenance: 'verified_lab'})]})});
  assert.equal(verified.document.querySelector('.headline .pill').dataset.status, 'verified');
});

test('withheld and failed scenes keep their speeds, say why and name no winner', () => {
  const run = benchmarks.readRun(withhold(withhold(liveRun(), 'armor_200', 'retail', 'unmatched', ['nametags', 'new_check']), 'dense_base', 'perlin', 'invalid', ['generated_frames']));
  const {document} = parseHTML(`<main>${benchmarks.render([run], {scene: 'armor_200'}).scenes}${benchmarks.render([run], {scene: 'armor_200'}).headline}</main>`);
  const rows = Object.fromEntries([...document.querySelectorAll('.rows tbody tr')].map(row => [row.querySelector('button').dataset.scene, row]));
  assert.equal(rows.armor_200.querySelector('.pill').dataset.status, 'withheld');
  assert.match(rows.armor_200.textContent, /55\.0.*27\.5.*75\.5.*Not compared.*Retail Bedrock: too few name tags drawn, a check did not pass\./);
  assert.equal(rows.dense_base.querySelector('.pill').dataset.status, 'failed');
  assert.match(rows.dense_base.textContent, /71\.5.*35\.8.*87\.0.*Not compared.*Perlin: generated frames found\./);
  assert.match(document.querySelector('.verdict').textContent, /^Not compared\. Retail Bedrock: too few name tags drawn/);
  assert.doesNotMatch(document.querySelector('.scores').textContent, /×/);
});

test('an empty list or a missing address keeps the sample without an error', async () => {
  for (const reply of [json({runs: []}), status(404)]) {
    const page = await open({reply});
    assert.match(page.text('benchmark-freshness'), /^No live runs yet\. Updated/);
    assert.equal(page.text('benchmark-badge'), 'Sample data · awaiting first live rig upload');
    assert.equal(page.document.getElementById('benchmark-source').hidden, false);
    assert.match(page.text('benchmark-headline'), /123\.5/);
  }
});

test('a failed or unreadable reply says so in place, keeps the sample and can be retried', async () => {
  for (const reply of [async () => { throw new TypeError('offline'); }, status(500), json({}), json(null), json({runs: [{}]}), json({runs: [readSample()]})]) {
    const page = await open({reply});
    assert.match(page.text('benchmark-freshness'), /^Live results did not load\. ?Last tried/);
    assert.equal(page.text('benchmark-badge'), 'Sample data');
    assert.match(page.text('benchmark-headline'), /123\.5/);
    assert.equal(page.text('benchmark-refresh'), 'Try again');
    page.reply = json({runs: [liveRun()]});
    await page.click('#benchmark-refresh');
    assert.match(page.text('benchmark-freshness'), /^Updated/);
    assert.equal(page.text('benchmark-refresh'), 'Refresh');
  }
});

test('a failed refresh keeps the last live results and their time', async () => {
  const page = await open({reply: json({runs: [liveRun()]})});
  page.reply = status(503);
  await page.click('#benchmark-refresh');
  assert.match(page.text('benchmark-freshness'), /^Refresh failed at .+\. ?Still showing results updated .+\.$/);
  assert.equal(page.document.getElementById('benchmark-source').hidden, true);
  assert.equal(page.document.querySelector('.headline .pill').dataset.status, 'reported');
});

test('unreadable runs are counted beside the readable ones', async () => {
  const page = await open({reply: json({runs: [liveRun(), {synthetic: false}]})});
  assert.match(page.text('benchmark-freshness'), /1 live run\. ?1 run could not be read\.$/);
  assert.equal(benchmarks.readRuns({runs: [liveRun(), null, 7]}).skipped, 2);
});

test('rejects runs with made-up, missing or impossible values', () => {
  const broken = change => { const run = liveRun(); change(run); return run; };
  for (const run of [readSample(), broken(run => { run.hardware.gpu = 'constructor'; }), broken(run => { run.plan.clients = ['java']; }),
    broken(run => { run.plan.scenes = ['toString']; }), broken(run => { run.provenance = 'trusted'; }), broken(run => { run.plan.profile = '--out'; }),
    broken(run => { run.results.pooled[0].metrics.avg_fps = '99'; }), broken(run => { run.results.pooled[0].metrics.p99_ms = -1; }),
    broken(run => { run.results.visits = []; }), broken(run => { run.results.pooled = []; }), broken(run => { run.results.pairs[0].result.right_median_fps = 0; }),
    broken(run => { run.results.flights = []; })]) assert.throws(() => benchmarks.readRun(run), TypeError);
});

test('text from an uploaded run cannot add markup, links or commands', () => {
  const run = benchmarks.readRun(liveRun({gpu_driver: '<img src=x onerror=alert(1)>', os_version: '"><script>', recorded_at: 'soon',
    builds: {cinnabar: 'javascript:alert(1)', retail: '<b>', perlin: 'x'.repeat(41)}}));
  assert.deepEqual([run.driver, run.systemVersion, run.recorded, run.commit, run.builds.retail, run.builds.perlin], [null, null, null, null, null, null]);
  assert.doesNotMatch(Object.values(benchmarks.render([run], {rig: '<img>', distance: '"', scene: '<script>'})).join(''), /<img|<script|javascript:/);
});

test('groups runs by PC, shows the newest and keeps unmeasured PCs listed', () => {
  const [older, newer] = ['2026-12-01T00:00:00Z', '2026-12-20T00:00:00Z'].map(recorded_at => benchmarks.readRun(liveRun({recorded_at})));
  const mac = liveRun(); mac.hardware = {os: 'macos', gpu: 'apple_m4', cpu: 'apple_m4', ram_gib: 16, refresh_hz: 60}; mac.plan.collector = 'metal_hud';
  const larger = liveRun(); larger.hardware.ram_gib = 64;
  assert.deepEqual(benchmarks.rigs([older, newer]).map(rig => [rig.name, rig.count, rig.run && rig.run.recorded]),
    [['Radeon RX 570', 2, newer.recorded], ['Mac mini', 0, null]]);
  assert.deepEqual(benchmarks.rigs([benchmarks.readRun(mac)]).map(rig => [rig.name, rig.count]), [['Apple M4', 1], ['Radeon RX 570', 0]]);
  const twins = benchmarks.rigs([newer, benchmarks.readRun(larger)]).filter(rig => rig.run).map(rig => rig.detail);
  assert.equal(new Set(twins).size, 2);
});

test('choices update the comparison, the command and a shareable address', async () => {
  const page = await open({reply: json({runs: []})});
  await page.click('[data-scene="cave_surface"]');
  assert.match(page.text('benchmark-headline'), /Cinnabar is 1\.11× as fast as Perlin/);
  assert.match(page.text('benchmark-command'), /plan --scenes cave_surface --out input$/);
  assert.match(page.address, /scene=cave_surface/);
  assert.equal(page.text('benchmark-announcement'), 'Cave to daylight. Cinnabar 80.5 FPS, Perlin 72.5 FPS');
  await page.click('[data-distance="96"]');
  assert.match(page.text('benchmark-headline'), /Not ranked.*Cinnabar 4\.20%, Perlin 3\.65%/);
  assert.deepEqual([...page.document.querySelectorAll('.rows:not(.ladder) tbody button')].map(node => node.dataset.scene), ['vista_96_lod']);
  await page.click('[data-rig="macos"]');
  assert.match(page.text('benchmark-headline'), /No Mac mini runs yet/);
  assert.equal(page.document.getElementById('benchmark-scenes').hidden, true);
  const shared = await open({reply: json({runs: []}), search: '?scene=armor_200&distance=12'});
  assert.match(shared.text('benchmark-headline'), /Perlin is 1\.37× as fast as Cinnabar/);
});

test('copies the commands shown, or selects them when copying is blocked', async () => {
  let copied;
  const page = await open({reply: json({runs: []}), clipboard: async text => { copied = text; }});
  await page.click('#copy-command');
  assert.equal(copied, 'cargo install --locked --git https://github.com/cinnabar-mc/client-benchmarks bench-cli\nclient-benchmarks plan --scenes vista_12 --out input');
  assert.equal(page.text('copy-status'), 'Copied.');
  const blocked = await open({reply: json({runs: []}), clipboard: async () => { throw new Error('denied'); }});
  await blocked.click('#copy-command');
  assert.equal(blocked.selected, 'benchmark-command');
  assert.match(blocked.text('copy-status'), /Copying is blocked here/);
});

test('every status has a word and its own mark', () => {
  const {document} = parseHTML(built);
  const legend = [...document.querySelectorAll('.legend .pill')];
  assert.deepEqual(legend.map(node => node.textContent), ['Verified', 'Self-reported', 'Sample', 'Withheld', 'Failed', 'Not run']);
  assert.equal(new Set(legend.map(node => node.querySelector('path').getAttribute('d'))).size, legend.length);
});

test('colours and spacing come only from tokens, and every number uses tabular figures', () => {
  const css = fs.readFileSync(path.join(__dirname, '../benchmarks.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklch|oklab)a?\(/i);
  for (const [, property, value] of css.matchAll(/(?:^|[;{\s])((?:margin|padding|gap)(?:-[a-z]+)*)\s*:\s*([^;}]+)/g)) {
    const loose = value.replace(/!important/, '').match(/-?\d*\.?\d+(?:px|em|rem)\b/g) || [];
    // Icons hang from their centre line by half their own height.
    assert.ok(property === 'margin-top' && /^-(5|3)px$/.test(loose.join()) || !loose.length, `${property}: ${value}`);
  }
  assert.match(css, /\.benchmarks \* \{ font-variant-numeric: tabular-nums !important; \}/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '../benchmarks.html.in'), 'utf8').replace(/<meta name="theme-color"[^>]*>/, ''), /style="|#[0-9a-f]{6}\b/i);
});

test('the page has no internal names or planning language', () => {
  const published = ['benchmarks/index.html', 'benchmarks.js', 'benchmarks.css'].map(name => fs.readFileSync(path.join(output, name), 'utf8')).join('\n');
  assert.doesNotMatch(published, /\bphase \d|\bin v\d|\bday-\d+ gate|pending clearance|worked example|\bTODO\b|lorem ipsum|\/home\/|localhost|127\.0\.0\.1|\.(?:local|internal|lan)\b/i);
  assert.doesNotMatch(published, /\p{Extended_Pictographic}/u);
});
