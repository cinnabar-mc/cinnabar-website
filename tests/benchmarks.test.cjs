const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const {parseHTML} = require('linkedom');
const benchmarks = require('../benchmarks.js');

const output = process.env.CINNABAR_SITE_OUTPUT || path.resolve(__dirname, '../dist');
const built = fs.readFileSync(path.join(output, 'benchmarks/index.html'), 'utf8');
const source = fs.readFileSync(path.join(__dirname, '../benchmarks.js'), 'utf8');
const published = JSON.parse(fs.readFileSync(path.join(__dirname, '../assets/benchmarks/windows-rx570.synthetic.json'), 'utf8'));
// The index the API's own validator and store (cinnabar-api e13f6b2) produced from ten fictional runs. Only tests use its numbers.
const recorded = fs.readFileSync(path.join(__dirname, 'fixtures/benchmarks-index.synthetic.json'), 'utf8');
const EMPTY = {updatedAt: null, runs: [], rigs: []};
/** Returns a fresh copy of the recorded index, optionally changed. */
function index(change = () => {}) {
  const value = JSON.parse(recorded);
  change(value);
  return value;
}
const sample = () => JSON.parse(parseHTML(built).document.getElementById('benchmark-sample').textContent);
const show = (value, wanted, options) => benchmarks.render(benchmarks.readIndex(value), wanted, {files: 'https://api.invalid/v1/benchmarks/runs', answer: 'ready', ...options});
const parse = html => parseHTML(`<main>${html}</main>`).document;
const words = node => (node.documentElement || node).textContent.replace(/\s+/g, ' ').trim();
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

/** Runs the built page against one API reply and returns its document and controls. */
async function open({reply, search = '', clipboard, choosing} = {}) {
  const {document, window} = parseHTML(built);
  if (choosing) document.documentElement.dataset.choosing = '';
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
  const text = id => words(document.getElementById(id));
  const click = async selector => { document.querySelector(selector).dispatchEvent(new window.Event('click', {bubbles: true})); await settle(); };
  return Object.assign(page, {document, calls, text, click});
}
const json = body => async () => ({ok: true, status: 200, json: async () => body});
const status = code => async () => ({ok: false, status: code, json: async () => EMPTY});

test('the sample keeps the numbers its own report publishes', () => {
  const [rig] = sample().rigs, series = id => rig.series.find(entry => entry.id === id);
  assert.deepEqual(rig.series.filter(entry => !entry.id.startsWith('fly_')).map(entry => [entry.id, entry.results.cinnabar.fps.toFixed(1), entry.results.perlin.fps.toFixed(1)]).sort(), [
    ['armor_200', '55.0', '75.5'], ['cave_surface', '80.5', '72.5'], ['dense_base', '71.5', '87.0'], ['vista_12', '123.5', '123.5'], ['vista_96_lod', '48.5', '54.5']]);
  assert.deepEqual(['low', 'median', 'p99'].map(key => series('cave_surface').results.cinnabar[key].toFixed(1)), ['30.2', '12.2', '23.7']);
  assert.deepEqual(['vista_12', 'armor_200', 'cave_surface', 'dense_base'].map(id => series(id).leads.perlin.verdict), ['tie', 'loss', 'win', 'loss']);
  assert.deepEqual(series('vista_96_lod').leads, {});
  assert.deepEqual([series('fly_96').results.cinnabar.top, series('fly_96').results.perlin.top], [64, 128]);
  assert.deepEqual(series('fly_96').results.cinnabar.steps.map(step => step.status), ['sustained', 'sustained', 'failed', 'inconclusive']);
});

test('the fixed settings match the suite the runs are made with', () => {
  assert.deepEqual(Object.keys(benchmarks.SCENES), published.plan.suite.scenes);
  assert.equal(new Set(Object.values(benchmarks.SCENES).map(([name]) => name)).size, published.plan.suite.scenes.length);
  assert.deepEqual(benchmarks.SUITE, {version: published.plan.suite.bedrock_version, server: published.plan.suite.server_revision});
  const settings = published.results.visits[0].observation.settings;
  assert.equal(benchmarks.PROFILES[published.plan.profile][1], `${settings.width} × ${settings.height}`);
  assert.deepEqual([settings.vertical_fov, settings.msaa_samples, settings.vsync, settings.fps_cap], [70, 1, false, 0]);
});

test('the page is complete before any script or request runs', () => {
  const {document} = parseHTML(built);
  assert.doesNotMatch(built, /@@/);
  assert.equal(document.querySelector('#benchmark-badge').textContent, 'Sample data');
  assert.equal(words(document.querySelector('#benchmark-freshness .known')), 'Showing made-up sample data.');
  assert.equal(document.querySelectorAll('.scores tbody tr').length, 3);
  assert.equal(document.querySelector('.scores [data-client="cinnabar"] .cell-fps b').textContent, '123.5');
  assert.deepEqual([...document.querySelectorAll('.scores .cell-fps[data-best]')].map(node => node.closest('tr').dataset.client), ['cinnabar', 'perlin']);
  assert.equal(document.querySelectorAll('#benchmark-scenes .rows tbody tr').length, 5);
  assert.deepEqual([...document.querySelectorAll('#benchmark-filters [data-rig] > span')].map(node => node.textContent), ['Radeon RX 570', 'Mac mini']);
  assert.equal(words(document.querySelector('.start')), 'Run it on your PC');
  assert.equal(document.querySelectorAll('.cta, .download').length, 0);
  assert.equal(document.querySelector('h1').textContent, 'Benchmarks');
  assert.ok(document.querySelector('a[href="https://github.com/cinnabar-mc/client-benchmarks"]'));
});

test('the sample never claims a check, a client, a history or a fact it does not have', () => {
  const {document} = parseHTML(built);
  const row = document.querySelector('.scores [data-client="retail"]');
  assert.match(row.textContent, /Not run.*The sample has no Retail Bedrock numbers\./);
  assert.doesNotMatch(row.textContent, /\d/);
  const pills = [...document.querySelectorAll('.headline .pill, .rows:not(.ladder) .pill')].map(node => node.dataset.status);
  assert.deepEqual([...new Set(pills)].sort(), ['absent', 'sample']);
  for (const id of ['benchmark-trend', 'benchmark-runs']) assert.equal(document.getElementById(id).textContent, '');
  const facts = Object.fromEntries([...document.querySelectorAll('.facts div')].map(node => [node.querySelector('dt').textContent, node.querySelector('dd').textContent]));
  for (const name of ['GPU driver', 'Cinnabar commit', 'Recorded']) assert.equal(facts[name], 'Not recorded');
  assert.deepEqual([facts.GPU, facts.Resolution, facts.MSAA, facts.VSync], ['Radeon RX 570', '1920 × 1080', 'Off', 'Off']);
});

