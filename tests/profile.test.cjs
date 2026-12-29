const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { parseHTML } = require('linkedom');
const M = require('../marketplace-core.js');
const Mock = require('../marketplace-mock.js');
const root = path.join(__dirname, '..');

const OPTIONS = { banners: ['ridge', 'crystals', 'stars', 'waves'], colors: ['cinnabar', 'amber', 'moss', 'tide', 'dusk', 'slate'],
  sections: ['character', 'showcase', 'badges', 'member_since', 'players_list'], bio_max: 160, showcase_max: 2 };
const ITEMS = ['fixture:hat', 'fixture:cape', 'fixture:mask'].map(id => ({ id, slot: 'head', display_name: 'Fixture ' + id.slice(8) }));
const PUBLIC = { id: 'account-1', handle: 'Digger', bio: '<img src=x onerror=alert(1)>', banner: 'stars', color: 'tide', member_since: '2026-08-14',
  badges: ['contributor', 'future_badge'], character: { head: 'fixture:hat' }, showcase: ['fixture:cape', 'fixture:gone'] };

/** Settle the controller's short chain of asynchronous requests. */
async function settle() { for (let i = 0; i < 16; i++) await new Promise(resolve => setImmediate(resolve)); }

/** A live API stand-in that records calls; `answers` overrides or adds responses. */
function liveApi(answers = {}, account = null) {
  const api = { backend: 'http', calls: [], signIns: 0, signIn: () => { api.signIns++; }, answers, request: async (method, target, body) => {
    api.calls.push([method, target, body]);
    if (answers[method + ' ' + target]) return structuredClone(answers[method + ' ' + target]);
    return target === '/me' ? { status: 200, body: { account } } : { status: 404, body: { error: 'No public profile with that name.' } };
  } };
  return api;
}

/** Run the built page at `pathname`, over the preview API unless `http` is given. */
async function page(pathname, http, { catalog = true } = {}) {
  const { window, document } = parseHTML(fs.readFileSync(path.join(root, 'dist/profile/index.html'), 'utf8'));
  window.HTMLElement.prototype.focus = () => {};
  window.HTMLCanvasElement.prototype.getContext = () => null;
  Object.defineProperty(window.HTMLSelectElement.prototype, 'value', { configurable: true, get() { return this.querySelector('option').getAttribute('value'); } });
  const memory = new Map(), rendered = [];
  const location = { pathname, search: '', href: 'https://site.test' + pathname };
  const context = vm.createContext({ document, location, URL, URLSearchParams, Date, structuredClone, window: { CinnabarMarket: M, CinnabarMarketMock: Mock, document,
    CinnabarMarketHttp: { createHttpApi: () => http }, CINNABAR_DOWNLOADS: { marketplace: { backend: http ? 'http' : 'mock', api_url: 'https://api.invalid/v1' } },
    CinnabarMarketplace: null, location, getComputedStyle: () => ({ getPropertyValue: () => '#336699' }), history: { replaceState() {} },
    localStorage: { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value), removeItem: key => memory.delete(key) },
    fetch: async url => { assert.equal(url, 'https://api.invalid/v1/cosmetics/catalog'); if (!catalog) throw new Error('offline'); return { ok: true, json: async () => ({ items: ITEMS }) }; },
    CinnabarCosmeticViewer: { yawFor: () => 0, createViewer: () => ({ render: async (_, items, yaw, options) => { rendered.push([items.map(item => item.id), yaw, !!options?.player]); } }) } } });
  for (const script of ['marketplace-page.js', 'profile-mock.js', 'profile-view.js', 'profile.js']) vm.runInContext(fs.readFileSync(path.join(root, script), 'utf8'), context);
  await settle();
  const p = { document, rendered, window: context.window, text: () => document.getElementById('app').textContent,
    button: label => [...document.querySelectorAll('button')].find(item => item.textContent.startsWith(label)),
    async click(label) { const found = p.button(label); assert.ok(found, label + ' exists'); found.dispatchEvent(new window.Event('click', { bubbles: true })); await settle(); },
    async submit(form) { form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); await settle(); },
    async set(selector, checked, type = 'change') { const input = document.querySelector(selector); input.checked = checked; input.dispatchEvent(new window.Event(type, { bubbles: true })); await settle(); } };
  return p;
}
/** Copy a value out of the page's realm, so deep equality compares only its data. */
const plain = value => JSON.parse(JSON.stringify(value));
const ok = body => ({ status: 200, body });
const MINE = { handle: 'Digger', handle_allowed: true, handle_change_at: null, saved: false, public: null, hidden_reason: null, xbox_linked: true,
  profile: { published: false, bio: '', banner: 'ridge', color: 'cinnabar', showcase: [], visible: OPTIONS.sections }, badges: ['early_adopter'],
  wearable: ITEMS.map(item => item.id), options: OPTIONS };
