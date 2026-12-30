const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { parseHTML } = require('linkedom');
const root = path.join(__dirname, '..');
const ID = 'Ab-_56789012';
const HOSTILE = '<img src=x onerror=alert(1)>';

/** Settle the page's short chain of asynchronous requests. */
function settle() { return new Promise(resolve => setImmediate(resolve)); }

/** Run the rendered page at `pathname` against scripted API answers. */
async function page(answers, pathname = '/setup/' + ID, backend = 'http', writeText) {
  const { window, document } = parseHTML(fs.readFileSync(path.join(root, 'dist/setup/index.html'), 'utf8'));
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url, options });
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return { status: answer.status, json: async () => answer.body };
  };
  const context = vm.createContext({ document, AbortSignal, Error, window: {
    document, fetch, location: { pathname, search: '?id=OtherSetup12', hash: '#extra' }, navigator: { clipboard: { writeText } },
    CINNABAR_DOWNLOADS: { marketplace: { backend, api_url: 'https://api.invalid/v1' } } } });
  for (const script of ['marketplace-page.js', 'setup.js']) vm.runInContext(fs.readFileSync(path.join(root, script), 'utf8'), context);
  await settle();
  return { window, document, calls, main: document.getElementById('setup') };
}

const SETUP = { id: ID, creator: 'ExampleCreator', owner: 'owner_1234567890',
  created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', cosmetic_names: { 'fixture:hat': 'Bunny hat' }, document: {
  schema: 1, name: 'Sunset ' + HOSTILE, cosmetics: { head: 'fixture:hat', back: 'fixture:unnamed' },
  packs: [{ id: '00000000-0000-0000-0000-000000000001', name: HOSTILE, version: '1.2.0', subpack: 'Dusk' }],
  mods: [{ name: 'Zoom', version: '2.0', slug: 'zoom' }, { name: 'Odd', slug: 'a/../b' }],
  hud: { schema: 1, values: {}, summary: [{ label: 'Crosshair colour', value: 'Red' }] }, controls: { schema: 1, values: {} },
} };

test('a setup shows its creator and shared parts as text', async () => {
  const { document, calls, main } = await page([{ status: 200, body: SETUP }]);
  assert.equal(calls[0].url, 'https://api.invalid/v1/setups/' + ID);
  assert.equal(calls[0].options.credentials, 'omit');
  assert.equal(calls[0].options.referrerPolicy, 'no-referrer');
  assert.equal(main.querySelector('h1').textContent, SETUP.document.name);
  assert.match(main.textContent, /By ExampleCreator/);
  assert.deepEqual([...main.querySelectorAll('h2')].map(item => item.textContent),
    ['Cosmetics', 'Resource packs', 'Mods', 'Crosshair & HUD', 'Sensitivity, FOV & keys']);
  for (const shown of ['Bunny hat', 'fixture:unnamed', '1.2.0', 'Dusk', 'Crosshair colour', 'Red']) assert.ok(main.textContent.includes(shown), shown);
  assert.equal(document.querySelector('main img'), null, 'creator text is never read as markup');
  assert.deepEqual([...main.querySelectorAll('li a')].map(item => item.getAttribute('href')), ['/mods/#/mod/zoom']);
});

test('Use this setup opens the client with only the setup id', async () => {
  const { main } = await page([{ status: 200, body: SETUP }], '/setup/' + ID + '/');
  assert.equal(main.querySelector('a[href^="cinnabar:"]').getAttribute('href'), 'cinnabar://setup/' + ID);
});

test('a short link opens and copies the same setup as the full website link', async () => {
  const copied = [];
  const { calls, main } = await page([{ status: 200, body: SETUP }], '/s/' + ID, 'http', link => copied.push(link));
  assert.equal(calls[0].url, 'https://api.invalid/v1/setups/' + ID);
  assert.equal(main.querySelector('a[href^="cinnabar:"]').getAttribute('href'), 'cinnabar://setup/' + ID);
  main.querySelector('button').click();
  await settle();
  assert.deepEqual(copied, ['https://cinnabar.gg/setup/' + ID]);
});