test('live results replace the sample and show when the API last published', async () => {
  const page = await open({reply: json(index())});
  assert.deepEqual(page.calls.map(([url]) => url), ['https://api.invalid/v1/benchmarks']);
  assert.deepEqual([page.calls[0][1].credentials, page.calls[0][1].cache], ['omit', 'no-cache']);
  assert.equal(page.document.getElementById('benchmark-badge').hidden, true);
  assert.equal(page.text('benchmark-freshness'), 'Updated 20 Dec 2026, 15:00 UTC. 10 recent runs across 2 PCs, 6 verified.');
  assert.equal(page.document.querySelector('#benchmark-freshness time').getAttribute('datetime'), '2026-12-20T15:00:00.000Z');
  assert.equal(page.document.querySelector('.headline .pill').dataset.status, 'verified');
  assert.match(page.text('benchmark-headline'), /Cinnabar is 1\.50× as fast as Retail Bedrock\. Cinnabar and Perlin tie\..*107\.8.*71\.9.*106\.7/);
  assert.match(page.text('benchmark-setup'), /GPU driver ?24\.1\.1.*Cinnabar commit ?6666666666.*20 Dec 2026, 14:05 UTC/);
  assert.ok(page.document.querySelector(`.facts a[href="https://github.com/cinnabar-mc/cinnabar/commit/${'6'.repeat(40)}"]`));
});

test('each scene uses its own newest run, and resolutions never mix', () => {
  const page = show(index(), {resolution: '1440p'});
  assert.match(page.headline, /Valley view/);
  assert.match(words(parse(page.headline)), /This run did not include Retail Bedrock/);
  assert.match(words(parse(page.setup)), /2560 × 1440.*4444444444.*13 Dec 2026/);
  assert.match(page.command, /plan --scenes vista_12 --clients cinnabar,perlin --profile competitive-1440p-v1 --out input$/);
  assert.match(words(parse(page.trend)), /1 verified run so far\. Charts appear after the second\.$/);
  const twin = index(value => { const [first] = value.rigs[0].series, copy = structuredClone(first);
    copy.clients = ['cinnabar', 'perlin']; copy.latest.pooled = copy.latest.pooled.filter(entry => entry.client !== 'retail'); value.rigs[0].series.push(copy); });
  assert.deepEqual([...parse(show(twin).filters).querySelectorAll('option')].slice(0, 2).map(node => [node.getAttribute('value'), node.textContent]),
    [['vista_12', 'Valley view'], ['vista_12.cinnabar-perlin', 'Valley view (Cinnabar, Perlin)']]);
});

test('scenes that were only withheld or failed keep a row, a status and their file', () => {
  const rows = [...parse(show(index()).scenes).querySelectorAll('.rows tbody tr')].slice(-2);
  assert.deepEqual(rows.map(row => [words(row.querySelector('th')), row.querySelector('.pill').dataset.status, row.querySelector('.status a').getAttribute('href')]), [
    ['200 armored players', 'withheld', 'https://api.invalid/v1/benchmarks/runs/fixture-06'], ['Storage base', 'failed', 'https://api.invalid/v1/benchmarks/runs/fixture-07']]);
  for (const row of rows) assert.match(words(row), /Not compared.*Speeds are in the run file\./);
  const page = show(index(), {rig: 'rig-b'});
  assert.match(words(parse(page.headline)), /No verified result yet.*2 published runs, but none was verified/);
  assert.deepEqual([page.trend, page.flights, page.setup], ['', '', '']);
  assert.deepEqual([...parse(page.runs).querySelectorAll('.pill')].map(node => node.dataset.status), ['failed', 'withheld']);
});

test('charts plot every verified run from zero, with the same numbers in a table', () => {
  const document = parse(show(index()).trend), charts = [...document.querySelectorAll('.chart')];
  assert.deepEqual(charts.map(node => node.querySelector('figcaption').firstChild.textContent), ['Average FPS', '1% low FPS', 'p99 frame']);
  const marks = [...charts[0].querySelectorAll('.area i[data-client="cinnabar"]')], history = index().rigs[0].series[0].history.toReversed();
  assert.equal(marks.length, 5);
  assert.deepEqual([...charts[0].querySelectorAll('.scale')].map(node => node.textContent), ['120', '60', '0']);
  marks.forEach((mark, at) => {
    const {avg_fps: fps} = history[at].samples.find(entry => entry.client === 'cinnabar');
    assert.ok(Math.abs(Number(/--y:([\d.]+)%/.exec(mark.getAttribute('style'))[1]) - (100 - fps / 120 * 100)) < .01);
  });
  assert.deepEqual([...charts[0].querySelectorAll('.date')].map(node => node.textContent), ['22 Nov 202610:00 UTC', '20 Dec 202614:05 UTC']);
  // The smallest mark is drawn last, so equal values still show every client.
  assert.deepEqual([...charts[0].querySelectorAll('path')].map(node => node.dataset.client), ['retail', 'perlin', 'cinnabar']);
  assert.equal(document.querySelectorAll('.history tbody tr').length, 15);
  assert.match(words(document.querySelector('.history tbody tr')), /^20 Dec 2026 ?14:05 UTC ?Cinnabar ?107\.8 FPS/);
});

/** The recorded index with the newest Valley view numbers replaced, each as [cinnabar, retail, perlin], and the given verdicts. */
const CLIENTS = ['cinnabar', 'retail', 'perlin'];
const measured = (metrics, pairs = []) => index(value => {
  const [{latest, history}] = value.rigs[0].series;
  latest.pairs = pairs.map(([left, right, verdict]) => ({left, right, result: {verdict, left_median_fps: 100, right_median_fps: 100}}));
  for (const [key, values] of Object.entries(metrics)) CLIENTS.forEach((client, at) => {
    latest.pooled.find(entry => entry.client === client).metrics[key] = values[at];
    const sample = history[0].samples.find(entry => entry.client === client);
    if (key in sample) sample[key] = values[at];
  });
});
/** The clients highlighted in one column of the headline. */
const leaders = (page, column) => CLIENTS.filter(client => parse(page.headline).querySelector(`.scores [data-client="${client}"] .cell-${column}[data-best]`));

