const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { parseHTML } = require('linkedom');
const M = require('../marketplace-core.js');
const Mock = require('../marketplace-mock.js');
const root = path.join(__dirname, '..');

/** Settle the controller's short chain of asynchronous API requests. */
async function settle() { for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve)); }

/** A live API stand-in whose signed-in account and answers a test can change. */
function liveApi(role, answers = {}) {
  const api = { backend: 'http', calls: [], signIns: 0, signIn: () => { api.signIns++; }, answers,
    account: role && { id: 'account-1', username: 'StaffName', email: 'staff@example.test', role, suspended: false },
    request: async (method, path, body) => {
      api.calls.push({ method, path, body });
      if (path === '/me') return { status: 200, body: { account: structuredClone(api.account), library: [] } };
      if (path === '/auth/signout') { api.account = null; return { status: 200, body: {} }; }
      return answers[method + ' ' + path] || { status: 200, body: [] };
    } };
  return api;
}

/** Run the real page and controller, over the preview's API unless `http` is given. */
async function page({ http, hash = '', search = '', session = new Map(), memory = new Map() } = {}) {
  const { window, document } = parseHTML(fs.readFileSync(path.join(root, 'dist/dashboard/index.html'), 'utf8'));
  const store = map => ({ getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) });
  const location = { hash, search, pathname: '/dashboard/', href: 'https://site.test/dashboard/' + search + hash };
  Object.defineProperty(document, 'activeElement', { value: document.body, writable: true });
  window.HTMLElement.prototype.focus = function () { if (this.isConnected) document.activeElement = this; };
  Object.defineProperty(window.HTMLSelectElement.prototype, 'value', { configurable: true,
    get() { return [...this.querySelectorAll('option')].find(option => option.hasAttribute('selected'))?.value || this.querySelector('option')?.value || ''; },
    set(value) { this.querySelectorAll('option').forEach(option => value === option.value ? option.setAttribute('selected', '') : option.removeAttribute('selected')); } });
  const listeners = {}, replaced = [];
  const context = vm.createContext({ document, location, URLSearchParams, Date, window: { CinnabarMarket: M, CinnabarMarketMock: Mock,
    CinnabarMarketHttp: { createHttpApi: () => http }, CINNABAR_DOWNLOADS: { marketplace: { backend: http ? 'http' : 'mock', api_url: 'https://api.invalid/v1' } },
    localStorage: store(memory), sessionStorage: store(session), fetch() {}, location, history: { replaceState: (...args) => replaced.push(args[2]) },
    addEventListener: (name, fn) => { listeners[name] = fn; } } });
  for (const script of ['marketplace-page.js', 'dashboard.js']) vm.runInContext(fs.readFileSync(path.join(root, script), 'utf8'), context);
  await settle();
  const p = { window, document, memory, session, replaced, text: () => document.getElementById('app').textContent,
    tab: () => document.querySelector('.dashboard-link'),
    button: label => [...document.querySelectorAll('button')].find(item => item.textContent.startsWith(label)),
    row: name => [...document.querySelectorAll('tbody tr')].find(item => item.textContent.includes(name)),
    async click(element) { assert.ok(element, 'control exists'); element.dispatchEvent(new window.Event('click', { bubbles: true })); await settle(); },
    async route(next) { location.hash = next; listeners.hashchange(); await settle(); },
    async role(value) { const select = document.querySelector('#role-choice'); select.value = value; select.dispatchEvent(new window.Event('change')); },
    async save(name, reason) {
      if (name !== null) document.querySelector('#role-name').value = name;
      document.querySelector('#role-reason').value = reason;
      document.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); await settle();
    },
    async visible(hidden) {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
      document.dispatchEvent(new window.Event('visibilitychange')); await settle();
    } };
  return p;
}

test('the dashboard has its own login and asks for nothing else until someone signs in', async () => {
  const http = liveApi(null);
  const p = await page({ http });
  assert.match(p.text(), /Staff sign-in/);
  assert.equal(p.document.getElementById('navigation').hidden, true);
  assert.equal(p.tab().hidden, true);
  await p.click(p.button('Sign in with Google'));
  assert.equal(http.signIns, 1);
  assert.deepEqual(http.calls.map(call => call.path), ['/me']);
});

