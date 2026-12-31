const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { parseHTML } = require('linkedom');
const M = require('../marketplace-core.js');
const Mock = require('../marketplace-mock.js');
const { createHttpApi } = require('../marketplace-http.js');
const root = path.join(__dirname, '..');
const ID = 'AbCdEf123456';
const CLIP = { id: ID, title: '<b>Triple</b>', owner: null, seconds: 30, width: 1080, height: 1920, bytes: 5, created_at: '2026-12-28T00:00:00.000Z' };
const LIMITS = { limit: 20, max_bytes: 1000, max_seconds: 120 };

/** Settle the page's short chain of asynchronous API requests. */
async function settle() { for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve)); }

/** A live API stand-in with one public clip, for someone signed in as `role` or nobody. */
function liveApi(role, answers = {}) {
  const api = { calls: [], published: [], signIns: 0, signIn: () => { api.signIns++; },
    account: role ? { id: 'account-1', username: 'Player', email: 'player@example.test', role, suspended: false } : null,
    publishClip: async (file, options) => { api.published.push({ file, options }); return answers.publish || { status: 200, body: CLIP }; },
    request: async (method, route, body) => {
      api.calls.push({ method, route, body });
      if (route === '/me') return { status: 200, body: { account: api.account, csrf: 'token' } };
      const fixed = { ['GET /clips/' + ID]: CLIP, 'GET /clips/mine': { clips: [CLIP], ...LIMITS }, 'GET /clips/reports': { reports: [] } };
      return answers[method + ' ' + route] || (method + ' ' + route in fixed ? { status: 200, body: fixed[method + ' ' + route] }
        : method === 'POST' ? { status: 200, body: route.endsWith('/reports') ? { received: true }
          : route.endsWith('/delete') ? { deleted: true } : { removed: true } } : { status: 404, body: { error: 'Missing.' } });
    } };
  return api;
}

/** Run a real page and its script, over the preview's API unless `http` is given. */
async function page(name, { http, pathname = '/clip/' + ID, clipboard = [], base = 'https://api.invalid/v1' } = {}) {
  const file = name === 'clip' ? 'dist/clip.html' : 'dist/clips/index.html';
  const { window, document } = parseHTML(fs.readFileSync(path.join(root, file), 'utf8'));
  const memory = new Map();
  const location = { pathname, origin: 'https://cinnabar.gg', search: '', hash: '' };
  Object.defineProperty(document, 'activeElement', { value: document.body, writable: true });
  window.HTMLElement.prototype.focus = function () { document.activeElement = this; };
  const context = vm.createContext({ document, location, URLSearchParams, Date, window: { CinnabarMarket: M, CinnabarMarketMock: Mock,
    CinnabarMarketHttp: { createHttpApi: () => http }, CINNABAR_DOWNLOADS: { marketplace: { backend: http ? 'http' : 'mock', api_url: base } },
    localStorage: { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value), removeItem: key => memory.delete(key) },
    navigator: { clipboard: { writeText: async text => { clipboard.push(text); } } }, fetch() {}, location } });
  for (const script of ['marketplace-page.js', name + '.js']) vm.runInContext(fs.readFileSync(path.join(root, script), 'utf8'), context);
  await settle();
  return { document, clipboard, text: () => document.getElementById('app').textContent, feedback: () => document.getElementById('feedback').textContent,
    async press(label) {
      const item = [...document.querySelectorAll('button')].find(button => button.textContent.startsWith(label));
      assert.ok(item, label); item.dispatchEvent(new window.Event('click', { bubbles: true })); await settle();
    },
    async submit(form = document.querySelector('form')) { form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); await settle(); } };
}

test('a clip page plays the clip in its address and treats its title as text', async () => {
  const p = await page('clip', { http: liveApi() });
  assert.equal(p.document.querySelector('video').getAttribute('src'), 'https://api.invalid/v1/clips/' + ID + '/video');
  assert.equal(p.document.getElementById('title').textContent, CLIP.title);
  assert.equal(p.document.querySelector('b'), null);
  await p.press('Copy link');
  assert.deepEqual(p.clipboard, ['https://cinnabar.gg/clip/' + ID]);
});