const OWNER = { id: 'account-1', username: 'Digger', role: 'player', suspended: false };

test('a public profile shows its facts as text and skips what this page does not know', async () => {
  const p = await page('/@digger', liveApi({ 'GET /profiles/digger': ok(PUBLIC) }));
  assert.equal(p.document.querySelector('h1').textContent, '@Digger');
  assert.equal(p.document.querySelector('.profile-bio').textContent, PUBLIC.bio);
  assert.equal(p.document.querySelector('#app img'), null);
  assert.ok(p.document.querySelector('.profile').className.includes('theme-tide'));
  assert.match(p.text(), /member since .*2026/);
  assert.deepEqual([...p.document.querySelectorAll('.profile-badges strong')].map(item => item.textContent), ['Contributor']);
  assert.deepEqual([...p.document.querySelectorAll('.profile-showcase strong')].map(item => item.textContent), ['Fixture cape']);
  assert.deepEqual(plain(p.rendered.map(([items, , player]) => [items, player])), [[['fixture:hat'], true], [['fixture:cape'], false]]);
  assert.equal(p.document.title, '@Digger · Cinnabar');
});

test('hidden sections and missing cosmetics leave no empty headings', async () => {
  const bare = await page('/@digger', liveApi({ 'GET /profiles/digger': ok({ id: 'a', handle: 'Digger', bio: '', banner: 'new', color: 'new', badges: [], showcase: [], character: {} }) }));
  for (const selector of ['.profile-stage', '.profile-showcase', '.profile-badges', '.profile-bio', 'time']) assert.equal(bare.document.querySelector(selector), null, selector);
  assert.ok(bare.document.querySelector('.profile').className.includes('theme-cinnabar'));
  const offline = await page('/@digger', liveApi({ 'GET /profiles/digger': ok(PUBLIC) }), { catalog: false });
  assert.match(offline.text(), /@Digger/);
  assert.equal(offline.document.querySelector('.profile-showcase'), null);
});

test('a missing profile never says whether the player exists', async () => {
  const p = await page('/%40nobody', liveApi());
  assert.match(p.text(), /Nobody uses this name, or their profile isn’t public/);
});

test('reporting asks for an account, then sends the reason', async () => {
  const answers = { 'GET /profiles/Digger': ok(PUBLIC), 'POST /profiles/Digger/reports': ok({ received: true }) };
  const guest = liveApi(answers), signedOut = await page('/@Digger', guest);
  await signedOut.click('Report profile'); await signedOut.click('Sign in with Google');
  assert.equal(guest.signIns, 1);
  const api = liveApi(answers, { ...OWNER, id: 'someone-else' }), p = await page('/@Digger', api);
  await p.click('Report profile');
  p.document.querySelector('#report-details').value = 'Rude';
  await p.submit(p.document.querySelector('form'));
  assert.deepEqual(plain(api.calls.at(-1)), ['POST', '/profiles/Digger/reports', { reason: 'impersonation', details: 'Rude' }]);
  const own = await page('/@Digger', liveApi(answers, OWNER));
  assert.equal(own.button('Report profile'), undefined);
  assert.match(own.text(), /Edit your profile/);
});