test('each column highlights its best value, whichever client it belongs to', () => {
  for (const [at, winner] of CLIENTS.entries()) {
    const only = (best, rest) => CLIENTS.map((_, client) => client === at ? best : rest);
    const higher = show(measured({avg_fps: only(200, 100), low_1_fps: only(90, 40), median_ms: only(9, 5), p99_ms: only(20, 10)}));
    for (const column of ['fps', 'low']) assert.deepEqual(leaders(higher, column), [winner], column);
    for (const column of ['median', 'p99']) assert.deepEqual(leaders(higher, column), CLIENTS.filter(client => client !== winner), column);
    const lower = show(measured({median_ms: only(5, 9), p99_ms: only(10, 20)}));
    for (const column of ['median', 'p99']) assert.deepEqual(leaders(lower, column), [winner], column);
  }
});

test('a client can win one column while it ties or loses the others', () => {
  // The first published run: Cinnabar and Retail Bedrock tie on FPS, and Retail Bedrock has the lowest median frame.
  const page = show(measured({avg_fps: [922.509, 922.148, 798.932], low_1_fps: [525.359, 468.738, 487.074], median_ms: [1.0426, 1.0284, 1.1992], p99_ms: [1.5977, 1.9525, 1.8097]},
    [['cinnabar', 'perlin', 'win'], ['cinnabar', 'retail', 'tie'], ['perlin', 'retail', 'loss']]));
  assert.deepEqual(['fps', 'low', 'median', 'p99'].map(column => leaders(page, column)), [['cinnabar', 'retail'], ['cinnabar'], ['retail'], ['cinnabar']]);
  const cell = (client, column) => words(parse(page.headline).querySelector(`[data-client="${client}"] .cell-${column}`));
  assert.deepEqual([cell('retail', 'fps'), cell('retail', 'median'), cell('cinnabar', 'median')], ['922.1FPS, tied for best', '1.03ms, best', '1.04ms']);
  assert.equal(words(parse(page.headline).querySelector('.best-key')), 'Best value. Clients that tie share it.');
  // The scene table and the newest value of each chart agree with the headline.
  assert.deepEqual([...parse(page.scenes).querySelectorAll('.compared tbody tr:first-child [data-best]')].map(node => node.dataset.label), ['Cinnabar', 'Retail Bedrock']);
  assert.deepEqual([...parse(page.trend).querySelectorAll('.chart')].map(node => [...node.querySelectorAll('li[data-best] i')].map(mark => mark.dataset.client).sort()), [['cinnabar', 'retail'], ['cinnabar'], ['cinnabar']]);
});

test('values that read the same tie, and a published verdict settles average FPS', () => {
  const close = {avg_fps: [100.04, 99.96, 100.01], low_1_fps: [40.01, 39.99, 30], median_ms: [9.001, 8.999, 9.02], p99_ms: [18, 18, 18]};
  const page = show(measured(close));
  assert.deepEqual(['fps', 'low', 'median', 'p99'].map(column => leaders(page, column)), [CLIENTS, ['cinnabar', 'retail'], ['cinnabar', 'retail'], CLIENTS]);
  // Two other clients can tie ahead of Cinnabar, in whichever order their pair was published.
  const ahead = {avg_fps: [90, 101, 100]}, lost = [['cinnabar', 'retail', 'loss'], ['perlin', 'cinnabar', 'win']];
  for (const pair of [['retail', 'perlin', 'tie'], ['perlin', 'retail', 'tie']]) assert.deepEqual(leaders(show(measured(ahead, [...lost, pair])), 'fps'), ['retail', 'perlin']);
  // Without a verdict on them, their numbers decide.
  assert.deepEqual(leaders(show(measured(ahead, lost)), 'fps'), ['retail']);
});

test('a value halfway between two figures ranks as the one on screen', () => {
  const shown = (page, column) => CLIENTS.map(client => parse(page.headline).querySelector(`[data-client="${client}"] .cell-${column} b`).textContent);
  for (const [keys, values, figures, winners] of [
    [{median_ms: 'median', p99_ms: 'p99'}, [1.035, 1.03, 1.04], ['1.04', '1.03', '1.04'], ['retail']],
    [{median_ms: 'median', p99_ms: 'p99'}, [1.035, 1.04, 1.05], ['1.04', '1.04', '1.05'], ['cinnabar', 'retail']],
    [{avg_fps: 'fps', low_1_fps: 'low'}, [100, 100.05, 100.1], ['100.0', '100.1', '100.1'], ['retail', 'perlin']],
    [{avg_fps: 'fps', low_1_fps: 'low'}, [100, 100.05, 100], ['100.0', '100.1', '100.0'], ['retail']],
    [{avg_fps: 'fps', low_1_fps: 'low'}, [1234.55, 1234.5, 999.9], ['1,234.6', '1,234.5', '999.9'], ['cinnabar']],
  ]) for (const [key, column] of Object.entries(keys)) {
    const page = show(measured({[key]: values}));
    assert.deepEqual([shown(page, column), leaders(page, column)], [figures, winners], `${key} ${values}`);
  }
});

test('a client is never compared with itself, and a missing value never wins', () => {
  const [series] = benchmarks.readIndex(index()).rigs[0].series, values = {cinnabar: undefined, retail: 5, perlin: null};
  assert.deepEqual(benchmarks.best(series, 'low', CLIENTS, client => values[client]), ['retail']);
  assert.deepEqual(benchmarks.best(series, 'median', CLIENTS, () => null), []);
  const own = benchmarks.readIndex(measured({}, [['retail', 'retail', 'win']]));
  assert.deepEqual([own.skipped, own.rigs[0].series.some(entry => entry.id === 'vista_12' && entry.profile === 'competitive-1080p-v1')], [1, false]);
});