test('a wrong or deleted clip says so without asking the API about an impossible ID', async () => {
  const http = liveApi();
  const wrong = await page('clip', { http, pathname: '/clip/..%2Fme' });
  assert.match(wrong.text(), /isn’t here/);
  assert.deepEqual(http.calls, []);
  assert.match((await page('clip', { http, pathname: '/clip/zzzzzzzzzzzz' })).text(), /deleted/);
});

test('reporting a clip needs sign-in, then sends the reason', async () => {
  const visitor = liveApi();
  const before = await page('clip', { http: visitor });
  await before.press('Report'); await before.press('Sign in');
  assert.equal(visitor.signIns, 1);
  const http = liveApi('player');
  const p = await page('clip', { http });
  await p.press('Report');
  p.document.querySelector('#report-details').value = ' My name ';
  await p.submit();
  assert.deepEqual({ ...http.calls.at(-1).body }, { reason: 'private', details: 'My name' });
  assert.match(p.feedback(), /Report sent/);
});

test('nothing is uploaded until the player chose a small enough video and confirmed it is public', async () => {
  const http = liveApi('player');
  const p = await page('clips', { http });
  const file = p.document.querySelector('#clip-file'), confirmed = p.document.querySelector('#clip-confirmed');
  await p.submit();
  Object.defineProperty(file, 'files', { value: [{ size: 1001 }], configurable: true });
  confirmed.checked = true;
  await p.submit();
  Object.defineProperty(file, 'files', { value: [{ size: 1000 }], configurable: true });
  confirmed.checked = false;
  await p.submit();
  assert.deepEqual(http.published, []);
  assert.match(p.text(), /Confirm that the clip will be public/);
  confirmed.checked = true;
  // The test document leaves an untouched checkbox undefined, where browsers say false.
  p.document.querySelector('#clip-named').checked = false;
  p.document.querySelector('#clip-title').value = ' Ace ';
  await p.submit();
  assert.equal(http.published.length, 1);
  assert.deepEqual({ ...http.published[0].options }, { title: 'Ace', named: false });
  assert.deepEqual(p.clipboard, ['https://cinnabar.gg/clip/' + ID]);
});

test('a refused upload keeps the form and shows why', async () => {
  const p = await page('clips', { http: liveApi('player', { publish: { status: 422, body: { error: 'Too long.' } } }) });
  Object.defineProperty(p.document.querySelector('#clip-file'), 'files', { value: [{ size: 10 }] });
  p.document.querySelector('#clip-confirmed').checked = true;
  await p.submit();
  assert.match(p.text(), /Too long\./);
});

test('deleting a clip asks once more', async () => {
  const http = liveApi('player');
  const p = await page('clips', { http });
  const deletes = () => http.calls.filter(call => call.route.endsWith('/delete')).length;
  await p.press('Delete');
  assert.equal(p.document.activeElement.textContent, 'Delete for good');
  await p.press('Keep');
  assert.equal(p.document.activeElement.textContent, 'Delete');
  assert.equal(deletes(), 0);
  await p.press('Delete'); await p.press('Delete for good');
  assert.equal(deletes(), 1);
});

test('only staff load reports and can remove a clip with a reason', async () => {
  const player = liveApi('player');
  await page('clips', { http: player });
  assert.ok(!player.calls.some(call => call.route === '/clips/reports'));
  const http = liveApi('moderator', { 'GET /clips/reports': { status: 200, body: { reports: [{ clip_id: ID, title: '', uploader: 'Player', reason: 'private', details: '' }] } } });
  const p = await page('clips', { http });
  assert.match(p.text(), /Shows private information/);
  const form = [...p.document.querySelectorAll('form')].at(-1);
  form.querySelector('input').value = 'Private chat';
  await p.submit(form);
  assert.deepEqual({ ...http.calls.find(call => call.route.endsWith('/remove')).body }, { reason: 'Private chat' });
});

