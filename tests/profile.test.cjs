const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { chromium } = require('playwright-core');
const { parseHTML } = require('linkedom');
const M = require('../marketplace-core.js');
const Mock = require('../marketplace-mock.js');
const { createHttpApi } = require('../marketplace-http.js');
const sharp = require('sharp');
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
async function page(pathname, http, { catalog = true, paint = false, loadSkin } = {}) {
  const { window, document } = parseHTML(fs.readFileSync(path.join(root, 'dist/profile/index.html'), 'utf8'));
  window.HTMLElement.prototype.focus = () => {};
  const painted = new Map(), crops = [], frames = new Map(), motion = { matches: false };
  let nextFrame = 0;
  window.HTMLCanvasElement.prototype.getContext = function () {
    if (!paint) return null;
    const canvas = this;
    const pixels = [];
    painted.set(canvas, pixels);
    let source, draw;
    return { fillRect(...rect) { pixels.push([this.fillStyle, ...rect]); },
      drawImage(bitmap, ...args) {
        // Keep recording the portrait after removal to catch late draws from an async load.
        if (canvas.isConnected || canvas.classList.contains('profile-avatar')) crops.push([this.imageSmoothingEnabled, ...args]);
        source = bitmap;
        draw = args;
      },
      getImageData(x, y, width, height) {
        // The legacy hat probe reads from a scratch canvas after an unscaled atlas draw.
        assert.equal(draw.length, 2);
        const [dx, dy] = draw;
        const { pixels, width: stride } = source;
        return { data: Buffer.concat(Array.from({ length: height }, (_, row) => {
          const start = ((y - dy + row) * stride + x - dx) * 4;
          return pixels.subarray(start, start + width * 4);
        })) };
      } };
  };
  Object.defineProperty(window.HTMLSelectElement.prototype, 'value', { configurable: true, get() { return this.querySelector('option').getAttribute('value'); } });
  const memory = new Map(), rendered = [];
  const location = { pathname, search: '', href: 'https://site.test' + pathname };
  const context = vm.createContext({ document, location, URL, URLSearchParams, Date, structuredClone, AbortSignal, Uint8Array, Blob,
    createImageBitmap: async () => ({ width: 64, height: 64, close() {} }), window: {
    matchMedia: () => motion, requestAnimationFrame(callback) { frames.set(++nextFrame, callback); return nextFrame; },
    cancelAnimationFrame: id => frames.delete(id), addEventListener() {}, CinnabarMarket: M, CinnabarMarketMock: Mock, document,
    CinnabarMarketHttp: { createHttpApi: () => http }, CINNABAR_DOWNLOADS: { marketplace: { backend: http ? 'http' : 'mock', api_url: 'https://api.invalid/v1' } },
    CinnabarMarketplace: null, location, getComputedStyle: () => ({ getPropertyValue: () => '#336699' }), history: { replaceState() {} },
    localStorage: { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value), removeItem: key => memory.delete(key) },
    fetch: async url => { assert.equal(url, 'https://api.invalid/v1/cosmetics/catalog'); if (!catalog) throw new Error('offline'); return { ok: true, json: async () => ({ items: ITEMS }) }; },
  } });
  vm.runInContext(fs.readFileSync(path.join(root, 'cosmetic-viewer.js'), 'utf8'), context);
  const viewer = context.window.CinnabarCosmeticViewer;
  if (loadSkin) viewer.createSkinLoader = () => loadSkin;
  viewer.yawFor = () => 0;
  viewer.createViewer = () => ({ render: async (_, items, yaw, options) => {
    rendered.push([items.map(item => item.id), yaw, !!options?.player, options?.skin]);
  } });
  for (const script of ['marketplace-page.js', 'profile-mock.js', 'profile-view.js', 'profile.js']) vm.runInContext(fs.readFileSync(path.join(root, script), 'utf8'), context);
  await settle();
  const p = { document, rendered, painted, crops, frames, motion, window: context.window, text: () => document.getElementById('app').textContent,
    button: label => [...document.querySelectorAll('button')].find(item => item.textContent.startsWith(label)),
    async click(label) { const found = p.button(label); assert.ok(found, label + ' exists'); found.dispatchEvent(new window.Event('click', { bubbles: true })); await settle(); },
    async submit(form) { form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); await settle(); },
    async upload(bytes, type = 'image/png') {
      const file = document.querySelector('#profile-skin');
      file.files = [new File([bytes], 'skin.png', { type })];
      file.dispatchEvent(new window.Event('change'));
      await settle();
    },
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