test('players, moderators and suspended admins get no roster, tabs or header link', async () => {
  for (const [role, suspended] of [['player', false], ['moderator', false], ['admin', true]]) {
    const http = liveApi(role);
    http.account.suspended = suspended;
    const p = await page({ http, memory: new Map([['cinnabar.dashboard', '1']]) });
    assert.match(p.text(), /No access.*staff@example\.test/);
    assert.equal(p.document.getElementById('navigation').hidden, true);
    assert.equal(p.tab().hidden, true);
    assert.equal(p.memory.has('cinnabar.dashboard'), false);
    assert.deepEqual(http.calls.map(call => call.path), ['/me']);
    await p.click(p.button('Use another account'));
    assert.match(p.text(), /Staff sign-in/);
  }
});

test('the roster shows gamertags, never asks contributors to link and falls back to an ID only without a name', async () => {
  const person = extra => ({ account_id: null, username: null, xuid: null, gamertag: null, contributor_id: null, role: null, ...extra });
  const http = liveApi('owner', { 'GET /staff/roles': { status: 200, body: [
    person({ xuid: '501', gamertag: 'Copper Fern', contributor_id: 1 }), person({ xuid: '502', contributor_id: 2 }),
    person({ account_id: 'a', username: 'NoXbox', role: 'admin' }),
    person({ account_id: 'b', username: 'SiteName', xuid: '503', gamertag: 'Game Name', role: 'owner', contributor_id: 3 })] } });
  const p = await page({ http });
  assert.equal(p.tab().hidden, false);
  assert.equal(p.memory.get('cinnabar.dashboard'), '1');
  assert.deepEqual([...p.document.querySelectorAll('tbody strong')].map(name => name.textContent), ['Game Name', 'NoXbox', 'Copper Fern', 'Gamertag unavailable']);
  assert.doesNotMatch(p.row('Copper Fern').textContent, /501|link|await/i);
  assert.match(p.row('Gamertag unavailable').textContent, /Xbox ID 502/);
  assert.match(p.row('NoXbox').textContent, /no Xbox linked/);
  assert.match(p.row('Game Name').textContent, /SiteName.*Owner.*Contributor/);
});