test('the preview publishes, lists and deletes a sample clip', async () => {
  const memory = new Map();
  const api = Mock.createMockApi({ getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value) });
  assert.equal((await api.publishClip({ size: 9 }, { title: '' })).status, 401);
  await api.request('POST', '/auth/preview', { id: Mock.PERSONAS[0].id });
  const { body } = await api.publishClip({ size: 9 }, { title: 'Ace', named: false });
  assert.equal((await api.request('GET', '/clips/' + body.id)).body.title, 'Ace');
  assert.equal((await api.request('GET', '/clips/mine')).body.clips.length, 1);
  await api.request('POST', '/clips/' + body.id + '/delete');
  assert.equal((await api.request('GET', '/clips/' + body.id)).status, 404);
});

test('publishing sends the file itself with the session, the token and the confirmation', async () => {
  const sent = [];
  const api = createHttpApi('https://api.invalid/v1/', async (url, init) => {
    sent.push({ url, init });
    return { status: 200, json: async () => url.endsWith('/me') ? { account: {}, csrf: 'token' } : CLIP };
  }, {});
  await api.request('GET', '/me');
  const file = { size: 5 };
  assert.deepEqual(await api.publishClip(file, { title: 'A & B', named: true }), { status: 200, body: CLIP });
  const { url, init } = sent.at(-1);
  assert.equal(url, 'https://api.invalid/v1/clips?public=1&title=A+%26+B&show_owner=1');
  assert.equal(init.body, file);
  assert.deepEqual([init.method, init.credentials, init.headers['Content-Type'], init.headers['X-Cinnabar-CSRF']], ['POST', 'include', 'video/mp4', 'token']);
  assert.deepEqual((await api.request('GET', '/clips/' + ID)).body, CLIP);
});

test('both pages load every shared script before their own', () => {
  const scripts = file => [...parseHTML(fs.readFileSync(path.join(root, file), 'utf8')).document.querySelectorAll('script[src]')].map(item => item.getAttribute('src'));
  const shared = scripts('dist/dashboard/index.html').filter(item => item !== '/dashboard.js');
  assert.deepEqual(scripts('dist/clip.html'), [...shared, '/clip.js']);
  assert.deepEqual(scripts('dist/clips/index.html'), [...shared, '/clips.js']);
});

/** Select an upload and confirm publication. */
async function publish(p, file = { size: 12, type: 'video/mp4' }) {
  Object.defineProperty(p.document.querySelector('#clip-file'), 'files', { value: [file], configurable: true });
  p.document.querySelector('#clip-confirmed').checked = true;
  await p.submit();
}

test('only matching public metadata can open a player, and bad IDs cannot become links or writes', async () => {
  const bad = { ...CLIP, id: '../me' };
  const http = liveApi('moderator', {
    ['GET /clips/' + ID]: { status: 200, body: bad },
    'GET /clips/mine': { status: 200, body: { ...LIMITS, clips: [bad, CLIP] } },
    'GET /clips/reports': { status: 200, body: { reports: [{ clip_id: '../me' }] } },
    publish: { status: 200, body: bad },
  });
  assert.ok(!(await page('clip', { http })).document.querySelector('video'));
  const p = await page('clips', { http });
  assert.deepEqual([...p.document.querySelectorAll('main a')].map(a => a.getAttribute('href')), ['/clip/' + ID]);
  await publish(p);
  assert.deepEqual(p.clipboard, []);
});

