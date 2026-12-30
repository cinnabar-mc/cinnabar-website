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
const ITEMS = ['fixture:hat', 'fixture:cape', 'fixture:mask'].map(id => ({ id, slot: id === 'fixture:cape' ? 'back' : 'head', display_name: 'Fixture ' + id.slice(8) }));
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
async function page(pathname, http, { catalog = true, paint = false } = {}) {
  const { window, document } = parseHTML(fs.readFileSync(path.join(root, 'dist/profile/index.html'), 'utf8'));
  window.HTMLElement.prototype.focus = () => {};
  const painted = new Map(), frames = new Map(), motion = { matches: false };
  let nextFrame = 0;
  window.HTMLCanvasElement.prototype.getContext = function () {
    if (!paint) return null;
    const pixels = [];
    painted.set(this, pixels);
    return { fillRect(...rect) { pixels.push([this.fillStyle, ...rect]); } };
  };
  Object.defineProperty(window.HTMLSelectElement.prototype, 'value', { configurable: true, get() { return this.querySelector('option').getAttribute('value'); } });
  const memory = new Map(), rendered = [];
  const location = { pathname, search: '', href: 'https://site.test' + pathname };
  const context = vm.createContext({ document, location, URL, URLSearchParams, Date, structuredClone, AbortSignal, window: {
    matchMedia: () => motion, requestAnimationFrame(callback) { frames.set(++nextFrame, callback); return nextFrame; },
    cancelAnimationFrame: id => frames.delete(id), addEventListener() {}, CinnabarMarket: M, CinnabarMarketMock: Mock, document,
    CinnabarMarketHttp: { createHttpApi: () => http }, CINNABAR_DOWNLOADS: { marketplace: { backend: http ? 'http' : 'mock', api_url: 'https://api.invalid/v1' } },
    CinnabarMarketplace: null, location, getComputedStyle: () => ({ getPropertyValue: () => '#336699' }), history: { replaceState() {} },
    localStorage: { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value), removeItem: key => memory.delete(key) },
    fetch: async url => { assert.equal(url, 'https://api.invalid/v1/cosmetics/catalog'); if (!catalog) throw new Error('offline'); return { ok: true, json: async () => ({ items: ITEMS }) }; },
    CinnabarCosmeticViewer: { yawFor: () => 0, createViewer: () => ({ render: async (_, items, yaw, options) => { rendered.push([items.map(item => item.id), yaw, !!options?.player]); } }) } } });
  for (const script of ['marketplace-page.js', 'profile-mock.js', 'profile-view.js', 'profile.js']) vm.runInContext(fs.readFileSync(path.join(root, script), 'utf8'), context);
  await settle();
  const p = { document, rendered, painted, frames, motion, window: context.window, text: () => document.getElementById('app').textContent,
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

test('a painted portrait and both identity marks leave the handle and bio as plain text', async () => {
  const badges = ['partner', 'contributor', 'developer', 'verified_creator', 'early_adopter'];
  const p = await page('/@Digger', liveApi({ 'GET /profiles/Digger': ok({ ...PUBLIC, badges }) }), { paint: true });
  const { document } = p;
  assert.equal(document.querySelector('h1').textContent, '@Digger');
  assert.equal(document.querySelector('#app img'), null);
  const marks = document.querySelectorAll('.profile-name-row .profile-marks svg');
  assert.equal(marks.length, 2);
  for (const mark of marks) assert.equal(mark.getAttribute('viewBox'), '0 0 7 7');
  assert.deepEqual([...document.querySelectorAll('.profile-badges strong')].map(el => el.textContent),
    ['Partner', 'Contributor', 'Developer', 'Verified creator', 'Early adopter']);
  assert.match(p.text(), /Official Cinnabar creator partner/);
  assert.equal(document.querySelectorAll('.profile-badges svg[aria-hidden="true"][shape-rendering="crispEdges"]').length, 5);
  const face = document.querySelector('canvas.profile-avatar[aria-hidden="true"]');
  assert.equal(face.getAttribute('width'), '16');
  assert.equal(face.getAttribute('height'), '16');
  const pixels = p.painted.get(face);
  assert.ok(new Set(pixels.map(([color]) => color)).size >= 6);
  assert.ok(pixels.some(([color]) => color === 'rgb(51,102,153)'), 'uses the profile theme');
  assert.ok(pixels.every(([, x, y, w, h]) => x >= 0 && y >= 0 && x + w <= 16 && y + h <= 16));
  const first = pixels.slice();
  document.querySelector('.profile').paint();
  assert.deepEqual(p.painted.get(face), first);
  const other = await page('/@Miner', liveApi({ 'GET /profiles/Miner': ok({ ...PUBLIC, handle: 'Miner', badges: [] }) }), { paint: true });
  assert.equal(other.document.querySelector('.profile-marks'), null);
  assert.notDeepEqual(other.painted.get(other.document.querySelector('.profile-avatar')), first);
});

test('the stage turns, focuses one item and stops spinning on manual input, reduced motion or removal', async () => {
  const profile = { ...PUBLIC, character: { head: ITEMS[0].id, back: ITEMS[1].id } };
  const p = await page('/@Digger', liveApi({ 'GET /profiles/Digger': ok(profile) }));
  const { window, document } = p;
  const canvas = document.querySelector('.profile-stage-canvas');
  const spin = p.button('Spin'), yaw = () => p.rendered.at(-1)[1];
  const frame = async now => {
    const [id, callback] = p.frames.entries().next().value;
    p.frames.delete(id);
    callback(now);
    await settle();
  };
  await p.click('Front');
  assert.equal(yaw(), 205);
  await p.click('Back');
  assert.equal(yaw(), 25);
  await p.click('Spin');
  assert.equal(spin.getAttribute('aria-pressed'), 'true');
  await frame(0); await frame(100);
  assert.ok(yaw() > 25 && yaw() < 40);
  window.CinnabarCosmeticViewer.yawFor = items => items.length === 1 && items[0].id === ITEMS[1].id ? 74 : 32;
  await p.click('Fixture cape');
  assert.equal(yaw(), 74);
  assert.equal(p.button('Fixture cape').getAttribute('aria-pressed'), 'true');
  assert.match(p.button('Fixture cape').textContent, /Back/);
  assert.equal(spin.getAttribute('aria-pressed'), 'false');
  assert.equal(p.frames.size, 0);
  await p.click('Spin'); await p.click('Front');
  assert.equal(p.frames.size, 0);
  assert.equal(p.button('Fixture cape').getAttribute('aria-pressed'), 'false');
  await p.click('Spin');
  canvas.dispatchEvent(Object.assign(new document.defaultView.Event('keydown'), { key: 'ArrowLeft' }));
  await settle();
  assert.equal(yaw(), 190);
  assert.equal(p.frames.size, 0);
  await p.click('Spin');
  for (const [type, clientX] of [['pointerdown', 10], ['pointermove', 35], ['pointerup', 35]]) {
    canvas.dispatchEvent(Object.assign(new document.defaultView.Event(type), { clientX }));
  }
  await settle();
  assert.equal(yaw(), 210);
  assert.equal(p.frames.size, 0);
  await p.click('Spin'); await p.click('Spin');
  assert.equal(p.frames.size, 0);
  await p.click('Spin');
  p.motion.matches = true;
  await frame(200);
  assert.equal(p.frames.size, 0);
  await p.click('Spin');
  assert.equal(p.frames.size, 0);
  p.motion.matches = false;
  await p.click('Spin');
  canvas.remove();
  await frame(300);
  assert.equal(spin.getAttribute('aria-pressed'), 'false');
  assert.equal(p.frames.size, 0);
});

test('public and owner links use the saved handle and clipboard failures expose a selectable URL', async () => {
  const url = 'https://cinnabar.gg/@Digger';
  const answers = { 'GET /profiles/digger': ok(PUBLIC), 'GET /me/profile': ok({ ...MINE, public: PUBLIC }) };
  for (const route of ['/@digger', '/profile/']) {
    const p = await page(route, liveApi(answers, OWNER)), copied = [];
    const link = p.document.querySelector('.profile-actions a');
    assert.equal(link.getAttribute('href'), route === '/profile/' ? '/@Digger' : '/profile/');
    assert.equal(link.textContent, route === '/profile/' ? 'View public profile' : 'Edit your profile');
    let reset;
    p.window.setTimeout = callback => { reset = callback; };
    p.window.clearTimeout = () => {};
    p.window.navigator = { clipboard: { writeText: async value => copied.push(value) } };
    await p.click('Copy link');
    assert.deepEqual(copied, [url]);
    assert.ok(p.button('Copied'));
    assert.match(p.document.querySelector('#feedback').textContent, /link copied/i);
    reset();
    p.window.navigator = {};
    await p.click('Copy link');
    assert.equal(p.document.querySelector('.profile-url').hidden, false);
    assert.equal(p.document.querySelector('.profile-url').textContent, url);
    assert.ok(p.document.querySelector('#feedback').textContent.includes(url));
  }
  const other = await page('/@digger', liveApi(answers, { ...OWNER, id: 'visitor' }));
  assert.equal(other.document.querySelector('.profile-actions a').textContent, 'Your profile');
  assert.equal(other.document.querySelector('.profile-footer button').textContent, 'Report profile');
});

test('profile styles contain no gradients', () => {
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'profile.css'), 'utf8'), /gradient\(/i);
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
  assert.equal(p.button('Copy link'), undefined);
  assert.equal(p.document.querySelector('legend .profile-count').textContent, '0 of 2');
  assert.equal(p.button('Delete profile'), undefined);
  const banner = p.document.querySelector('.profile-banner');
  const bio = p.document.querySelector('#profile-bio'); bio.value = 'Hello';
  await p.set('#profile-bio', false, 'input');
  assert.ok(banner.isConnected, 'typing does not redraw the entire profile');
  await p.set('input[value="waves"]', true); await p.set('input[value="moss"]', true);
  await p.set('input[value="fixture:hat"]', true); await p.set('input[value="fixture:mask"]', true);
  assert.equal(p.document.querySelector('legend .profile-count').textContent, '2 of 2');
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
  assert.equal(p.document.querySelector('aside#preview-note').hidden, false);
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

test('malformed public addresses never open the owner editor', async () => {
  for (const path of ['/@x', '/@bad-name', '/%40bad%2Fname', '/@bad%']) {
    const api = liveApi({}, OWNER), p = await page(path, api);
    assert.match(p.text(), /No public profile/);
    assert.deepEqual(api.calls, []);
  }
});

test('the HTTP adapter preserves profile bodies, CSRF and only the API report cursor', async () => {
  const { createHttpApi } = require('../marketplace-http.js');
  const calls = [], cursor = 'open.1234.6.9999';
  let link = '</v1/staff/profiles/reports?after=' + cursor + '>; rel="next"';
  const api = createHttpApi('https://api.test/v1', async (url, init) => {
    calls.push({ url, ...init });
    const data = url.endsWith('/me') ? { account: OWNER, csrf: 'session' } : url.includes('/staff/') ? [{ id: 6 }] : MINE;
    return Response.json(data, { headers: { Link: link } });
  });
  await api.request('GET', '/me');
  assert.deepEqual(await api.request('POST', '/me/profile/username', { username: 'Digger' }), ok(MINE));
  assert.equal(calls[1].headers['X-Cinnabar-CSRF'], 'session');
  assert.equal(calls[1].credentials, 'include');
  assert.equal(calls[1].url, 'https://api.test/v1/me/profile/username');
  const path = '/staff/profiles/reports';
  assert.deepEqual(await api.request('GET', path), { ...ok([{ id: 6 }]), next: cursor });
  link = '<https://other.invalid/v1/staff/profiles/reports?after=x>; rel="next"';
  assert.equal((await api.request('GET', path)).next, undefined);
});

test('a staff block overrides publish confirmation and does not disclose staff notes', async () => {
  const blocked = { ...MINE, hidden_reason: 'Contact staff.', staff_note: 'Internal evidence', profile: { ...MINE.profile, published: true } };
  const p = await page('/profile/', liveApi({ 'GET /me/profile': ok(MINE), 'POST /me/profile': ok(blocked) }, OWNER));
  await p.click('Publish profile');
  assert.match(p.text(), /Contact staff/);
  assert.doesNotMatch(p.document.body.textContent, /Internal evidence|Your profile is public/);
});

test('the privacy control can hide an implicit page even with an invalid draft', async () => {
  const implicit = { ...MINE, public: PUBLIC, profile: { ...MINE.profile, visible: [], published: true } };
  const api = liveApi({ 'GET /me/profile': ok(implicit), 'POST /me/profile': ok(MINE) }, OWNER);
  const p = await page('/profile/', api);
  p.document.querySelector('#profile-bio').value = 'x'.repeat(161);
  await p.set('#profile-bio', false, 'input');
  await p.click('Unpublish');
  assert.deepEqual(plain(api.calls.at(-1)[2]), { ...implicit.profile, published: false });
  assert.equal(p.document.querySelector('#profile-bio').value, 'x'.repeat(161));
  assert.match(p.text(), /private/);
});

test('a rename keeps pending edits and unavailable items can be removed from a full showcase', async () => {
  const mine = { ...MINE, profile: { ...MINE.profile, showcase: ['withdrawn', ITEMS[0].id] } };
  const api = liveApi({ 'GET /me/profile': ok(mine), 'POST /me/profile/username': ok({ ...mine, handle: 'NewName' }) }, OWNER);
  const p = await page('/profile/', api);
  p.document.querySelector('#profile-bio').value = 'Draft';
  await p.set('#profile-bio', false, 'input');
  p.document.querySelector('#profile-handle').value = 'NewName';
  await p.submit(p.document.querySelector('form'));
  assert.match(p.text(), /@NewName/);
  assert.equal(p.document.querySelector('#profile-bio').value, 'Draft');
  await p.set('input[value="withdrawn"]', false);
  assert.equal(p.document.querySelector('input[value="fixture:cape"]').disabled, false);
});

test('the preview follows renamed accounts and keeps the audit note private', async () => {
  const p = await page('/profile/'), storage = p.window.localStorage;
  const api = p.window.CinnabarProfileMock.withProfiles(Mock.createMockApi(storage), storage);
  const sign = id => api.request('POST', '/auth/preview', { id });
  const id = '2535400000000102';
  await sign(id);
  const rename = await api.request('POST', '/me/profile/username', { username: 'NewName' });
  assert.equal(rename.status, 200);
  assert.ok(rename.body.handle_change_at);
  assert.equal((await api.request('GET', '/profiles/BlockSmith42')).status, 404);
  assert.equal((await api.request('GET', '/profiles/newname')).body.id, id);
  await sign('2535400000000201');
  assert.equal((await api.request('POST', '/me/profile/username', { username: 'BlockSmith42' })).status, 409);
  await api.request('POST', '/staff/profiles/hide', { id, hidden: true, reason: 'Internal', player_reason: 'Please edit your bio.' });
  await sign(id);
  const mine = (await api.request('GET', '/me/profile')).body;
  assert.equal(mine.hidden_reason, 'Please edit your bio.');
  assert.equal(mine.public, null);
  assert.doesNotMatch(JSON.stringify(mine), /Internal/);
});

test('a missing canvas or failed viewer leaves readable item names and keyboard rotation works', async () => {
  const p = await page('/@Digger', liveApi({ 'GET /profiles/Digger': ok(PUBLIC) }));
  const canvas = p.document.querySelector('.profile-stage-canvas');
  const key = new p.document.defaultView.Event('keydown', { cancelable: true });
  key.key = 'ArrowRight';
  canvas.dispatchEvent(key);
  await settle();
  assert.ok(key.defaultPrevented);
  assert.equal(p.rendered.at(-1)[1], 15);
  const article = p.window.CinnabarProfileView.profileView(PUBLIC, {
    items: new Map(ITEMS.map(item => [item.id, item])), viewer: { render: async () => { throw new Error('context lost'); } },
  });
  await settle();
  assert.match(article.textContent, /Fixture hat/);
  assert.match(article.textContent, /Fixture cape/);
  assert.equal(article.querySelector('.profile-controls').hidden, true);
  assert.equal(article.querySelector('.profile-wearing-list button'), null);
  assert.ok([...article.querySelectorAll('.profile-stage canvas, .profile-showcase canvas')].every(el => el.hidden));
});

test('the viewer rejects unsafe assets before fetching and releases shared resources once', async () => {
  const events = [], requests = [];
  const gl = new Proxy({ getProgramParameter: () => true, isContextLost: () => false }, {
    get(target, prop) { return target[prop] || (() => { events.push(prop); return {}; }); },
  });
  const target = { width: 240, height: 200, isConnected: true, getContext: () => ({ clearRect() {}, drawImage() {} }) };
  const canvas = { getContext: () => gl, addEventListener() {} };
  const geometry = { 'minecraft:geometry': [{ bones: [{ name: 'hat', cubes: [{ origin: [0, 0, 0], size: [1, 1, 1], uv: [0, 0] }] }] }] };
  const context = vm.createContext({ document: { createElement: () => canvas }, window: { CinnabarContent: require('../marketplace-content.js') },
    URL, AbortController, AbortSignal, createImageBitmap: async () => ({ close() { events.push('close'); } }),
    fetch: async (url, options) => { requests.push([url, options]); return Response.json(geometry); } });
  vm.runInContext(fs.readFileSync(path.join(root, 'cosmetic-viewer.js'), 'utf8'), context);
  const create = () => context.window.CinnabarCosmeticViewer.createViewer('https://api.test/v1');
  const viewer = create(), geometryPath = '/v1/cosmetics/assets/' + 'a'.repeat(64);
  const render = url => viewer.render(target, [{ id: url, assets: { geometry: { url: geometryPath }, texture: { url } } }], 0);
  for (const url of ['javascript:alert(1)', 'data:text/html,test', '//other.test/img', 'https://user:pass@test/img', '/v1/me']) {
    await assert.rejects(render(url), /Invalid cosmetic asset/);
  }
  assert.equal(requests.length, 0);
  await render('https://images.test/texture');
  await render('https://images.test/texture');
  assert.equal(requests.length, 2);
  assert.equal(requests[0][0], 'https://api.test' + geometryPath);
  assert.ok(requests.every(([, options]) => options.credentials === 'omit' && options.redirect === 'error'));
  viewer.dispose(); viewer.dispose();
  assert.ok(requests[0][1].signal.aborted);
  for (const name of ['deleteProgram', 'deleteTexture', 'deleteBuffer', 'close', 'createBuffer']) assert.equal(events.filter(e => e === name).length, 1, name);
  assert.equal(events.filter(e => e === 'deleteShader').length, 2);
  gl.getProgramParameter = () => false;
  assert.equal(create(), null);
  canvas.getContext = () => null;
  assert.equal(create(), null);
});

test('preview moderation redacts self-reports and paginates without duplicating resolved reports', async () => {
  const p = await page('/profile/'), storage = p.window.localStorage;
  const target = '2535400000000201', id = '2535400000000102';
  const reports = Array.from({ length: 201 }, (_, i) => ({ id: i + 1, account_id: i ? id : target, status: 'open',
    at: 201 - i, reporter: id, resolution: 'Private', handle: 'OldName', bio: 'Old bio' }));
  storage.setItem('cinnabar.profiles.preview.v1', JSON.stringify({ profiles: {}, hidden: {}, reports }));
  const api = p.window.CinnabarProfileMock.withProfiles(Mock.createMockApi(storage), storage);
  await api.request('POST', '/auth/preview', { id: target });
  const path = '/staff/profiles/reports', first = await api.request('GET', path);
  assert.equal(first.body.length, 200);
  assert.equal(first.body[0].reporter_name, null);
  assert.equal(first.body[0].resolution, '');
  const resolve = n => api.request('POST', path + '/' + n + '/resolve', { note: 'Reviewed' });
  assert.equal((await resolve(1)).status, 403);
  assert.equal((await resolve(2)).status, 200);
  assert.equal((await resolve(2)).status, 409);
  const last = await api.request('GET', path + '?after=' + first.next);
  assert.deepEqual(plain(last.body.map(r => r.id)), [201]);
  assert.equal((await api.request('GET', path + '?after=broken')).status, 400);
});

test('preview hides require a recent sign-in, with staff-only notes and a safe default for the target', async () => {
  let time = 100;
  const p = await page('/profile/'), storage = p.window.localStorage;
  const api = p.window.CinnabarProfileMock.withProfiles(Mock.createMockApi(storage, () => time), storage);
  const sign = id => api.request('POST', '/auth/preview', { id });
  const id = '2535400000000201', admin = '2535400000000301';
  const hide = () => api.request('POST', '/staff/profiles/hide', { id, hidden: true, reason: 'Internal only' });
  await sign(admin);
  time += 600000;
  assert.equal((await hide()).status, 401);
  await sign(admin);
  assert.equal((await hide()).status, 200);
  assert.equal((await api.request('GET', '/staff/audit')).body[0].note, 'Internal only');
  await sign(id);
  assert.equal((await api.request('GET', '/staff/audit')).body[0].note, '');
  assert.match((await api.request('GET', '/me/profile')).body.hidden_reason, /Contact staff/);
  api.reset();
  await sign(id);
  assert.equal((await api.request('GET', '/me/profile')).body.hidden_reason, null);
});

test('preview rejects malformed edits and retains only distinct report evidence until deletion', async () => {
  const p = await page('/profile/'), storage = p.window.localStorage;
  const api = p.window.CinnabarProfileMock.withProfiles(Mock.createMockApi(storage), storage);
  const sign = id => api.request('POST', '/auth/preview', { id });
  const id = '2535400000000102', report = details => api.request('POST', '/profiles/BlockSmith42/reports', { reason: 'spam', details });
  await sign('2535400000000101');
  for (const bio of ['\u2800', '\u200b', 'a\nb', 'x'.repeat(161)]) {
    assert.equal((await api.request('POST', '/me/profile', { ...MINE.profile, bio })).status, 400);
  }
  await report('one'); await report('one'); await report('two');
  await sign(id);
  await api.request('POST', '/me/profile/delete');
  assert.equal((await api.request('GET', '/profiles/BlockSmith42')).status, 404);
  await sign('2535400000000201');
  const reports = async () => (await api.request('GET', '/staff/profiles/reports')).body;
  assert.equal((await reports()).length, 2);
  await api.request('POST', '/staff/profiles/reports/1/resolve', { note: 'Done' });
  assert.equal((await reports()).length, 1);
});