test('an unusable address asks the API for nothing', async () => {
  for (const pathname of ['/s/', '/s/' + ID + '/more', '/setup/', '/setup/short', '/setup/' + ID + '/more', '/setup/..%2Fmods%2Fxxx',
    '/setup/AbCdEfGhIj%4B', '/setup/AbCdEfGhIjK.', '/setup/' + ID + 'x']) {
    const { calls, main } = await page([], pathname);
    assert.equal(calls.length, 0, pathname);
    assert.match(main.textContent, /Setup not found/);
    assert.equal(main.querySelector('a'), null);
  }
});

test('a deleted setup says so and a failed load can be retried', async () => {
  const missing = await page([{ status: 404, body: { error: 'Setup not found.' } }]);
  assert.match(missing.main.textContent, /deleted/);
  assert.equal(missing.main.querySelector('button, a'), null);
  const { window, main } = await page([new Error('offline'), { status: 200, body: SETUP }]);
  assert.match(main.textContent, /could not load/);
  main.querySelector('button').dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle();
  assert.match(main.textContent, /By ExampleCreator/);
});

test('a wrong or unsupported document cannot open the client', async () => {
  for (const body of [null, {}, { ...SETUP, owner: 'bad?owner' }, { ...SETUP, id: 'OtherSetup12' },
    { ...SETUP, document: { schema: 2, name: 'New' } }]) {
    const { main } = await page([{ status: 200, body }]);
    assert.match(main.textContent, /could not load/);
    assert.equal(main.querySelector('a'), null);
  }
});

test('only valid marketplace slugs become links, and optional fields cannot inject markup', async () => {
  const slugs = ['a-b', 'x'.repeat(40), 'xx', '-bad', 'bad-', 'x'.repeat(41), 'a/b', 'a?b', ['abc'], null];
  const mods = slugs.map(slug => ({ name: HOSTILE, version: HOSTILE, slug }));
  const { main } = await page([{ status: 200, body: { ...SETUP, creator: HOSTILE,
    document: { schema: 1, name: 'Mods', mods: [...mods, { name: 'Local mod' }, null, {}], packs: 'oops' } } }]);
  assert.deepEqual([...main.querySelectorAll('li a')].map(a => a.getAttribute('href')), ['/mods/#/mod/a-b', '/mods/#/mod/' + slugs[1]]);
  assert.equal(main.querySelectorAll('li').length, slugs.length + 1);
  assert.equal(main.querySelector('img'), null);
  assert.match(main.textContent, /Local mod/);
});

test('malformed optional fields do not hide the available settings', async () => {
  const document = { schema: 1, name: 'Minimal', packs: 'x', mods: [null], hud: { schema: 4, values: {}, summary: 3 } };
  const { main } = await page([{ status: 200, body: { ...SETUP, document } }]);
  assert.equal(main.querySelector('h1').textContent, document.name);
  assert.match(main.textContent, /Crosshair & HUD/);
  assert.doesNotMatch(main.textContent, /null|undefined|object Object/);
});

test('a published list can show all 64 mods and 128 keyboard or controller bindings', async () => {
  const keys = Object.fromEntries(Array.from({ length: 128 }, (_, i) => ['gamepad:key.slot.' + i, i]));
  const mods = Array.from({ length: 64 }, (_, i) => ({ name: 'Mod ' + i }));
  const document = { schema: 1, name: 'Full list', mods, controls: { schema: 4, values: {}, keys } };
  const { main } = await page([{ status: 200, body: { ...SETUP, document } }]);
  assert.equal(main.querySelectorAll('li').length, mods.length);
  assert.deepEqual([...main.querySelectorAll('dt')].map(row => row.textContent), Object.keys(keys));
});