test('invalid upload attempts stay local and only the disabled response closes publishing', async () => {
  const publishResult = { status: 503, body: { error: 'Clip storage is full right now. Try again later.' } };
  const http = liveApi('player', { publish: publishResult });
  const p = await page('clips', { http });
  await publish(p, { size: 0 });
  await publish(p, { size: 10, type: 'video/webm' });
  assert.equal(http.published.length, 0);
  await publish(p);
  assert.match(p.text(), /storage is full/);
  publishResult.body.error = "Clip uploads aren't open yet.";
  await publish(p);
  assert.match(p.text(), /aren't open/);
  assert.ok(p.document.querySelector('button[type=submit]').disabled);
  assert.match(p.text(), /Delete/);
});

test('suspension leaves deletion and player-safe notices available, but blocks publishing and reporting', async () => {
  const http = liveApi('moderator', { 'GET /clips/mine': { status: 200, body: { ...LIMITS, clips: [CLIP],
    removals: [{ clip_id: ID, reason: 'Private info', staff_note: 'confidential', at: 1234 }] } } });
  http.account.suspended = true;
  const p = await page('clips', { http });
  assert.match(p.text(), /Private info/);
  assert.doesNotMatch(p.text(), /confidential/);
  assert.ok(!p.document.querySelector('form'));
  assert.ok(!http.calls.some(call => call.route === '/clips/reports'));
  await p.press('Delete'); await p.press('Delete for good');
  assert.match(p.feedback(), /deleted/);
  assert.doesNotMatch(p.feedback(), /minute/);
  const viewer = await page('clip', { http });
  await viewer.press('Report');
  assert.match(viewer.feedback(), /suspended/);
  assert.equal(viewer.document.querySelector('form'), null);
});

test('an unsuccessful delete can be retried and a stale clip disappears after a 404', async () => {
  const result = { status: 403, body: { error: 'Refresh the page and try again.' } };
  const mine = { ...LIMITS, clips: [CLIP] };
  const http = liveApi('player', { ['POST /clips/' + ID + '/delete']: result, 'GET /clips/mine': { status: 200, body: mine } });
  const p = await page('clips', { http });
  await p.press('Delete'); await p.press('Delete for good');
  assert.match(p.feedback(), /Refresh/);
  result.status = 404; mine.clips = [];
  await p.press('Delete for good');
  assert.doesNotMatch(p.text(), /Delete/);
  assert.match(p.feedback(), /no longer/i);
});

test('the HTTP adapter accepts only the clips report cursor and sends CSRF on moderation writes', async () => {
  let link = '</v1/clips/reports?after=1730000000000.22>; rel="next"';
  const api = createHttpApi('https://api.invalid/v1', async (url, init) => {
    if (init.method === 'POST') {
      assert.equal(init.headers['X-Cinnabar-CSRF'], 'token');
      assert.equal(init.credentials, 'include');
      assert.equal(init.headers['Content-Type'], 'application/json');
      assert.deepEqual(JSON.parse(init.body), { reason: 'Staff only', player_reason: 'Privacy' });
    }
    return { status: 200, headers: new Headers({ Link: link }), json: async () => url.endsWith('/me') ? { csrf: 'token' } : { reports: [] } };
  }, {});
  await api.request('GET', '/me');
  assert.equal((await api.request('GET', '/clips/reports')).next, '1730000000000.22');
  for (link of ['<https://elsewhere.invalid/v1/clips/reports?after=1.2>; rel="next"', '</v1/clips/reports?after=1.2&more>; rel="next"']) {
    assert.equal((await api.request('GET', '/clips/reports?after=2.3')).next, undefined);
  }
  await api.request('POST', '/clips/' + ID + '/remove', { reason: 'Staff only', player_reason: 'Privacy' });
});

test('staff can reach older reports and submit separate removal messages without losing the first page', async () => {
  const report = { clip_id: ID, title: 'First', uploader: 'Player', reason: 'private', details: '<script>bad</script>' };
  const http = liveApi('admin', {
    'GET /clips/reports': { status: 200, body: { reports: [report] }, next: '123.4' },
    'GET /clips/reports?after=123.4': { status: 200, body: { reports: [{ ...report, title: 'Older' }] } },
    ['POST /clips/' + ID + '/remove']: { status: 401, body: { error: 'Sign in again.' } },
  });
  const p = await page('clips', { http });
  await p.press('Load more');
  assert.match(p.text(), /First.*Older/);
  assert.equal(p.document.querySelector('main script'), null);
  const form = [...p.document.querySelectorAll('form')].at(-1);
  const [note, message] = form.querySelectorAll('input');
  note.value = ' Staff only '; message.value = ' Privacy ';
  await p.submit(form);
  assert.deepEqual({ ...http.calls.at(-1).body }, { reason: 'Staff only', player_reason: 'Privacy' });
  assert.match(p.feedback(), /Sign in again/);
  assert.equal(note.value, ' Staff only ');
});

test('the preview shows sample clips, hides private fields and mirrors moderation', async () => {
  const api = Mock.createMockApi({ getItem() {}, setItem() {} });
  const signIn = i => api.request('POST', '/auth/preview', { id: Mock.PERSONAS[i].id });
  await signIn(1);
  const [sample] = (await api.request('GET', '/clips/mine')).body.clips;
  const path = '/clips/' + sample.id;
  const { body } = await api.request('GET', path);
  assert.deepEqual(Object.keys(body).sort(), Object.keys(CLIP).sort());
  assert.equal((await api.request('POST', path + '/reports', { reason: 'other' })).status, 409);
  await signIn(0);
  assert.deepEqual((await api.request('POST', path + '/reports', { reason: 'private', details: 'Name' })).body, { received: true });
  await signIn(2);
  const reports = (await api.request('GET', '/clips/reports')).body.reports;
  assert.ok(reports.some(r => r.clip_id === sample.id && r.details === 'Name' && r.at && !r.by));
  await api.request('POST', path + '/remove', { reason: 'confidential', player_reason: 'Private info' });
  await signIn(1);
  const mine = (await api.request('GET', '/clips/mine')).body;
  assert.equal(mine.removals[0].reason, 'Private info');
  assert.doesNotMatch(JSON.stringify(mine), /confidential/);
  assert.equal((await api.request('GET', path)).status, 404);
});

test('the player refuses unsafe API bases and ignores video URLs in metadata', async () => {
  const http = liveApi(null, { ['GET /clips/' + ID]: { status: 200, body: { ...CLIP, video: 'https://elsewhere.invalid/' } } });
  for (const base of ['javascript:bad', 'https://user@api.invalid/v1', 'https://api.invalid/v1?redirect=']) {
    const p = await page('clip', { http, base });
    assert.ok(!p.document.querySelector('video'));
  }
  const p = await page('clip', { http });
  const video = p.document.querySelector('video');
  assert.equal(video.getAttribute('src'), 'https://api.invalid/v1/clips/' + ID + '/video');
  video.dispatchEvent(new p.document.defaultView.Event('error'));
  assert.match(p.text(), /Playback failed/);
  assert.equal(p.feedback(), '');
});

test('reporting can be cancelled and a 404 during submission retires the player', async () => {
  const http = liveApi('player', { ['POST /clips/' + ID + '/reports']: { status: 404 } });
  const p = await page('clip', { http });
  await p.press('Report'); await p.press('Cancel');
  assert.equal(p.document.activeElement.textContent, 'Report');
  assert.ok(!http.calls.some(call => call.method === 'POST'));
  await p.press('Report'); await p.submit();
  assert.match(p.text(), /deleted or removed/);
  assert.ok(!p.document.querySelector('video'));
});

test('expired sessions lose account controls and cannot submit a second upload', async () => {
  const http = liveApi('player', { publish: { status: 401, body: { error: 'Sign in first.' } } });
  const p = await page('clips', { http });
  await publish(p);
  assert.match(p.text(), /Sign in with Google/);
  assert.equal(p.document.getElementById('account').textContent, '');
  assert.ok(!p.document.querySelector('#clip-file'));
});

test('a full library still offers deletion and a malformed limit never enables upload', async () => {
  const mine = { ...LIMITS, limit: 1, clips: [CLIP] };
  const http = liveApi('player', { 'GET /clips/mine': { status: 200, body: mine } });
  const p = await page('clips', { http });
  assert.match(p.text(), /Delete a clip/);
  assert.ok(!p.document.querySelector('#clip-file'));
  await p.press('Delete');
  mine.clips = [];
  await p.press('Delete for good');
  assert.ok(p.document.querySelector('#clip-file'));
  mine.max_bytes = null;
  assert.match((await page('clips', { http })).text(), /could not load/);
});

test('preview playback does not request a missing video or disclose a hidden uploader', async () => {
  const p = await page('clip', { pathname: '/clip/LastJump0042' });
  assert.ok(!p.document.querySelector('video'));
  assert.match(p.text(), /unavailable in this preview/);
  assert.doesNotMatch(p.document.querySelector('#about').textContent, /BlockSmith42/);
});

test('the anonymous library offers Google sign-in without requesting private clips', async () => {
  const http = liveApi();
  const p = await page('clips', { http });
  await p.press('Sign in with Google');
  assert.equal(http.signIns, 1);
  assert.deepEqual(http.calls.map(call => call.route), ['/me']);
});

test('the adapter leaves attribution off unless opted in and sends deletion without a JSON body', async () => {
  const requests = [];
  const api = createHttpApi('https://api.invalid/v1', async (url, init) => {
    requests.push({ url, init });
    return { status: 200, json: async () => url.endsWith('/me') ? { csrf: 'test' } : CLIP };
  }, {});
  await api.request('GET', '/me');
  await api.publishClip({ size: 10 }, { title: '', named: false });
  assert.equal(new URL(requests[1].url).searchParams.has('show_owner'), false);
  await api.request('POST', '/clips/' + ID + '/delete');
  const { init, url } = requests[2];
  assert.equal(url, 'https://api.invalid/v1/clips/' + ID + '/delete');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers['X-Cinnabar-CSRF'], 'test');
  assert.equal(init.body, undefined);
});