/** Generate real PNGs without shipping a player's skin. */
const png = (width = 64, height = 64) => sharp({ create: { width, height, channels: 4, background: '#993324' } }).png().toBuffer();

test('a skin alone adds a front-facing stage and upgrades the painted avatar after the bitmap arrives', async () => {
  const skin = { url: '/v1/profiles/skins/' + 'f'.repeat(64), slim: true };
  const profile = { ...PUBLIC, character: {}, showcase: [], skin };
  const ready = Promise.withResolvers();
  const p = await page('/@Digger', liveApi({ 'GET /profiles/Digger': ok(profile) }), { paint: true, catalog: false, loadSkin: () => ready.promise });
  const avatar = p.document.querySelector('.profile-avatar');
  assert.ok(p.painted.get(avatar).length > 0);
  assert.ok(p.document.querySelector('.profile-stage-canvas'));
  assert.equal(p.document.querySelector('.profile-wearing-list'), null);
  assert.deepEqual(plain(p.rendered), [[[], 205, true, skin]]);
  let closed = 0;
  ready.resolve({ width: 128, height: 128, close() { closed++; } });
  await settle();
  assert.equal(closed, 1);
  assert.deepEqual(p.crops, [[false, 16, 16, 16, 16, 8, 8, 112, 112], [false, 80, 16, 16, 16, 0, 0, 128, 128]]);
  assert.equal(p.document.querySelector('#app img'), null);
  await p.click('Back');
  assert.deepEqual(plain(p.rendered.at(-1)), [[], 25, true, skin]);
  p.document.querySelector('.profile').paint();
  avatar.remove();
  await settle();
  assert.equal(p.crops.length, 2);
  assert.equal(closed, 2);
});

test('the editor rejects invalid files locally and sends a raw PNG and a JSON deletion with CSRF', async () => {
  const calls = [], bytes = await png();
  const skin = { url: '/v1/me/profile/skin/' + 'a'.repeat(64), source: 'upload', slim: true };
  const api = createHttpApi('https://api.test/v1', async (url, init) => {
    if (init.method === 'POST') calls.push([url, init]);
    if (url.endsWith('/me')) return Response.json({ account: OWNER, csrf: 'token' });
    return Response.json({ ...MINE, skin: url.includes('/skin?') ? skin : null });
  });
  const p = await page('/profile/', api, { loadSkin: async () => { throw new Error('offline'); } });
  const input = p.document.querySelector('input[type=file]');
  assert.equal(input.getAttribute('accept'), 'image/png');
  for (const [file, expected] of [[Buffer.from('not a png'), /PNG/], [new Uint8Array(65537), /64 KiB/], [await png(32, 64), /64×64/]]) {
    await p.upload(file);
    assert.match(p.document.querySelector('.profile-skin .error').textContent, expected);
  }
  assert.equal(calls.length, 0);
  p.document.querySelector('#profile-bio').value = 'Unsaved';
  await p.set('#profile-bio', false, 'input');
  await p.set('#profile-slim', true);
  await p.upload(bytes);
  assert.equal(calls[0][0], 'https://api.test/v1/me/profile/skin?slim=true');
  assert.equal(calls[0][1].headers['Content-Type'], 'image/png');
  assert.deepEqual(Buffer.from(calls[0][1].body), bytes);
  assert.match(p.text(), /Uploaded on website/);
  assert.deepEqual(p.rendered.at(-1)[3], skin);
  await p.set('input[value="character"]', false);
  assert.equal(p.document.querySelector('.profile-stage'), null);
  await p.set('input[value="character"]', true);
  await p.click('Remove skin');
  assert.equal(calls[1][0], 'https://api.test/v1/me/profile/skin/delete');
  assert.equal(calls[1][1].headers['Content-Type'], 'application/json');
  assert.equal(calls[1][1].body, '{}');
  for (const [, request] of calls) {
    assert.equal(request.credentials, 'include');
    assert.equal(request.headers['X-Cinnabar-CSRF'], 'token');
  }
  assert.equal(p.document.querySelector('#profile-bio').value, 'Unsaved');
  assert.equal(p.document.querySelector('.profile-stage'), null);
  assert.equal(p.button('Remove skin'), undefined);
});