test('owners add a contributor by gamertag and an admin by username, and remove each on its own', async () => {
  const p = await page();
  await p.click(p.button('OreKeeper'));
  assert.match(p.document.querySelector('form').textContent, /Xbox gamertag/);
  await p.save('Nobody', 'Try');
  assert.match(p.document.querySelector('form .error').textContent, /Couldn't find that gamertag/);
  await p.save('nethernova', 'Made a model');
  assert.match(p.row('NetherNova').textContent, /Remove Contributor/);
  assert.equal(p.document.getElementById('feedback').textContent, 'NetherNova is now a contributor.');
  await p.save('mossycobble', 'Helped');
  await p.role('admin');
  assert.match(p.document.querySelector('form').textContent, /Cinnabar username/);
  await p.save('MossyCobble', 'Joined staff');
  assert.match(p.row('MossyCobble').textContent, /Admin.*Contributor/);
  await p.click(p.row('MossyCobble').querySelector('[data-focus-key^="remove:contributor"]'));
  await p.save(null, 'Done');
  assert.doesNotMatch(p.row('MossyCobble').textContent, /Contributor/);
  await p.click(p.row('MossyCobble').querySelector('[data-focus-key^="remove:admin"]'));
  await p.save(null, 'Left');
  assert.equal(p.row('MossyCobble'), undefined);
  await p.route('#/history');
  assert.match(p.text(), /Changed role to admin.*Joined staff/);
  assert.match(p.text(), /Added contributor.*NetherNova.*Made a model/);
});

test('admins manage contributors but are offered no control over admins', async () => {
  const p = await page();
  await p.click(p.button('RedstoneRook'));
  assert.equal(p.document.querySelector('#role-choice'), null);
  assert.equal(p.document.querySelector('[data-focus-key^="remove:admin"]'), null);
  await p.save('NetherNova', 'Made a model');
  assert.ok(p.row('NetherNova'));
});

test('an old sign-in offers a new one and brings the form back once', async () => {
  const http = liveApi('owner', { 'POST /staff/people/role': { status: 401, body: { error: 'Sign in again.' } } });
  const p = await page({ http });
  await p.role('admin');
  await p.save('NewAdmin', 'Trusted');
  await p.click(p.button('Sign in again'));
  assert.equal(http.signIns, 1);
  const back = await page({ http, session: p.session });
  assert.deepEqual(['#role-choice', '#role-name', '#role-reason'].map(id => back.document.querySelector(id).value), ['admin', 'NewAdmin', 'Trusted']);
  assert.equal(p.session.size, 0);
});

test('returning to the tab keeps a half-filled form but clears the roster once access is gone', async () => {
  const http = liveApi('admin', { 'GET /staff/roles': { status: 200, body: [{ xuid: '501', gamertag: 'Copper Fern', contributor_id: 1 }] } });
  const p = await page({ http });
  p.document.querySelector('#role-name').value = 'Half typed';
  await p.visible(true);
  await p.visible(false);
  assert.equal(p.document.querySelector('#role-name').value, 'Half typed');
  const request = http.request;
  http.request = async () => { throw new Error('offline'); };
  await p.visible(true);
  await p.visible(false);
  assert.equal(p.document.querySelector('#role-name').value, 'Half typed');
  http.request = request;
  http.account.role = 'player';
  await p.visible(true);
  await p.visible(false);
  assert.doesNotMatch(p.text(), /Copper Fern/);
  assert.match(p.text(), /No access/);
});

test('a role change reports its result after its form is replaced by another tab or a removal', async () => {
  const roster = { 'GET /staff/roles': { status: 200, body: [{ xuid: '501', gamertag: 'Copper Fern', contributor_id: 1 }] } };
  const results = [[{ status: 200, body: { gamertag: 'NetherNova' } }, /NetherNova is now a contributor\./], [{ status: 404, body: { error: 'No player found.' } }, /No player found\./]];
  for (const leave of [p => p.route('#/history'), p => p.click(p.button('Remove Contributor'))]) for (const [answer, message] of results) {
    const http = liveApi('owner', roster), request = http.request;
    let finish;
    http.request = (method, ...rest) => method === 'POST' ? new Promise(resolve => { finish = () => resolve(answer); }) : request(method, ...rest);
    const p = await page({ http });
    await p.save('NetherNova', 'Helps with testing');
    await leave(p);
    finish();
    await settle();
    assert.match(p.document.body.textContent, message);
  }
});

test('names and reasons are shown as text, and failures can be retried', async () => {
  const markup = '<img src=x onerror=alert(1)>';
  const entry = { at: 1, actor_name: markup, action: 'added contributor', target: '501', target_name: markup, note: markup };
  const http = liveApi('owner', { 'GET /staff/roles/audit': { status: 200, body: [entry] }, 'GET /staff/roles': { status: 503, body: { error: 'Down.' } } });
  const p = await page({ http, hash: '#/history' });
  assert.equal(p.document.querySelector('#app img'), null);
  assert.equal([...p.document.querySelectorAll('tbody td')][3].textContent, markup);
  await p.route('#/');
  assert.match(p.text(), /could not load.*Down\./);
  http.answers['GET /staff/roles'] = { status: 200, body: [] };
  await p.click(p.button('Try again'));
  assert.ok(p.document.querySelector('#role-name'));
});

test('sign-in errors use only our own words', async () => {
  const p = await page({ http: liveApi(null), search: '?signin_error=<b>x</b>' });
  assert.equal(p.document.getElementById('feedback').textContent, 'Sign-in could not finish. Please retry.');
  assert.deepEqual(p.replaced, ['/dashboard/']);
});