test('deleting an older clip during publication keeps the upload and copies its link on completion', async () => {
  const upload = Promise.withResolvers();
  const mine = { ...LIMITS, clips: [CLIP] };
  const http = liveApi('player', { publish: upload.promise, 'GET /clips/mine': { status: 200, body: mine } });
  const p = await page('clips', { http });
  await publish(p);
  assert.equal(http.published.length, 1);
  await p.press('Delete');
  mine.clips = [];
  await p.press('Delete for good');
  assert.doesNotMatch(p.text(), /Triple/);
  assert.match(p.text(), /Your clips \(0 of 20\)/);
  assert.ok(p.document.querySelector('button[type=submit]').disabled);
  const next = { ...CLIP, id: 'NewClip12345', title: 'New clip' };
  mine.clips = [next];
  upload.resolve({ status: 200, body: next });
  await settle();
  assert.deepEqual(p.clipboard, ['https://cinnabar.gg/clip/' + next.id]);
  assert.match(p.text(), /Your clips \(1 of 20\)/);
  assert.match(p.text(), /New clip/);
  assert.doesNotMatch(p.text(), /Triple/);
});

test('replacing a refused video requires fresh publication and attribution choices', async () => {
  const http = liveApi('player', { publish: { status: 422, body: { error: 'Too long.' } } });
  const p = await page('clips', { http });
  const named = p.document.querySelector('#clip-named');
  named.checked = true;
  await publish(p);
  assert.equal(http.published[0].options.named, true);
  const file = p.document.querySelector('#clip-file');
  Object.defineProperty(file, 'files', { value: [{ size: 9, type: 'video/mp4' }] });
  file.dispatchEvent(new p.document.defaultView.Event('change'));
  const confirmed = p.document.querySelector('#clip-confirmed');
  assert.equal(confirmed.checked, false);
  assert.equal(named.checked, false);
  await p.submit();
  assert.equal(http.published.length, 1);
  confirmed.checked = true;
  await p.submit();
  assert.equal(http.published[1].options.named, false);
});

test('a delete completed during the upload refresh cannot be undone by a stale library response', async () => {
  const deletion = Promise.withResolvers();
  const refresh = Promise.withResolvers();
  const answers = { ['POST /clips/' + ID + '/delete']: deletion.promise };
  const next = { ...CLIP, id: 'NewClip12345', title: 'New clip' };
  const http = liveApi('player', answers);
  const p = await page('clips', { http });
  await p.press('Delete'); await p.press('Delete for good');
  answers.publish = { status: 200, body: next };
  answers['GET /clips/mine'] = refresh.promise;
  await publish(p);
  answers['GET /clips/mine'] = { status: 200, body: { ...LIMITS, clips: [next] } };
  deletion.resolve({ status: 200, body: { deleted: true } });
  await settle();
  refresh.resolve({ status: 200, body: { ...LIMITS, clips: [next, CLIP] } });
  await settle();
  assert.deepEqual(p.clipboard, ['https://cinnabar.gg/clip/' + next.id]);
  assert.match(p.text(), /New clip/);
  assert.doesNotMatch(p.text(), /Triple/);
});