test('mock skin changes persist across visits and respect character visibility', async () => {
  const p = await page('/profile/', null, { paint: true });
  await p.click('BlockSmith42');
  const bytes = await png();
  await p.upload(bytes);
  assert.deepEqual(p.crops, [[false, 8, 8, 8, 8, 8, 8, 112, 112], [false, 40, 8, 8, 8, 0, 0, 128, 128]]);
  const storage = p.window.localStorage;
  const api = p.window.CinnabarProfileMock.withProfiles(Mock.createMockApi(storage), storage);
  const read = async () => (await api.request('GET', '/profiles/BlockSmith42')).body;
  const saved = (await read()).skin;
  assert.deepEqual(Buffer.from(saved.bytes), bytes);
  assert.equal(saved.source, undefined);
  assert.equal(saved.slim, false);
  await api.request('POST', '/me/profile', { ...MINE.profile, published: true, visible: [] });
  assert.equal((await read()).skin, undefined);
  assert.equal((await api.request('GET', '/me/profile')).body.skin.source, 'upload');
  await api.request('POST', '/me/profile/skin', { bytes, slim: false });
  await api.request('POST', '/auth/preview', { id: '2535400000000301' });
  await api.request('POST', '/staff/people/suspend', { id: '2535400000000102', suspended: true, reason: 'Check' });
  await api.request('POST', '/auth/preview', { id: '2535400000000102' });
  assert.equal((await api.request('POST', '/me/profile/skin/delete', {})).status, 200);
  assert.equal((await api.request('GET', '/me/profile')).body.skin, null);
});

test('a pending Character hide blocks uploading until saved without blocking skin removal', async () => {
  const p = await page('/profile/');
  await p.click('BlockSmith42');
  const bytes = await png();
  await p.upload(bytes);
  const storage = p.window.localStorage;
  const read = async path => {
    const api = p.window.CinnabarProfileMock.withProfiles(Mock.createMockApi(storage), storage);
    return (await api.request('GET', path || '/profiles/BlockSmith42')).body;
  };
  const replacement = await png(128, 128);
  const character = 'input[value="character"]';
  const file = () => p.document.querySelector('#profile-skin');
  const bio = p.document.querySelector('#profile-bio');
  bio.value = 'Draft bio';
  await p.set('#profile-bio', false, 'input');
  await p.set(character, false);
  assert.equal(file().disabled, true);
  assert.match(p.document.querySelector('#skin-visibility').textContent, /save/i);
  await p.upload(replacement);
  assert.deepEqual(Buffer.from((await read()).skin.bytes), bytes);
  await p.click('Remove skin');
  assert.equal((await read()).skin, undefined);
  assert.ok(!p.document.querySelector(character).checked);
  assert.equal(p.document.querySelector('#profile-bio').value, 'Draft bio');
  assert.equal(file().disabled, true);
  await p.set(character, true);
  assert.equal(file().disabled, false);
  const viewer = p.window.CinnabarCosmeticViewer;
  const readSkin = viewer.readSkin;
  const decoding = Promise.withResolvers();
  viewer.readSkin = async file => { await decoding.promise; return readSkin(file); };
  await p.upload(replacement);
  await p.set(character, false);
  decoding.resolve();
  await settle();
  viewer.readSkin = readSkin;
  assert.equal((await read()).skin, undefined, 'a file selected just before hiding must stay private too');
  await p.submit(file().closest('form'));
  assert.equal(file().disabled, false);
  await p.upload(replacement);
  assert.equal((await read()).skin, undefined);
  assert.deepEqual(Buffer.from((await read('/me/profile')).skin.bytes), replacement);
});

test('legacy skin portraits skip an opaque RGB hat region and keep real RGBA hats', async () => {
  const base = Buffer.alloc(64 * 32 * 3, 0x99);
  for (let y = 0; y < 16; y++) base.fill(0, (y * 64 + 32) * 3, (y + 1) * 64 * 3);
  const rgb = await sharp(base, { raw: { width: 64, height: 32, channels: 3 } }).png().toBuffer();
  const alpha = Buffer.alloc(64 * 32, 255);
  alpha[0] = 0;
  const withAlpha = () => sharp(rgb).joinChannel(alpha, { raw: { width: 64, height: 32, channels: 1 } }).png().toBuffer();
  const opaqueHat = await withAlpha();
  for (let y = 8; y < 16; y++) alpha.fill(128, y * 64 + 40, y * 64 + 48);
  const translucentHat = await withAlpha();
  for (const [image, hat] of [[rgb, false], [opaqueHat, false], [translucentHat, true]]) {
    const pixels = await sharp(image).ensureAlpha().raw().toBuffer();
    const skin = { url: '/v1/profiles/skins/' + 'a'.repeat(64), slim: false };
    const p = await page('/@Digger', liveApi({ 'GET /profiles/Digger': ok({ ...PUBLIC, skin }) }), { paint: true,
      loadSkin: async () => ({ width: 64, height: 32, pixels, close() {} }) });
    assert.deepEqual(p.crops, [[false, 8, 8, 8, 8, 8, 8, 112, 112], ...(hat ? [[false, 40, 8, 8, 8, 0, 0, 128, 128]] : [])]);
  }
});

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