test('nothing is highlighted where there is no winner to name', () => {
  const highlighted = page => [...parse(page.headline).querySelectorAll('[data-best], [data-beaten]')].map(node => node.className);
  for (const scene of ['cold_join', 'vista_96_lod']) {
    const page = show(index(value => { value.rigs[0].series = value.rigs[0].series.filter(entry => entry.scene === scene); }));
    assert.deepEqual([highlighted(page), parse(page.scenes).querySelectorAll('[data-best]').length, parse(page.headline).querySelector('.best-key')], [[], 0, null], scene);
  }
  // A flight on the same PC does not give an unranked scene a winner, but keeps its own.
  for (const scene of ['cold_join', 'vista_96_lod']) {
    const page = show(index(), {scene});
    assert.deepEqual([page.view.scene.id, page.view.flight.id], [scene, 'fly_96']);
    assert.match(words(parse(page.headline).querySelector('[data-client="perlin"] .cell-flight')), /^128blocks\/s$/);
    assert.deepEqual([highlighted(page), parse(page.headline).querySelector('.best-key'), parse(page.flights).querySelectorAll('.ladder thead [data-best]').length], [[], null, 1], scene);
  }
  const alone = show(index(value => { const [series] = value.rigs[0].series; series.clients = ['cinnabar']; series.latest.pairs = []; value.rigs[0].series = [series]; }));
  assert.deepEqual(highlighted(alone), []);
  // Two other clients still have a winner between them.
  const others = show(index(value => { const [series] = value.rigs[0].series; series.clients = ['retail', 'perlin']; series.latest.pairs = series.latest.pairs.filter(pair => ![pair.left, pair.right].includes('cinnabar')); value.rigs[0].series = [series]; }));
  assert.deepEqual(leaders(others, 'fps'), ['perlin']);
  assert.equal(words(parse(others.headline).querySelector('.verdict')), 'No speedup, because Cinnabar did not run.');
  assert.equal(words(parse(others.scenes).querySelector('.compared tbody .compare')), 'Not compared');
});

test('chunk flight highlights the fastest speed that passed', () => {
  const tops = (cinnabar, retail, perlin) => show(index(value => flight(value, (flights, series) => {
    for (const [client, top] of Object.entries({cinnabar, retail, perlin})) {
      flights.find(entry => entry.client === client).max_sustainable_bps = top;
      series.history[0].samples.find(entry => entry.client === client).max_sustainable_bps = top;
    }
  })));
  const ladder = page => [...parse(page.flights).querySelectorAll('.ladder thead [data-best]')].map(node => node.firstChild.textContent);
  for (const [speeds, clients, names] of [[[64, 32, 128], ['perlin'], ['Perlin']], [[32, 128, 64], ['retail'], ['Retail Bedrock']], [[64, 64, null], ['cinnabar', 'retail'], ['Cinnabar', 'Retail Bedrock']], [[null, null, null], [], []]]) {
    const page = tops(...speeds);
    assert.deepEqual([leaders(page, 'flight'), ladder(page)], [clients, names]);
    assert.deepEqual([...parse(page.flights).querySelectorAll('.chart')[0].querySelectorAll('li[data-best] i')].map(node => node.dataset.client).sort(), [...clients].sort());
  }
});

test('a flight client that the headline does not show neither wins nor sets the scale', () => {
  const page = show(index(value => flight(value, (flights, series) => {
    series.profile = 'competitive-1440p-v1';
    for (const [client, top] of Object.entries({cinnabar: 64, retail: 256, perlin: 32})) flights.find(entry => entry.client === client).max_sustainable_bps = top;
  })), {resolution: '1440p'});
  const share = client => /--share:([\d.]+)%/.exec(parse(page.headline).querySelector(`[data-client="${client}"] .cell-flight .bar span`).getAttribute('style'))[1];
  assert.deepEqual([leaders(page, 'flight'), share('cinnabar'), share('perlin')], [['cinnabar'], '100.00', '50.00']);
});

test('a flight where no speed passed breaks the line instead of drawing a zero', () => {
  const page = show(index(value => { const flight = value.rigs[0].series.find(entry => entry.scene === 'fly_96');
    Object.assign(flight.history[1].samples[0], {max_sustainable_bps: null, visible_columns_per_sec: null}); }));
  const [chart] = parse(page.flights).querySelectorAll('.chart');
  assert.equal(chart.querySelectorAll('.area i[data-client="cinnabar"]').length, 2);
  assert.match(chart.querySelector('path[data-client="cinnabar"]').getAttribute('d'), /^M[\d. ]+M[\d. ]+$/);
  assert.match(words(parse(page.flights).querySelector('.history')), /None passed/);
});

/** Changes the flight result the API recorded for the newest run. */
const flight = (value, change) => { const series = value.rigs[0].series.find(entry => entry.scene === 'fly_96'); change(series.latest.flights, series); return value; };

test('the headline flight fits the chosen distance and covers the clients beside it', () => {
  const note = page => parse(page.headline).querySelector('[data-client="cinnabar"] .cell-flight').dataset.note;
  assert.equal(note(show(index())), 'At 96 chunks');
  const near = show(index(), {distance: '12'});
  assert.equal(note(near), 'Not measured at 12 chunks');
  assert.match(words(parse(near.headline).querySelector('[data-client="cinnabar"] .cell-flight')), /No result/);
  assert.equal(near.flights, '');
  // A longer flight without Retail Bedrock comes after one that has all three clients.
  const mixed = index(value => flight(value, (_, series) => {
    const pair = structuredClone(series); pair.clients = ['cinnabar', 'perlin']; pair.latest.flights = pair.latest.flights.filter(entry => entry.client !== 'retail'); pair.latest.flights[0].max_sustainable_bps = 256;
    series.scene = 'fly_64';
    value.rigs[0].series.push(pair);
  }));
  assert.equal(note(show(mixed)), 'At 64 chunks');
  assert.match(words(parse(show(mixed).headline).querySelector('[data-client="retail"] .cell-flight')), /32 ?blocks/);
  // The two-client scene at 1440p takes the flight of just those two, even though the three-client one covers it.
  const exact = index(value => flight(value, (_, series) => {
    const pair = structuredClone(series); pair.clients = ['cinnabar', 'perlin']; pair.latest.flights = pair.latest.flights.filter(entry => entry.client !== 'retail'); pair.scene = 'fly_64';
    for (const entry of [series, pair]) entry.profile = 'competitive-1440p-v1';
    value.rigs[0].series.push(pair);
  }));
  assert.equal(note(show(exact, {resolution: '1440p'})), 'At 64 chunks');
  // A flight of other clients still counts when it is all there is, and says so.
  const only = clients => index(value => flight(value, (flights, series) => { series.clients = clients; series.latest.flights = flights.filter(entry => clients.includes(entry.client)); }));
  assert.equal(note(show(only(['cinnabar', 'perlin']))), 'At 96 chunks, from a run without Retail Bedrock');
  assert.equal(note(show(index(value => flight(value, (_, series) => { series.profile = 'competitive-1440p-v1'; })), {resolution: '1440p'})), 'At 96 chunks, from a run that also had Retail Bedrock');
});

