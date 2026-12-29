const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { parseHTML } = require('linkedom');
const root = path.join(__dirname, '..');
const ID = 'AbCdEfGhIjKl';
const HOSTILE = '<img src=x onerror=alert(1)>';

/** Settle the page's short chain of asynchronous requests. */
async function settle() { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); }

/** Run the rendered page at `pathname` against scripted API answers. */
async function page(answers, pathname = '/setup/' + ID) {
  const { window, document } = parseHTML(fs.readFileSync(path.join(root, 'dist/setup/index.html'), 'utf8'));
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url, options });
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return { status: answer.status, json: async () => answer.body };
  };
  const context = vm.createContext({ document, AbortSignal, Error, window: { document, fetch, location: { pathname },
    CINNABAR_DOWNLOADS: { marketplace: { api_url: 'https://api.invalid/v1' } } } });
  for (const script of ['marketplace-page.js', 'setup.js']) vm.runInContext(fs.readFileSync(path.join(root, script), 'utf8'), context);
  await settle();
  return { window, document, calls, main: document.getElementById('setup') };
}

const SETUP = { creator: 'ExampleCreator', owner: 'o', cosmetic_names: { 'fixture:hat': 'Bunny hat' }, document: {
  schema: 1, name: 'Sunset ' + HOSTILE, cosmetics: { head: 'fixture:hat', back: 'fixture:unnamed' },
  packs: [{ id: '00000000-0000-0000-0000-000000000001', name: HOSTILE, version: '1.2.0' }],
  mods: [{ name: 'Zoom', version: '2.0', slug: 'zoom' }, { name: 'Odd', slug: 'a/../b' }],
  hud: { schema: 1, values: {}, summary: [{ label: 'Crosshair colour', value: 'Red' }] }, controls: { schema: 1, values: {} },
} };

test('a setup shows its creator and shared parts as text', async () => {
  const { document, calls, main } = await page([{ status: 200, body: SETUP }]);
  assert.equal(calls[0].url, 'https://api.invalid/v1/setups/' + ID);
  assert.equal(calls[0].options.credentials, 'omit');
  assert.equal(main.querySelector('h1').textContent, SETUP.document.name);
  assert.match(main.textContent, /By ExampleCreator/);
  assert.deepEqual([...main.querySelectorAll('h2')].map(item => item.textContent),
    ['Cosmetics', 'Resource packs', 'Mods', 'Crosshair & HUD', 'Sensitivity, FOV & keys']);
  for (const shown of ['Bunny hat', 'fixture:unnamed', '1.2.0', 'Crosshair colour', 'Red']) assert.ok(main.textContent.includes(shown), shown);
  assert.equal(document.querySelector('main img'), null, 'creator text is never read as markup');
  assert.deepEqual([...main.querySelectorAll('li a')].map(item => item.getAttribute('href')), ['/mods/#/mod/zoom']);
});

test('Use this setup opens the client with only the setup id', async () => {
  const { main } = await page([{ status: 200, body: SETUP }], '/setup/' + ID + '/');
  assert.equal(main.querySelector('.btn').getAttribute('href'), 'cinnabar://setup/' + ID);
});

test('an unusable address asks the API for nothing', async () => {
  for (const pathname of ['/setup/', '/setup/short', '/setup/' + ID + '/more', '/setup/..%2Fmods%2Fxxx']) {
    const { calls, main } = await page([], pathname);
    assert.equal(calls.length, 0, pathname);
    assert.match(main.textContent, /Setup not found/);
    assert.equal(main.querySelector('a'), null);
  }
});

test('a deleted setup says so and a failed load can be retried', async () => {
  assert.match((await page([{ status: 404 }])).main.textContent, /deleted/);
  const { window, main } = await page([new Error('offline'), { status: 200, body: SETUP }]);
  assert.match(main.textContent, /could not load/);
  main.querySelector('button').dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle();
  assert.match(main.textContent, /By ExampleCreator/);
});

test('a document with missing or odd fields still renders', async () => {
  const { main } = await page([{ status: 200, body: { document: { packs: 'x', mods: [null], hud: { summary: 3 } } } }]);
  assert.equal(main.querySelector('h1').textContent, 'Shared setup');
  assert.deepEqual([...main.querySelectorAll('h2')].map(item => item.textContent), ['Crosshair & HUD']);
});