test('earned roles use the same seven-pixel gems beside the handle and in the badge list', async () => {
  const badges = ['partner', 'contributor', 'developer', 'verified_creator', 'early_adopter'];
  const { document } = await page('/@Digger', liveApi({ 'GET /profiles/Digger': ok({ ...PUBLIC, badges }) }));
  assert.equal(document.querySelector('h1').textContent, '@Digger');
  assert.equal(document.querySelector('#app img'), null);
  const gem = ['...1...', '..121..', '.12111.', '1211111', '.11113.', '..133..', '...3...'];
  const ember = ['...1...', '..131..', '.13332.', '1334332', '.23332.', '..232..', '...2...'];
  const roles = [
    ['Maintainer', 'Maintains Cinnabar', ember, ['FF6254', 'BA1E18', '0E0506', 'E3382C']],
    ['Partner', 'Official Cinnabar creator partner', gem, ['C850E8', 'F5BAFF', '801E9E']],
    ['Contributor', 'Helped build Cinnabar', gem, ['FFC62E', 'FFF6CF', 'B06F0C']],
    ['Verified creator', 'Has a reviewed mod in the marketplace', gem, ['78CA64', 'DAFFD1', '3E762E']],
    ['Early adopter', 'Joined Cinnabar before 2027', gem, ['3CE0E8', 'C8FFFF', '127B8E']],
  ];
  const marks = document.querySelectorAll('.profile-name-row .profile-marks [title]');
  const awards = document.querySelectorAll('.profile-badges li');
  assert.equal(marks.length, roles.length);
  assert.equal(awards.length, roles.length);
  for (const [i, [name, description, grid, colors]] of roles.entries()) {
    assert.equal(marks[i].title, name);
    assert.equal(awards[i].querySelector('strong').textContent, name);
    assert.equal(awards[i].querySelector('span').textContent, description);
    const expected = [...grid.join('')].map(cell => cell === '.' ? '00000000' : colors[cell - 1] + 'FF').join('');
    for (const entry of [marks[i], awards[i]]) {
      const svg = entry.querySelector('svg[aria-hidden="true"][shape-rendering="crispEdges"]');
      assert.equal(svg.getAttribute('viewBox'), '0 0 7 7');
      const pixels = await sharp(Buffer.from(svg.outerHTML)).ensureAlpha().raw().toBuffer();
      assert.deepEqual(pixels, Buffer.from(expected, 'hex'), name);
    }
  }
});

test('marketplace verification and Partner membership each give only their own badge', async () => {
  for (const [key, name] of [['verified_creator', 'Verified creator'], ['partner', 'Partner']]) {
    const profile = { ...PUBLIC, badges: [key] };
    const publicPage = await page('/@Digger', liveApi({ 'GET /profiles/Digger': ok(profile) }));
    const editor = await page('/profile/', liveApi({ 'GET /me/profile': ok({ ...MINE, badges: [key] }) }, OWNER));
    for (const { document } of [publicPage, editor]) {
      assert.deepEqual([...document.querySelectorAll('.profile-marks [title]')].map(mark => mark.title), [name]);
      assert.deepEqual([...document.querySelectorAll('.profile-badges strong')].map(badge => badge.textContent), [name]);
    }
  }
});