test('each flight speed says everything that failed, and a slow server proves nothing', () => {
  const step = change => { const page = show(index(value => flight(value, flights => Object.assign(flights[0].steps[1], {sustainable: false, server_limited: false}, change))));
    const cell = parse(page.flights).querySelector('.ladder tbody tr:nth-child(2) td'); return [cell.querySelector('.pill').dataset.status, words(cell.querySelector('small'))]; };
  assert.deepEqual(step({min_complete_bp: 9200, p99_visible_ms: 1300}), ['failed', 'Needs 99% loaded and ≤1,000 ms.']);
  assert.deepEqual(step({min_complete_bp: 9200, p99_visible_ms: 600}), ['failed', 'Needs 99% loaded.']);
  assert.deepEqual(step({min_complete_bp: 9960, p99_visible_ms: 1300}), ['failed', 'Needs ≤1,000 ms.']);
  assert.deepEqual(step({min_complete_bp: 9960, p99_visible_ms: 600}), ['inconclusive', 'A slower speed did not pass.']);
  assert.deepEqual(step({min_complete_bp: 9200, p99_visible_ms: 1300, server_limited: true}), ['inconclusive', 'The server was too slow to tell.']);
  // A share that just misses never reads as one that passes.
  const loaded = bp => words(parse(show(index(value => flight(value, flights => Object.assign(flights[0].steps[1], {sustainable: false, min_complete_bp: bp})))).flights).querySelector('.ladder tbody tr:nth-child(2) .evidence b'));
  assert.deepEqual([9899, 9896, 9900, 9890, 9240, 9996, 10000].map(loaded), ['98.99%', '98.96%', '99.00%', '98.9%', '92.4%', '99.96%', '100.0%']);
  const none = show(index(value => flight(value, flights => { flights[0].max_sustainable_bps = null; })));
  assert.match(words(parse(none.headline).querySelector('[data-client="cinnabar"] .cell-flight')), /^None passed$/);
  assert.match(words(parse(none.flights).querySelector('thead')), /Cinnabar ?None passed/);
  assert.equal(parseHTML(built).document.querySelector('.ladder caption .pill').dataset.status, 'sample');
});

test('only a ranked scene has a baseline, and unverified scenes alone drop the empty columns', () => {
  const first = wanted => words(parse(show(index(), wanted).headline).querySelector('[data-client="cinnabar"] .cell-speedup'));
  assert.equal(first({}), 'Baseline');
  assert.equal(first({scene: 'cold_join'}), '--Not compared');
  const table = parse(show(index(), {rig: 'rig-b'}).scenes).querySelector('table');
  assert.deepEqual([...table.querySelectorAll('thead th')].map(words), ['Scene', 'Status', 'Evidence']);
  assert.equal(table.querySelectorAll('.evidence-cell a').length, 2);
});

test('runs recorded at the same moment keep the order the API gives them', () => {
  const page = index(value => { const [series] = value.rigs[0].series, [newest, second] = series.history; second.recordedAt = newest.recordedAt; second.runId = 'fixture-07b'; });
  const [series] = benchmarks.readIndex(page).rigs[0].series;
  assert.deepEqual(series.history.slice(-2).map(point => point.id), ['fixture-07b', 'fixture-08']);
  assert.equal(series.history.at(-1).id, series.run.id);
  assert.equal(series.history.at(-1).values.cinnabar.fps, series.results.cinnabar.fps);
  // Every run at one moment still gets a place of its own.
  const same = show(index(value => { const [entry] = value.rigs[0].series; entry.history = entry.history.slice(0, 2); for (const point of entry.history) point.recordedAt = entry.latest.recordedAt; }));
  assert.deepEqual([...parse(same.trend).querySelectorAll('.chart')[0].querySelectorAll('.area i[data-client="cinnabar"]')].map(node => /--x:([\d.]+)%/.exec(node.getAttribute('style'))[1]), ['0.00', '100.00']);
});

test('flight charts end on a tested speed and other charts leave room above the highest value', () => {
  const scales = html => [...parse(html).querySelectorAll('.chart')].map(node => [...node.querySelectorAll('.scale')].map(words).join(' '));
  assert.deepEqual(scales(show(index()).flights), ['128 64 0', '2,000 1,000 0']);
  const full = show(index(value => { for (const point of value.rigs[0].series[0].history) for (const entry of point.samples) entry.avg_fps = 120; }));
  assert.equal(scales(full.trend)[0], '150 75 0');
});

test('withheld-only resolutions and verified results older than the recent runs stay visible', () => {
  const later = index(value => { value.runs.find(run => run.runId === 'fixture-06').profile = 'competitive-1440p-v1'; value.rigs[0].series = value.rigs[0].series.filter(series => series.profile === 'competitive-1080p-v1'); });
  assert.match(show(later).filters, /data-resolution="1440p"/);
  assert.match(words(parse(show(later).headline)), /^Valley view/);
  assert.match(words(parse(show(later, {resolution: '1440p'}).scenes)), /200 armored players ?Withheld/);
  const aged = show(index(value => { value.runs = []; }));
  assert.match(words(parse(aged.filters)), /Radeon RX 570 ?Windows · 0 recent runs/);
  assert.equal(aged.runs, '');
});

test('refreshing keeps the last time on screen until the new answer is in', async () => {
  const page = await open({reply: json(index())});
  let answer;
  page.reply = () => new Promise(resolve => { answer = () => resolve({ok: true, status: 200, json: async () => index()}); });
  await page.click('#benchmark-refresh');
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.match(page.text('benchmark-freshness'), /^Updated 20 Dec 2026, 15:00 UTC\..*Checking for live results…$/);
  answer();
  await settle();
  assert.doesNotMatch(page.text('benchmark-freshness'), /Checking/);
});

test('a failed request never says a PC has no runs, and offers another try there', async () => {
  const page = await open({reply: status(503), search: '?rig=placeholder:macos'});
  assert.match(page.text('benchmark-headline'), /^Mac results unavailable.*Try again$/);
  assert.match(page.text('benchmark-filters'), /Mac mini ?Unavailable/);
  assert.match(page.text('benchmark-freshness'), /^Live results did not load\. ?Last tried/);
  page.reply = json(EMPTY);
  await page.click('#benchmark-retry');
  assert.match(page.text('benchmark-headline'), /^No Mac mini runs yet/);
});