test('the editor publishes only on request and sends exactly the bounded choices', async () => {
  const api = liveApi({ 'GET /me/profile': ok(MINE), 'POST /me/profile': ok({ ...MINE, saved: true, public: PUBLIC, profile: { ...MINE.profile, published: true } }),
    'POST /me/profile/delete': ok(MINE) }, OWNER);
  const p = await page('/profile/', api);
  assert.match(p.text(), /Your profile is private/);
  assert.equal(p.button('Delete profile'), undefined);
  const bio = p.document.querySelector('#profile-bio'); bio.value = 'Hello';
  await p.set('#profile-bio', false, 'input');
  await p.set('input[value="waves"]', true); await p.set('input[value="moss"]', true);
  await p.set('input[value="fixture:hat"]', true); await p.set('input[value="fixture:mask"]', true);
  assert.equal(p.document.querySelector('input[value="fixture:cape"]').disabled, true, 'the showcase is full');
  await p.set('input[value="badges"]', false);
  assert.equal(p.document.querySelector('.profile-preview .profile-bio').textContent, 'Hello');
  assert.equal(p.document.querySelector('.profile-preview .profile-badges'), null);
  await p.click('Publish profile');
  assert.deepEqual(plain(api.calls.at(-1)), ['POST', '/me/profile', { published: true, bio: 'Hello', banner: 'waves', color: 'moss',
    showcase: ['fixture:hat', 'fixture:mask'], visible: ['character', 'showcase', 'member_since', 'players_list'] }]);
  assert.match(p.text(), /Public at cinnabar\.gg\/@Digger/);
  await p.click('Unpublish');
  assert.equal(api.calls.at(-1)[2].published, false);
  await p.click('Delete profile…');
  assert.notEqual(api.calls.at(-1)[1], '/me/profile/delete', 'deleting needs a second press');
  const confirm = [...p.document.querySelectorAll('button')].find(item => item.textContent === 'Delete profile');
  confirm.dispatchEvent(new p.document.defaultView.Event('click')); await settle();
  assert.equal(api.calls.at(-1)[1], '/me/profile/delete');
});

test('the editor explains a refused save, a staff block and a locked username', async () => {
  const api = liveApi({ 'GET /me/profile': ok({ ...MINE, hidden_reason: 'Rude bio', handle_change_at: '2027-02-01T00:00:00.000Z' }),
    'POST /me/profile': { status: 429, body: { error: 'Too many changes. Try again in ten minutes.' } } }, OWNER);
  const p = await page('/profile/', api);
  assert.match(p.text(), /Staff hid your profile\. Rude bio/);
  assert.equal(p.document.querySelector('#profile-handle').disabled, true);
  await p.click('Publish profile');
  assert.match(p.text(), /Too many changes/);
});

test('the preview applies the same visibility rules end to end', async () => {
  const p = await page('/@BlockSmith42');
  assert.match(p.text(), /Building small mods/);
  const api = p.window.CinnabarProfileMock.withProfiles(Mock.createMockApi({ getItem: () => null, setItem() {} }), { getItem: () => null, setItem() {} });
  const sign = id => api.request('POST', '/auth/preview', { id });
  assert.equal((await api.request('GET', '/me/profile')).status, 401);
  await sign('2535400000000101');
  assert.equal((await api.request('GET', '/profiles/MossyCobble')).status, 404);
  assert.equal((await api.request('POST', '/profiles/blocksmith42/reports', { reason: 'spam' })).status, 200);
  assert.equal((await api.request('GET', '/staff/profiles/reports')).status, 403);
  await sign('2535400000000201');
  const [report] = (await api.request('GET', '/staff/profiles/reports')).body;
  assert.equal((await api.request('POST', '/staff/profiles/hide', { id: report.account_id, hidden: true, reason: 'Spam' })).status, 200);
  assert.equal((await api.request('GET', '/profiles/BlockSmith42')).status, 404);
  assert.equal((await api.request('POST', '/staff/profiles/hide', { id: report.account_id, hidden: false, reason: 'ok' })).status, 403);
});

test('every banner, colour and badge the API offers has artwork here', async () => {
  const p = await page('/profile/', liveApi());
  const { BANNERS, COLORS } = p.window.CinnabarProfileView;
  assert.deepEqual(Object.keys(BANNERS), OPTIONS.banners);
  assert.deepEqual([...COLORS], OPTIONS.colors);
  const css = fs.readFileSync(path.join(root, 'profile.css'), 'utf8');
  for (const color of COLORS) assert.ok(css.includes(`.theme-${color} {`), color);
  for (const name of OPTIONS.banners) {
    const boxes = [];
    BANNERS[name]((...box) => boxes.push(box));
    assert.ok(boxes.length > 20 && boxes.every(([, , w, h, tone]) => w > 0 && h > 0 && tone >= 0 && tone <= 4), name);
  }
});