test('a painted portrait is stable for the same handle and uses the profile theme', async () => {
  const p = await page('/@Digger', liveApi({ 'GET /profiles/Digger': ok(PUBLIC) }), { paint: true });
  const { document } = p;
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
  const bytes = await png();
  for (const body of [bytes, new Blob([bytes], { type: 'image/png' })]) {
    await api.request('POST', '/me/profile/skin', body);
    assert.equal(calls.at(-1).url, 'https://api.test/v1/me/profile/skin?slim=false');
    assert.equal(calls.at(-1).body, body);
  }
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

test('the viewer maps classic, slim, HD and legacy skin faces and disposes cached textures', async () => {
  const requests = [], meshes = [], textures = new Set(), filters = [];
  let width = 64, height = 64, closed = 0, legacyAlpha = 0;
  const gl = new Proxy({
    getProgramParameter: () => true, isContextLost: () => false,
    createTexture() { const t = {}; textures.add(t); return t; },
    deleteTexture(texture) { assert.ok(textures.delete(texture)); },
    bufferData(_, data) { meshes.push(data); },
    texParameteri(_, key, value) { if (key.endsWith('FILTER')) filters.push(value); },
  }, { get: (target, prop) => target[prop] || (prop === prop.toUpperCase() ? prop : () => ({})) });
  const target = { width: 480, height: 640, isConnected: true, getContext: () => ({ clearRect() {}, drawImage() {} }) };
  const context = vm.createContext({ document: { createElement: () => ({ getContext: type => type === 'webgl' ? gl : {
    drawImage() {}, getImageData: (_, __, w, h) => ({ data: new Uint8Array(w * h * 4).fill(legacyAlpha) }),
  }, addEventListener() {} }) },
    URL, AbortController, AbortSignal, window: { CinnabarContent: require('../marketplace-content.js') },
    createImageBitmap: async () => ({ width, height, close() { closed++; } }),
    fetch: async (url, options) => { requests.push([url, options]); return new Response(null, { status: url.endsWith('missing') ? 404 : 200 }); } });
  vm.runInContext(fs.readFileSync(path.join(root, 'cosmetic-viewer.js'), 'utf8'), context);
  const viewer = context.window.CinnabarCosmeticViewer.createViewer('https://api.test/v1');
  const render = async (url, slim = false) => {
    await viewer.render(target, [], 205, { player: true, skin: { url, slim } });
    return meshes.at(-1);
  };
  const publicPath = '/v1/profiles/skins/' + 'a'.repeat(64), privatePath = '/v1/me/profile/skin/' + 'b'.repeat(64);
  for (const url of ['data:text/html,test', 'blob:test', 'javascript:alert(1)', '//other.test/img', 'https://user:pass@test/img',
    '/v1/me', publicPath.slice(0, -1), privatePath + '?auth', privatePath + '/other']) {
    assert.equal((await render(url)).length, 6 * 36 * 6);
  }
  assert.equal(requests.length, 0);
  /** Texture coordinates at a particular corner of a front-facing triangle. */
  function front(data, x, y, z, u, v) {
    for (let i = 0; i < data.length; i += 18) {
      if (data[i + 2] !== z || data[i + 8] !== z || data[i + 14] !== z) continue;
      for (let j = i; j < i + 18; j += 6) {
        if (data[j] === x && data[j + 1] === y && data[j + 3] === u / 64 && data[j + 4] === v / height) return;
      }
    }
    assert.fail('Missing front UV ' + [u, v] + ' at ' + [x, y, z]);
  }
  const classic = await render(publicPath);
  assert.equal(classic.length, 12 * 36 * 6);
  for (const corner of [[4, 32, -4, 8, 8], [4.5, 32.5, -4.5, 40, 8], [4, 24, -2, 20, 20], [4.25, 24.25, -2.25, 20, 36],
    [8, 24, -2, 44, 20], [-4, 24, -2, 36, 52], [4, 12, -2, 4, 20], [0, 12, -2, 20, 52],
    [8.25, 24.25, -2.25, 44, 36], [-3.75, 24.25, -2.25, 52, 52], [4.25, 12.25, -2.25, 4, 36], [.25, 12.25, -2.25, 4, 52]]) {
    front(classic, ...corner);
  }
  assert.equal(await render(publicPath), classic);
  assert.equal(requests.length, 1);
  assert.deepEqual(filters, ['NEAREST', 'NEAREST']);
  const slim = await render(publicPath, true);
  front(slim, 7, 24, -2, 44, 20);
  front(slim, 4, 24, -2, 47, 20);
  front(slim, -7, 24, -2, 39, 52);
  width = height = 128;
  assert.deepEqual(await render(privatePath), classic);
  width = 64; height = 32;
  const legacy = await render('https://images.test/legacy');
  assert.equal(legacy.length, 7 * 36 * 6);
  front(legacy, 4.5, 32.5, -4.5, 40, 8);
  front(legacy, -4, 24, -2, 48, 20);
  front(legacy, -8, 24, -2, 44, 20);
  front(legacy, 0, 12, -2, 8, 20);
  front(legacy, -4, 12, -2, 4, 20);
  assert.deepEqual(await render('https://images.test/legacy', true), legacy);
  legacyAlpha = 255;
  const opaqueLegacy = await render('https://images.test/opaque-legacy');
  assert.equal(opaqueLegacy.length, 6 * 36 * 6);
  front(opaqueLegacy, 4, 32, -4, 8, 8);
  const missingSkin = { url: 'https://images.test/missing', slim: false };
  await viewer.render(target, [], 0, { player: true, skin: missingSkin });
  assert.equal(meshes.at(-1).length, 6 * 36 * 6);
  // Repeated frames on the same failed skin object reuse the failure without refetching.
  const beforeSpin = requests.length;
  for (let i = 0; i < 5; i++) await viewer.render(target, [], i * 15, { player: true, skin: missingSkin });
  assert.equal(requests.length, beforeSpin);
  // A fresh skin object retries after the previous failure was evicted from the viewer cache.
  await viewer.render(target, [], 0, { player: true, skin: { ...missingSkin } });
  assert.equal(requests.length, beforeSpin + 1);
  assert.equal(requests[0][0], 'https://api.test' + publicPath);
  assert.equal(requests[2][0], 'https://api.test' + privatePath);
  assert.deepEqual(requests.map(([, opts]) => opts.credentials), ['omit', 'omit', 'include', 'omit', 'omit', 'omit', 'omit', 'omit']);
  assert.ok(requests.every(([, opts]) => opts.redirect === 'error' && opts.referrerPolicy === 'no-referrer'));
  assert.equal(closed, 6);
  assert.equal(textures.size, 6);
  viewer.dispose(); viewer.dispose();
  assert.equal(textures.size, 0);
  assert.ok(requests.every(([, opts]) => opts.signal.aborted));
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
  const item = { id: 'https://images.test/texture', assets: { geometry: { url: geometryPath }, texture: { url: 'https://images.test/texture' } } };
  const before = events.filter(e => e === 'drawArrays').length;
  await viewer.render(target, [item], 205, { player: true, skin: { url: 'data:text/html,test' } });
  assert.equal(events.filter(e => e === 'drawArrays').length, before + 2, 'a bad skin still draws the mannequin and cosmetic');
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

test('the 3D viewer composites a translucent visor over the face while rotating', async t => {
  const chrome = process.env.CHROME_BIN || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
  if (!fs.existsSync(chrome) && !process.env.CI) return t.skip('Chrome unavailable for browser checks');
  const browser = await chromium.launch({ executablePath: chrome, args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const tab = await browser.newPage();
  await tab.addScriptTag({ path: path.join(root, 'cosmetic-viewer.js') });
  const colors = await tab.evaluate(async () => {
    const atlas = document.createElement('canvas');
    atlas.width = atlas.height = 64;
    const pixels = atlas.getContext('2d');
    pixels.fillStyle = '#ff0000';
    pixels.fillRect(8, 8, 8, 8);
    const target = document.body.appendChild(document.createElement('canvas'));
    target.width = target.height = 240;
    const viewer = window.CinnabarCosmeticViewer.createViewer(location.href, () => createImageBitmap(atlas, { premultiplyAlpha: 'none' }));
    if (!viewer) throw new Error('WebGL unavailable');
    const pair = [];
    for (const yaw of [180, 205]) {
      pixels.clearRect(40, 8, 8, 8);
      await viewer.render(target, [], yaw, { player: true, skin: { url: 'base' } });
      const sample = () => [...target.getContext('2d').getImageData(120, 54, 1, 1).data];
      const base = sample();
      pixels.fillStyle = 'rgba(0,0,255,0.5)';
      pixels.fillRect(40, 8, 8, 8);
      await viewer.render(target, [], yaw, { player: true, skin: { url: 'visor' } });
      pair.push([base, sample()]);
    }
    viewer.dispose();
    return pair;
  });
  for (const [base, visor] of colors) {
    assert.ok(base[0] > 150 && base[2] === 0 && base[3] === 255, base);
    assert.ok(Math.abs(visor[0] - base[0] / 2) <= 2 && Math.abs(visor[2] - base[0] / 2) <= 2, visor);
    assert.equal(visor[3], 255);
  }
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