test('a single settings group can show a touch code, bindings or the client summary', async () => {
  const keys = { 'key.jump': 44, 'gamepad:key.jump': 512, 'other:key.jump': 1 };
  for (const [fields, expected] of [
    [{ touch_layout: '040G0-ZW003-EG' }, ['Touch layout', '040G0-ZW003-EG']],
    [{ keys }, ['key.jump', 'gamepad:key.jump', '512']],
    [{ keys, summary: [{ label: 'Controller: Jump', value: 'A' }] }, ['Controller: Jump', 'A']],
  ]) {
    const document = { schema: 1, name: 'Controls', controls: { schema: 4, values: {}, ...fields } };
    const { main } = await page([{ status: 200, body: { ...SETUP, document } }]);
    assert.equal(main.querySelectorAll('h2').length, 1);
    for (const value of expected) assert.ok(main.textContent.includes(value), value);
    assert.doesNotMatch(main.textContent, /other:key.jump/);
  }
});

test('an empty document, explicit empty lists and settings without a summary have distinct previews', async () => {
  for (const [fields, expected] of [[{}, /No parts/], [{ mods: [] }, /No mods/],
    [{ hud: { schema: 4, values: {}, gui_scale: 0 } }, /GUI scale0/],
    [{ video: { schema: 4, values: { gamma: 65 } } }, /client to see/]]) {
    const { main } = await page([{ status: 200, body: { ...SETUP, document: { schema: 1, name: 'Test', ...fields } } }]);
    assert.match(main.textContent, expected);
  }
});

test('copy uses a clean website link and the client action explains how to recover', async () => {
  const copied = [];
  const { main } = await page([{ status: 200, body: SETUP }], '/setup/' + ID + '/', 'http', link => copied.push(link));
  main.querySelector('a[href^="cinnabar:"]').click();
  assert.match(main.querySelector('[role=status]').textContent, /Settings/);
  main.querySelector('button').click();
  await settle();
  assert.deepEqual(copied, ['https://cinnabar.gg/setup/' + ID]);
  assert.match(main.querySelector('[role=status]').textContent, /copied/i);
  const denied = await page([{ status: 200, body: SETUP }]);
  denied.main.querySelector('button').click();
  await settle();
  assert.ok(denied.main.querySelector('[role=status]').textContent.includes(copied[0]));
});

test('other setups load on request by opaque owner and only valid sibling ids become links', async () => {
  const other = { id: 'OtherSetup12', name: HOSTILE, parts: ['video'], updated_at: SETUP.updated_at };
  const { main, calls } = await page([{ status: 200, body: SETUP }, { status: 400, body: { error: 'Invalid setup owner.' } },
    { status: 200, body: { setups: [SETUP, other, { ...other, id: '../bad' }] } }]);
  assert.equal(calls.length, 1);
  const more = [...main.querySelectorAll('button')].find(b => b.textContent.includes('More'));
  more.click();
  await settle();
  assert.equal(calls[1].url, 'https://api.invalid/v1/setups?owner=' + SETUP.owner);
  assert.equal(calls[1].options.credentials, 'omit');
  assert.match(main.textContent, /could not load/i);
  more.click();
  await settle();
  assert.deepEqual([...main.querySelectorAll('a[href^="/setup/"]')].map(a => a.getAttribute('href')), ['/setup/' + other.id]);
  assert.equal(main.querySelector('img'), null);
});

test('the mock build labels its sample and never contacts the API or opens a fictional setup', async () => {
  const { main, calls } = await page([], '/setup/PreviewSetup', 'mock');
  assert.equal(calls.length, 0);
  assert.match(main.textContent, /sample setup/i);
  assert.doesNotMatch(main.textContent, /null|false|undefined/);
  assert.match(main.textContent, /Controller: Jump/);
  assert.equal(main.querySelector('a[href^="cinnabar:"]'), null);
  assert.equal(main.querySelector('button'), null);
  const missing = await page([], '/setup/' + ID, 'mock');
  assert.equal(missing.calls.length, 0);
  assert.match(missing.main.textContent, /Setup not found/);
});