test('the notice mentions the sample only while its numbers are on screen', async () => {
  const page = await open({reply: json(EMPTY), search: '?rig=placeholder:macos'}), badge = page.document.getElementById('benchmark-badge');
  assert.match(page.text('benchmark-freshness'), /^No live runs yet\. ?Checked/);
  assert.equal(badge.hidden, true);
  await page.click('[data-rig="sample"]');
  assert.match(page.text('benchmark-freshness'), /^No live runs yet — showing made-up sample data\. ?Checked/);
  assert.equal(badge.hidden, false);
  await page.click('[data-rig="placeholder:macos"]');
  assert.doesNotMatch(page.text('benchmark-freshness'), /sample/);
});

test('live results without a publication time are refused, and never dated now', async () => {
  for (const change of [value => { value.updatedAt = null; }, value => { delete value.updatedAt; }, value => { value.updatedAt = null; value.runs = []; }, value => { value.updatedAt = null; value.rigs = []; }]) {
    assert.throws(() => benchmarks.readIndex(index(change)), TypeError);
    const page = await open({reply: json(index())});
    page.reply = json(index(change));
    await page.click('#benchmark-refresh');
    assert.match(page.text('benchmark-freshness'), /^Refresh failed .+Still showing results updated 20 Dec 2026, 15:00 UTC\.$/);
    assert.match(page.text('benchmark-headline'), /107\.8/);
  }
  assert.equal(benchmarks.readIndex(EMPTY).updated, null);
});

test('a missing comparison is called unavailable, not blamed on Cinnabar', () => {
  const drop = keep => show(index(value => { const [series] = value.rigs[0].series; series.latest.pairs = series.latest.pairs.filter(keep); }));
  const none = drop(() => false), some = drop(pair => ![pair.left, pair.right].includes('perlin'));
  assert.equal(words(parse(none.headline).querySelector('.verdict')), 'Comparison data unavailable for Retail Bedrock and Perlin.');
  assert.equal(words(parse(some.headline).querySelector('.verdict')), 'Cinnabar is 1.50× as fast as Retail Bedrock. Comparison data unavailable for Perlin.');
  assert.match(words(parse(some.scenes).querySelector('.compare:not(th)')), /1\.50× ?vs Retail Bedrock ?Faster ?-- ?vs Perlin ?Unavailable/);
  assert.match(none.headline, /107\.8/);
});

test('a result keeps its file and digest after its run leaves the recent list', async () => {
  let copied;
  const page = await open({reply: json(index(value => { value.runs = []; })), clipboard: async text => { copied = text; }}), {latest} = index().rigs[0].series[0];
  assert.equal(page.document.getElementById('benchmark-runs').hidden, true);
  assert.equal(page.document.querySelector('.proof a').getAttribute('href'), 'https://api.invalid/v1/benchmarks/runs/' + latest.runId);
  await page.click('#setup-digest-' + latest.runId);
  assert.deepEqual([copied, page.text('setup-status')], [latest.sha256, 'SHA-256 copied.']);
  assert.equal(parseHTML(built).document.querySelector('.proof'), null);
});

test('a failed copy takes back an earlier "Copied"', async () => {
  let allowed = true;
  const page = await open({reply: json(index()), clipboard: async () => { if (!allowed) throw new Error('denied'); }});
  for (const [first, second, status] of [['copy-command', 'runs-digest-fixture-08', 'runs-status'], ['runs-digest-fixture-08', 'copy-command', 'copy-status'], ['copy-command', 'copy-command', 'copy-status']]) {
    allowed = true;
    await page.click('#' + first);
    assert.equal(page.text(first), 'Copied');
    allowed = false;
    await page.click('#' + second);
    assert.deepEqual([page.text(first), page.text(second)], ['Copy', 'Copy']);
    assert.match(page.text(status), /Copying is blocked here/);
    // The same words stand under the key, and leave with the next attempt.
    const notes = () => [...page.document.querySelectorAll('.digest-note')].filter(node => node.textContent).map(node => node.id);
    assert.deepEqual(notes(), second.includes('digest') ? ['note-' + second] : []);
    allowed = true;
    await page.click('#' + first);
    assert.deepEqual(notes(), []);
  }
});

test('a shared link never shows another PC first, and the sample is never part of an address', async () => {
  let answer;
  const page = await open({reply: () => new Promise(resolve => { answer = () => resolve({ok: true, status: 200, json: async () => index()}); }), search: '?rig=rig-b', choosing: true});
  assert.equal(page.document.documentElement.dataset.choosing, '');
  // Nothing from the sample is on screen, so nothing says it is.
  assert.deepEqual([page.text('benchmark-freshness'), page.document.getElementById('benchmark-badge').hidden], ['Checking for live results…', true]);
  answer();
  await settle();
  assert.equal(page.document.documentElement.dataset.choosing, undefined);
  assert.match(page.text('benchmark-headline'), /No verified result yet/);
  const stale = await open({reply: json(index()), search: '?rig=sample&scene=cave_surface', choosing: true});
  assert.equal(stale.address, '/benchmarks/?rig=rig-a&resolution=1080p&scene=cave_surface');
  const chosen = await open({reply: json(EMPTY)});
  await chosen.click('[data-scene="cave_surface"]');
  assert.equal(chosen.address, '/benchmarks/?scene=cave_surface');
});

test('section links lead only to sections that are shown', async () => {
  for (const [reply, search, names] of [[json(index()), '', 'Summary Scenes Over time Flight Runs Setup'], [json(index()), '?resolution=1440p', 'Summary Scenes Runs Setup'], [json(EMPTY), '', 'Summary Scenes Flight Setup'], [json(index()), '?rig=rig-b', 'Summary Scenes Runs'], [json(EMPTY), '?rig=placeholder:macos', '']]) {
    const page = await open({reply, search}), links = [...page.document.querySelectorAll('.jump a')];
    assert.equal(links.map(words).join(' '), names);
    for (const link of links) assert.equal(page.document.querySelector(link.getAttribute('href')).closest('section').hidden, false);
  }
});

test('recent runs carry what a reader needs to check them', async () => {
  let copied;
  const page = await open({reply: json(index()), clipboard: async text => { copied = text; }});
  const rows = page.document.querySelectorAll('#benchmark-runs .runs tbody tr'), [newest] = index().runs;
  assert.equal(rows.length, 8);
  assert.equal(words(page.document.querySelector('#benchmark-runs summary')), '3 older runs');
  assert.match(show(index(), {}, {recent: 3}).runs, /5 older runs/);
  assert.match(words(rows[0]), /^20 Dec 2026 ?14:05 UTC.*Verified.*Valley view, Cave to daylight and 3 more.*1080p · Cinnabar, Retail Bedrock, Perlin.*6666666666.*24\.1\.1/);
  assert.equal(rows[0].querySelector('.file a').getAttribute('href'), 'https://api.invalid/v1/benchmarks/runs/fixture-08');
  await page.click('#runs-digest-fixture-08');
  assert.equal(copied, newest.sha256);
  assert.equal(page.text('runs-status'), 'SHA-256 copied.');
  assert.equal(page.text('runs-digest-fixture-08'), 'Copied');
  await page.click('#runs-digest-fixture-07');
  assert.deepEqual([page.text('runs-digest-fixture-08'), page.text('runs-digest-fixture-07')], ['Copy', 'Copied']);
  const blocked = await open({reply: json(index()), clipboard: async () => { throw new Error('denied'); }});
  await blocked.click('#runs-digest-fixture-08');
  assert.match(blocked.text('runs-status'), new RegExp(newest.sha256));
});

test('the empty index says there are no live runs and keeps the labelled sample', async () => {
  const page = await open({reply: json(EMPTY)});
  assert.match(page.text('benchmark-freshness'), /^No live runs yet — showing made-up sample data\. ?Checked \d+ \w+ \d{4}, \d\d:\d\d UTC\.$/);
  assert.deepEqual([page.text('benchmark-badge'), page.document.getElementById('benchmark-badge').hidden], ['Sample data', false]);
  assert.match(page.text('benchmark-headline'), /123\.5/);
  assert.equal(page.document.getElementById('benchmark-runs').hidden, true);
});

test('a failed or unreadable reply says so in place, keeps the sample and can be retried', async () => {
  const unreadable = index(value => { value.rigs = [{}]; value.runs = [{}]; });
  for (const reply of [async () => { throw new TypeError('offline'); }, status(404), status(503), json({}), json(null), json({updatedAt: 'soon', runs: [], rigs: []}), json(unreadable)]) {
    const page = await open({reply});
    assert.match(page.text('benchmark-freshness'), /^Live results did not load\. ?Showing made-up sample data\. ?Last tried \d+ \w+ \d{4}, \d\d:\d\d UTC\.$/);
    assert.equal(page.document.getElementById('benchmark-notice').dataset.state, 'failed');
    assert.ok(page.document.querySelector('#benchmark-freshness svg'));
    assert.match(page.text('benchmark-headline'), /123\.5/);
    assert.equal(page.text('benchmark-refresh'), 'Try again');
    page.reply = json(index());
    await page.click('#benchmark-refresh');
    assert.match(page.text('benchmark-freshness'), /^Updated/);
    assert.equal(page.text('benchmark-refresh'), 'Refresh');
  }
});

test('live results from any PC show, whether or not a reference PC is among them', async () => {
  for (const hardware of [{os: 'linux', cpu: 'other', gpu: 'other', ram_gib: 16, refresh_hz: 60}, {os: 'macos', cpu: 'apple_m4', gpu: 'apple_m4', ram_gib: 24, refresh_hz: 60}]) {
    const page = await open({reply: json(index(value => { for (const entry of [...value.rigs, ...value.runs]) entry.hardware = hardware; }))});
    assert.match(page.text('benchmark-freshness'), /^Updated/);
    assert.match(page.text('benchmark-headline'), /107\.8/);
  }
});

test('a failed refresh keeps the last live results and their time', async () => {
  const page = await open({reply: json(index())});
  page.reply = status(503);
  await page.click('#benchmark-refresh');
  const kept = () => {
    assert.match(page.text('benchmark-freshness'), /^Refresh failed .+ UTC\. ?Still showing results updated 20 Dec 2026, 15:00 UTC\.$/);
    assert.equal(page.document.getElementById('benchmark-badge').hidden, true);
    assert.match(page.text('benchmark-headline'), /Verified.*107\.8/);
  };
  kept();
  // An answer that arrives but cannot be shown is no better than none.
  page.reply = json(index(value => { value.runs = []; for (const series of value.rigs[0].series) series.latest.pooled = series.latest.lod = [{}]; for (const series of value.rigs[0].series) series.latest.flights = []; }));
  await page.click('#benchmark-refresh');
  kept();
});

test('entries with missing or impossible values are counted, not shown', async () => {
  const changes = [value => { value.rigs[0].hardware.gpu = 'constructor'; }, value => { value.rigs[0].series[0].scene = 'toString'; },
    value => { value.rigs[0].series[0].profile = '--out'; }, value => { value.rigs[0].series[0].clients = ['java']; }, value => { value.rigs[0].series[0].latest.pooled[0].metrics.avg_fps = '99'; },
    value => { value.rigs[0].series[0].latest.pooled[0].metrics.p99_ms = -1; }, value => { value.rigs[0].series[0].latest.pooled = []; }, value => { value.rigs[0].series[0].latest.pairs[0].result.right_median_fps = 0; },
    value => { value.rigs[0].series[0].latest.commit = 'javascript:alert(1)'; }, value => { value.rigs[0].series[0].history[0].samples[0].avg_fps = null; },
    value => { value.rigs[0].series[2].latest.flights = []; },
    value => { const series = value.rigs[0].series.find(entry => entry.scene === 'vista_96_lod'); [series.latest.pooled, series.latest.lod] = [series.latest.lod.map(entry => entry.summary), []]; },
    value => { delete value.rigs[0].series.find(entry => entry.scene === 'vista_96_lod').latest.lod[1].worst_image_diff_bp; }, value => { value.runs[0].status = 'trusted'; }, value => { value.runs[0].runId = '../../admin'; },
    value => { value.runs[0].sha256 = 'none'; }, value => { value.runs[0].driver = '<img src=x onerror=alert(1)>'; }, value => { value.runs[0].recordedAt = 'soon'; }];
  for (const change of changes) assert.equal(benchmarks.readIndex(index(change)).skipped, 1, String(change));
  const page = await open({reply: json(index(changes[0]))});
  assert.match(page.text('benchmark-freshness'), /1 entry could not be read\.$/);
});

test('nothing in an index or an address can add markup, links or commands', () => {
  const page = show(index(), {rig: '<img>', resolution: '"><b>', distance: '"', scene: '<script>'});
  assert.doesNotMatch(Object.values(page).filter(part => typeof part === 'string').join(''), /<img|<script|javascript:|<b>"/);
});

test('names every PC, puts verified ones first and keeps unmeasured ones listed', () => {
  const list = value => benchmarks.listRigs(benchmarks.readIndex(value)).map(rig => [rig.key, rig.name, rig.detail]), tags = value => benchmarks.listRigs(benchmarks.readIndex(value)).map(rig => rig.tag || '');
  assert.deepEqual(list(index()), [['rig-a', 'Radeon RX 570', 'Windows'], ['rig-b', 'Other GPU', 'Windows'], ['placeholder:macos', 'Mac mini', 'macOS']]);
  // A publisher may call a Windows PC "macos", and it stays its own choice.
  const renamed = index(value => { for (const entry of [...value.rigs, ...value.runs]) if (entry.rigId === 'rig-a') entry.rigId = 'macos'; });
  assert.deepEqual(list(renamed).map(([key]) => key), ['macos', 'rig-b', 'placeholder:macos']);
  assert.match(show(renamed, {rig: 'macos'}).headline, /107\.8/);
  assert.match(show(renamed, {rig: 'placeholder:macos'}).headline, /No Mac mini runs yet/);
  assert.deepEqual(list(EMPTY).map(([, name]) => name), ['Radeon RX 570', 'Mac mini']);
  // The API groups by hardware as well as ID, so one ID can name two PCs.
  const upgraded = list(index(value => { const copy = structuredClone(value.rigs[0]); copy.hardware.ram_gib = 64; value.rigs.push(copy); }));
  assert.equal(new Set(upgraded.map(([key]) => key)).size, upgraded.length);
  assert.deepEqual(tags(index()), ['', '', '']);
  const twins = index(value => { for (const run of value.runs) if (run.rigId === 'rig-b') run.hardware = value.rigs[0].hardware; });
  assert.deepEqual(tags(twins), ['rig-a', 'rig-b', '']);
  // Phones hide the system, so the name that tells two PCs apart sits outside it.
  assert.match(words(parse(show(twins).filters).querySelector('[data-rig="rig-b"] .tag')), /^rig-b$/);
  assert.deepEqual(tags(index(value => { const copy = structuredClone(value.rigs[0]); copy.hardware.ram_gib = 64; value.rigs.push(copy); })).slice(0, 2),
    ['rig-a, Windows, Ryzen 5 3600, 32 GiB, 144 Hz', 'rig-a, Windows, Ryzen 5 3600, 64 GiB, 144 Hz']);
});

test('choices update the comparison, the command and a shareable address', async () => {
  const page = await open({reply: json(EMPTY)});
  await page.click('[data-scene="cave_surface"]');
  assert.match(page.text('benchmark-headline'), /Cinnabar is 1\.11× as fast as Perlin/);
  assert.match(page.text('benchmark-command'), /plan --scenes cave_surface --clients cinnabar,perlin --out input$/);
  assert.equal(page.focused, 'headline-title');
  assert.match(page.address, /scene=cave_surface/);
  assert.equal(page.text('benchmark-announcement'), 'Cave to daylight. Cinnabar 80.5 FPS, Perlin 72.5 FPS');
  await page.click('[data-distance="96"]');
  assert.match(page.text('benchmark-headline'), /Not ranked.*Cinnabar 4\.20%, Perlin 3\.65%/);
  assert.deepEqual([...page.document.querySelectorAll('.rows:not(.ladder) tbody button')].map(node => node.dataset.scene), ['vista_96_lod']);
  await page.click('[data-rig="placeholder:macos"]');
  assert.match(page.text('benchmark-headline'), /No Mac mini runs yet/);
  assert.equal(page.document.getElementById('benchmark-scenes').hidden, true);
  const shared = await open({reply: json(EMPTY), search: '?scene=armor_200&distance=12'});
  assert.match(shared.text('benchmark-headline'), /Perlin is 1\.37× as fast as Cinnabar/);
});

test('copies the commands shown, or selects them when copying is blocked', async () => {
  let copied;
  const page = await open({reply: json(EMPTY), clipboard: async text => { copied = text; }});
  await page.click('#copy-command');
  assert.equal(copied, 'cargo install --locked --git https://github.com/cinnabar-mc/client-benchmarks bench-cli\nclient-benchmarks plan --scenes vista_12 --clients cinnabar,perlin --out input');
  assert.deepEqual([page.text('copy-status'), page.text('copy-command')], ['Commands copied.', 'Copied']);
  const blocked = await open({reply: json(EMPTY), clipboard: async () => { throw new Error('denied'); }});
  await blocked.click('#copy-command');
  assert.equal(blocked.selected, 'benchmark-command');
  assert.match(blocked.text('copy-status'), /Copying is blocked here/);
});

test('every status has a word and its own mark', () => {
  const {document} = parseHTML(built);
  const legend = [...document.querySelectorAll('.legend .pill')];
  assert.deepEqual(legend.map(node => node.textContent), ['Verified', 'Sample', 'Withheld', 'Failed', 'Not run']);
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
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '../benchmarks.html.in'), 'utf8'), /style="|#[0-9a-f]{6}\b/i);
  const [, ground] = /--ground: (#[0-9a-f]{6});/.exec(fs.readFileSync(path.join(__dirname, '../site-header.css'), 'utf8'));
  assert.equal(parseHTML(built).document.querySelector('meta[name="theme-color"]').getAttribute('content'), ground);
});

test('the page has no internal names or planning language', () => {
  const shipped = ['benchmarks/index.html', 'benchmarks.js', 'benchmarks.css'].map(name => fs.readFileSync(path.join(output, name), 'utf8')).join('\n');
  assert.doesNotMatch(shipped, /\bphase \d|\bin v\d|\bday-\d+ gate|pending clearance|worked example|\bTODO\b|lorem ipsum|\/home\/|localhost|127\.0\.0\.1|\.(?:local|internal|lan)\b/i);
  assert.doesNotMatch(shipped, /\p{Extended_Pictographic}/u);
});
