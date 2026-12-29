/** Opens every page of the built site in a real browser, in every state worth checking, against a fictional API. */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require('playwright-core');
const {createMockApi, PERSONAS} = require('../marketplace-mock.js');

const output = path.resolve(process.env.CINNABAR_SITE_OUTPUT || path.resolve(__dirname, '../dist'));
const axe = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const TYPES = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.wasm': 'application/wasm'};
const PHONE = {width: 390, height: 844}, DESKTOP = {width: 1440, height: 900};
const NOW = Date.UTC(2026, 11, 20, 14, 5), MINUTE = 60000;
const BENCHMARKS = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/benchmarks-index.synthetic.json'), 'utf8'));
/** Two pictures for the one fictional mod that has a gallery. Their names are digests, as the API's are. */
const PICTURES = {['a'.repeat(64)]: 'assets/gameplay/forest.webp', ['b'.repeat(64)]: 'assets/gameplay/cave.webp'};
const DESCRIPTION = `A small card in the corner of your screen with your position, the way you face and the biome you stand in.

## What it shows

- **Coordinates** as whole blocks, with the Nether equivalent under them
- The compass direction you face
- The biome at your feet

## Settings

Open **Settings → Mods → Coords HUD** to move the card, change its scale or hide a line. Press \`F7\` to hide the whole card.`;

/** One made-up day of player counts, or a longer range, with the gap a missed collection leaves. */
function history(range) {
  const interval = {'24h': 1, '7d': 10, '30d': 60}[range] * MINUTE, span = {'24h': 1, '7d': 7, '30d': 30}[range] * 1440 * MINUTE;
  const to = NOW - NOW % interval, points = [];
  for (let at = to - span; at <= to; at += interval) {
    const share = (at - to + span) / span;
    if (share > .42 && share < .455) continue;
    const hour = at / (60 * MINUTE) % 24, online = Math.round(118 + 74 * Math.sin((hour - 9) / 24 * 2 * Math.PI) + 9 * Math.sin(at / (7 * MINUTE)) + 6 * Math.sin(at / (23 * MINUTE)));
    points.push({at, online, peak: online + (interval > MINUTE ? 11 : 0), samples: interval / MINUTE});
  }
  return {range, from: to - span, to, interval_ms: interval, points};
}

/** The site's API as one visitor sees it. `as` signs a fictional account in; `down` lists paths that answer `status`, or nothing at all. */
async function createApi({as, down, status, benchmarks, library = [], change = {}, unseen = false}) {
  const saved = new Map(), storage = {getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key)};
  let clock = NOW;
  const mock = createMockApi(storage, () => clock);
  const become = gamertag => mock.request('POST', '/auth/preview', {id: PERSONAS.find(persona => persona.gamertag === gamertag).id});
  await become('OreKeeper');
  for (const [gamertag, reason] of [['NetherNova', 'Fixed the Android touch layout'], ['TideTurner', 'Translated the settings screens']]) { clock += 50 * MINUTE; await mock.request('POST', '/staff/roles', {action: 'grant', gamertag, reason}); }
  await mock.request('POST', '/staff/people/role', {username: 'PixelWarden', role: 'moderator', reason: 'Reviews releases on weekends'});
  await mock.request('POST', '/auth/signout');
  if (as) { await become(as); for (const slug of library) { clock += MINUTE; await mock.request('POST', `/mods/${slug}/send`); } }
  /** Gives fictional listings the licence, notes and pictures a real one would carry. */
  const listed = mod => !mod?.slug ? mod : {...mod, license: mod.license || (mod.slug === 'clear-skies' ? 'All rights reserved' : 'MIT'),
    ...(mod.slug === 'coords-hud' ? {description: DESCRIPTION, gallery: Object.keys(PICTURES).map((sha256, at) => ({sha256, alt: ['The card over a forest path', 'The card inside a cave'][at], caption: ['Forest', 'Cave'][at]}))} : {}),
    ...(mod.slug === 'coords-hud' ? change : {}),
    ...(mod.history ? {history: mod.history.map(version => ({...version, notes: version.notes || 'First public release.', ...(mod.slug === 'coords-hud' ? change : {})}))} : {})};
  return async (method, {pathname, searchParams}, body) => {
    const route = pathname.replace(/^\/v1/, '');
    if (route === '/meta/crates') return {status: 200, body: {crates: []}};
    if (down && down.test(route)) return status ? {status, body: {error: 'The marketplace is having trouble. Please retry.'}} : null;
    if (route === '/presence/count') return {status: 200, body: {online: 142}};
    if (route === '/users/count') return {status: 200, body: {unique: 12846}};
    if (route === '/downloads/count') return {status: 200, body: {downloads: 48210}};
    if (route === '/presence/history') { const seen = history(searchParams.get('range')); return {status: 200, body: unseen ? {...seen, points: []} : seen}; }
    if (route === '/benchmarks') return {status: 200, body: benchmarks || {updatedAt: null, runs: [], rigs: []}};
    const picture = PICTURES[route.split('/media/')[1]];
    if (picture) return {status: 200, file: path.join(output, picture)};
    const answer = await mock.request(method, route, body);
    return {...answer, body: Array.isArray(answer.body) ? answer.body.map(listed) : listed(answer.body)};
  };
}

const click = (selector, text) => page => page.locator(selector, text ? {hasText: text} : {}).first().click();
/** The longest version the API accepts: 32 characters. */
const LONG = {version: '1.21.100-release-candidate.3.rc1'};
/** One as long, with nothing to break at. */
const BUILD = {version: '1.0.0-developmentbuild2026122900'};
const MARKET = '#app > :not([role="status"])';
/**
 * Every state: where it lives, how the API answers, what to do once it is drawn and what to wait for. `main` marks the ones
 * photographed at every width, `scope` limits the checks to a layer that covers the page, and `first` is what the first
 * screen has to show.
 */
const STATES = {
  home: {url: '/', ready: '#history-plot:not([hidden])', main: true, first: '#download'},
  'home-offline': {url: '/', api: {down: /./}, ready: '#history-message:not([hidden]):not(:text("Loading"))', first: '#download'},
  'home-no-history': {url: '/', api: {unseen: true}, ready: '#history-message:not([hidden]):not(:text("Loading"))', first: '#download'},
  'home-channel-menu': {url: '/', act: click('#channel-toggle'), ready: '#channel-menu:not([hidden])', scope: '#channel-menu'},
  'home-install': {url: '/', act: click('#download'), ready: 'dialog[open]', scope: 'dialog[open]'},
  'official-mod': {url: '/mod/', ready: '#download', main: true, first: '#download'},
  mods: {url: '/mods/', ready: '.mod-card', main: true, first: '.mod-card'},
  'mods-long-version': {url: '/mods/', api: {change: LONG}, ready: '.mod-card'},
  'mods-library-long-version': {url: '/mods/#/library', api: {as: 'MossyCobble', library: ['coords-hud', 'time-changer'], change: LONG}, ready: '.library-remove'},
  'mods-session-failed': {url: '/mods/', api: {down: /^\/me$/}, ready: '.mod-card', first: '.mod-card'},
  'mods-no-match': {url: '/mods/', act: page => page.fill('#mod-search', 'zzzz'), ready: '.catalog-grid .empty'},
  'mods-offline': {url: '/mods/', api: {down: /./}, ready: '[role="alert"] button', first: '[role="alert"] button'},
  'mods-signed-in': {url: '/mods/', api: {as: 'MossyCobble'}, ready: '.mod-card', first: '.mod-card'},
  'mods-library': {url: '/mods/#/library', api: {as: 'MossyCobble', library: ['coords-hud', 'time-changer']}, ready: '.library-remove', first: '.mod-card'},
  'mods-library-empty': {url: '/mods/#/library', ready: '#app .empty :is(a, button)'},
  'mod-detail': {url: '/mods/#/mod/coords-hud', ready: '.detail-layout', main: true, first: '.cta.full'},
  'mod-detail-plain': {url: '/mods/#/mod/party-sync', ready: '.detail-layout', first: '.cta.full'},
  'mod-detail-versions': {url: '/mods/#/mod/coords-hud', act: click('.tabs button', 'Versions'), ready: '.detail-layout table'},
  'mod-detail-permissions': {url: '/mods/#/mod/party-sync', act: click('.tabs button', 'Permissions'), ready: '.detail-layout .facts'},
  'mod-detail-long-version': {url: '/mods/#/mod/coords-hud', api: {change: LONG}, act: click('.tabs button', 'Versions'), ready: '.detail-layout table'},
  'mod-detail-moderator': {url: '/mods/#/mod/keystrokes', api: {as: 'PixelWarden'}, ready: '[data-focus-key="project:remove"]', first: '.cta.full'},
  'mod-detail-automatic': {url: '/mods/#/mod/coords-hud', api: {change: {publication: 'automatic'}}, act: click('.tabs button', 'Permissions'), ready: '.detail-layout .facts'},
  'mod-missing': {url: '/mods/#/mod/no-such-mod', ready: '#app section.empty', main: true, first: '#app section.empty :is(a, button)'},
  'mod-error': {url: '/mods/#/mod/coords-hud', api: {down: /^\/mods\//, status: 503}, ready: '[role="alert"] button', first: '[role="alert"] button'},
  'mod-report': {url: '/mods/#/mod/coords-hud', api: {as: 'MossyCobble'}, act: click('.report-link'), ready: '#report-details'},
  'mods-publish': {url: '/mods/#/submit', ready: '#app .empty button'},
  'mods-editor': {url: '/mods/#/submit', api: {as: 'BlockSmith42'}, ready: '.editor'},
  'mods-editor-errors': {url: '/mods/#/submit', api: {as: 'BlockSmith42'}, act: click('.editor [type="submit"]'), ready: '.field-error'},
  'mods-projects': {url: '/mods/#/mine', api: {as: 'BlockSmith42'}, ready: '.release-detail'},
  'mods-review': {url: '/mods/#/staff/queue', api: {as: 'PixelWarden'}, ready: '.verdict'},
  'mods-review-long-version': {url: '/mods/#/staff/queue', api: {as: 'PixelWarden', change: LONG}, ready: '.verdict'},
  'mods-review-long-build': {url: '/mods/#/staff/queue', api: {as: 'PixelWarden', change: BUILD}, ready: '.verdict'},
  'mods-reports': {url: '/mods/#/staff/reports', api: {as: 'PixelWarden'}, ready: 'article.sidebox'},
  'mods-people': {url: '/mods/#/staff/people', api: {as: 'RedstoneRook'}, ready: '#staff-reason'},
  'mods-audit': {url: '/mods/#/staff/audit', api: {as: 'RedstoneRook'}, ready: '#app table'},
  'mods-xbox': {url: '/mods/', api: {as: 'MossyCobble'}, act: click('[data-focus-key="account:xbox"]'), ready: '#xbox-dialog[open]', scope: '#xbox-dialog'},
  dashboard: {url: '/dashboard/', ready: '.dashboard-login', main: true, first: '.dashboard-login button'},
  'dashboard-roles': {url: '/dashboard/', api: {as: 'OreKeeper'}, ready: '.role-table', main: true, first: '.role-table tbody tr'},
  'dashboard-remove': {url: '/dashboard/', api: {as: 'OreKeeper'}, act: click('.role-actions button'), ready: '#role-reason:focus'},
  'dashboard-history': {url: '/dashboard/#/history', api: {as: 'OreKeeper'}, ready: '#app table'},
  'dashboard-no-access': {url: '/dashboard/', api: {as: 'MossyCobble'}, ready: '.dashboard-login'},
  'dashboard-offline': {url: '/dashboard/', api: {down: /./}, ready: '[role="alert"] button', first: '[role="alert"] button'},
  docs: {url: '/docs/modding/', ready: '.content main h1', main: true, first: '.content main h1 + p'},
  'docs-guide': {url: '/docs/modding/guides/getting-started.html', ready: '.content main h1', main: true, first: '.content main h1 + p'},
  'docs-reference': {url: '/docs/modding/reference/hud.html', ready: '.content main h1', main: true, first: '.content main h1 + p'},
  'docs-tables': {url: '/docs/modding/guides/grants.html', ready: '.content main table'},
  'docs-staff': {url: '/docs/modding/guides/getting-started.html', stored: {'cinnabar.dashboard': '1'}, ready: '.content main h1'},
  'docs-search': {url: '/docs/modding/', act: async page => { await click('#mdbook-search-toggle')(page); await page.locator('#mdbook-searchbar').pressSequentially('hud'); }, ready: '#mdbook-searchresults li'},
  'docs-drawer': {url: '/docs/modding/guides/getting-started.html', act: async page => { if (!await page.locator('#mdbook-sidebar-toggle-anchor').isChecked()) await click('#mdbook-sidebar-toggle')(page); }, ready: '#mdbook-sidebar', scope: '#mdbook-sidebar'},
  'docs-missing': {url: '/docs/modding/404.html', ready: '.content main h1'},
  'not-found': {url: '/404.html', ready: 'main h1', main: true, first: 'main nav a'},
  benchmarks: {url: '/benchmarks/', ready: '#benchmark-refresh:not([hidden])', main: true, first: '.cell-fps .bar'},
  'benchmarks-live': {url: '/benchmarks/', api: {benchmarks: BENCHMARKS}, ready: '#benchmark-runs:not([hidden])', first: '.cell-fps .bar'},
};

/** Serves the build the way the site's host does and starts the browser. */
async function start() {
  const server = http.createServer((request, response) => {
    const {pathname} = new URL(request.url, 'http://site.invalid'), file = path.join(output, pathname.endsWith('/') ? pathname + 'index.html' : pathname);
    if (!file.startsWith(output) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, {'content-type': TYPES[path.extname(file)] || 'application/octet-stream'});
    response.end(fs.readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const chrome = process.env.CHROME_BIN || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
  let browser = null;
  if (fs.existsSync(chrome)) browser = await chromium.launch({executablePath: chrome});
  // CI has a browser, so there a missing one is a failure and not a reason to skip.
  else if (process.env.CI) { server.close(); throw new Error('Chrome is missing: ' + chrome); }
  return {browser, origin: `http://127.0.0.1:${server.address().port}`, stop: async () => { if (browser) await browser.close(); server.close(); }};
}

/**
 * Opens one state. `touch` makes the browser a phone, `delay` and `fonts` hold every API answer or font back for that many
 * milliseconds, and `slow` divides the processor's speed. `until` returns sooner, as soon as that part shows. Requests that match
 * `hold` are never answered, which keeps a screen loading for as long as a check needs.
 */
async function open({browser, origin}, name, {viewport = DESKTOP, touch = false, scale = 1, motion = 'reduce', delay = 0, fonts = 0, slow = 1, act = true, until = '', hold = null} = {}) {
  const state = STATES[name], api = await createApi(state.api || {});
  const context = await browser.newContext({viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: scale, reducedMotion: motion, locale: 'en-US', timezoneId: 'UTC',
    userAgent: touch ? 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/150.0.0.0 Mobile Safari/537.36' : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/150.0.0.0 Safari/537.36'});
  const page = await context.newPage(), errors = [];
  if (slow > 1) await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', {rate: slow});
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push('uncaught: ' + error.message));
  // The browser logs a line of its own for each answer a failing state withholds.
  page.on('console', message => { if (message.type() === 'error' && !(state.api?.down || name === 'mod-missing') ) errors.push('console: ' + message.text()); });
  await page.addInitScript(() => { window.shift = 0; window.shifted = []; new PerformanceObserver(list => { for (const entry of list.getEntries()) if (!entry.hadRecentInput) { window.shift += entry.value; window.shifted.push(...entry.sources.map(source => (source.node?.id || source.node?.className || source.node?.nodeName) + '')); } }).observe({type: 'layout-shift', buffered: true}); });
  if (state.stored) await page.addInitScript(stored => { for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value); }, state.stored);
  // A download would leave the page, so the browser never follows one.
  await page.route(url => url.origin !== origin, async route => {
    const request = route.request(), url = new URL(request.url());
    if (request.isNavigationRequest()) return route.fulfill({status: 204});
    if (hold?.test(url.pathname)) return;
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    const answer = await api(request.method(), url, request.postDataJSON?.() || undefined).catch(() => null);
    const headers = {'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true'};
    try {
      if (!answer) return await route.abort();
      if (answer.file) return await route.fulfill({status: 200, headers: {...headers, 'content-type': 'image/webp'}, body: fs.readFileSync(answer.file)});
      return await route.fulfill(answer.status === 204 ? {status: 204, headers} : {status: answer.status, headers, json: answer.body});
    } catch { /* the page closed first */ }
  });
  if (fonts) await page.route('**/*.woff2', async route => { await new Promise(resolve => setTimeout(resolve, fonts)); await route.continue().catch(() => {}); });
  await page.goto(origin + state.url);
  await page.evaluate(() => document.fonts.ready);
  if (state.act && act) { await page.waitForSelector(state.url.startsWith('/mods/') || state.url.startsWith('/dashboard/') ? MARKET : 'main'); await state.act(page); }
  await page.waitForSelector(until || (state.act && !act ? 'main' : state.ready));
  await page.evaluate(() => document.fonts.ready);
  return Object.assign(page, {errors, done: () => context.close()});
}

/** Collects everything wrong with the page as it stands. `target` is the smallest allowed control in CSS pixels. */
async function problems(page, {scope, target = 48, accessibility = true} = {}) {
  if (accessibility && !await page.evaluate(() => 'axe' in window)) await page.addScriptTag({content: axe});
  return page.evaluate(async ({scope, target, accessibility}) => {
    scrollTo(0, 0);
    const root = scope ? document.querySelector(scope) : document.body, width = innerWidth < document.documentElement.clientWidth ? innerWidth : document.documentElement.clientWidth;
    const styles = new Map(), style = node => { if (!styles.has(node)) styles.set(node, getComputedStyle(node)); return styles.get(node); };
    const name = node => { const tag = node.tagName.toLowerCase(), own = node.id ? '#' + node.id : typeof node.className === 'string' && node.className ? '.' + node.className.trim().split(/\s+/).join('.') : ''; return `${tag}${own} "${(node.getAttribute('aria-label') || node.textContent).trim().replace(/\s+/g, ' ').slice(0, 40)}"`; };
    const ancestors = node => { const list = []; for (let at = node; at && at !== document.documentElement; at = at.parentElement) list.push(at); return list; };
    const scrolls = node => /auto|scroll/.test(style(node).overflowX), clips = node => /hidden|clip/.test(style(node).overflowX + style(node).overflowY);
    /** Words kept only for screen readers sit in a one-pixel box, and the skip link waits above the screen. */
    const hidden = new Map(), unseen = node => { if (!hidden.has(node)) { const box = node.getBoundingClientRect(), css = style(node); hidden.set(node, !node.checkVisibility() || css.visibility !== 'visible' || css.opacity === '0' || css.display !== 'contents' && css.display !== 'inline' && (box.width <= 1 || box.height <= 1) && css.overflow !== 'visible' || node.matches('.skip-to-content, .skip-link, svg [visibility="hidden"], #mdbook-sidebar-toggle-anchor, noscript, script, style') || node.parentElement && node !== document.body && unseen(node.parentElement)); } return hidden.get(node); };
    const controls = [...root.querySelectorAll('a[href], button, select, input, textarea, summary, [role="slider"]')].filter(node => !unseen(node) && node.getClientRects().length && !node.closest('svg'));

    // Every line of text as it is really painted: cut to the box that scrolls around it, and trimmed to the letters' own height.
    const lines = [], clipped = [], outside = new Set(), walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const {data, parentElement: node} = walker.currentNode;
      if (!data.trim() || unseen(node) || node.closest('option')) continue;
      const range = document.createRange(), chain = ancestors(node), scroller = chain.find(scrolls), cut = chain.find(at => at !== document.body && clips(at) && !scrolls(at)), clip = cut && !(scroller && cut.contains(scroller)) ? cut : null;
      range.selectNodeContents(walker.currentNode);
      for (const box of range.getClientRects()) {
        if (box.width < 1) continue;
        const trim = box.height * .24, line = {node, left: box.left, right: box.right, top: box.top + trim, bottom: box.bottom - trim};
        if (scroller) { const edge = scroller.getBoundingClientRect(); line.left = Math.max(line.left, edge.left); line.right = Math.min(line.right, edge.right); line.top = Math.max(line.top, edge.top); line.bottom = Math.min(line.bottom, edge.bottom); if (line.right - line.left < 1 || line.bottom - line.top < 1) continue; }
        else if (box.right > width + .5 || box.left < -.5) outside.add(name(node));
        if (clip) { const edge = clip.getBoundingClientRect(); if (box.right > edge.right + 1.5 || box.left < edge.left - 1.5 || line.bottom > edge.bottom + 1.5 || line.top < edge.top - 1.5) clipped.push(name(node)); }
        lines.push(line);
      }
    }
    lines.sort((a, b) => a.top - b.top);
    const overlap = new Set();
    lines.forEach((a, at) => { for (let next = at + 1; next < lines.length && lines[next].top < a.bottom - 2; next++) { const b = lines[next];
      if (a.node === b.node || Math.min(a.right, b.right) - Math.max(a.left, b.left) <= 2 || Math.min(a.bottom, b.bottom) - b.top <= 2) continue;
      const layer = node => ancestors(node).find(at => /fixed|sticky/.test(style(at).position)); if (layer(a.node) !== layer(b.node)) continue;
      overlap.add(name(a.node) + ' / ' + name(b.node)); } });

    // Text cut off inside a control or cell, and boxes that reach past the screen without scrolling.
    for (const node of root.querySelectorAll('button, th, td, dd, .tag, select')) if (!unseen(node) && !scrolls(node) && node.scrollWidth > node.clientWidth + 1 && node.clientWidth) clipped.push(name(node));
    for (const node of root.querySelectorAll('*')) { if (unseen(node) || node.closest('svg, .scene, .market-scene') || ancestors(node.parentElement || node).some(at => at !== document.body && (scrolls(at) || clips(at)))) continue; const box = node.getBoundingClientRect(); if (box.width && box.right > width + .5) outside.add(name(node)); }

    // Links inside a sentence are exempt from the target size. A checkbox is as large as the label around it.
    const sentence = node => node.matches('a') && style(node).display === 'inline' && [...node.closest('p, li, td, dd, figcaption, h1, h2, h3, h4, blockquote, label, main, div').childNodes].some(at => at !== node && !at.contains?.(node) && at.textContent.trim());
    const measured = node => node.matches('input[type="checkbox"]') && node.closest('label') || node.matches('.search-wrap input') && node.closest('.search-wrap') || node;
    const small = [], blocked = [];
    for (const node of controls) {
      if (sentence(node) || node.matches('.header')) continue;
      // A card whose title link covers it is as large as the card.
      const whole = style(node, '::after') && getComputedStyle(node, '::after').position === 'absolute' && getComputedStyle(node, '::after').inset === '0px' ? node.offsetParent : null;
      const box = (whole || measured(node)).getBoundingClientRect();
      if (box.width < target - .1 || box.height < target - .1) small.push(`${name(node)} ${Math.round(box.width)}×${Math.round(box.height)}`);
    }
    // A point just inside each edge of a control has to reach that control.
    for (const node of controls) {
      if (sentence(node) || node.matches('.header')) continue;
      node.scrollIntoView({block: 'center', inline: 'center', behavior: 'instant'});
      const {left, right, top, bottom} = node.getBoundingClientRect(), x = (left + right) / 2, y = (top + bottom) / 2;
      const missed = [[left + 3, y], [x, y], [right - 3, y], [x, top + 3], [x, bottom - 3]].filter(([x, y]) => { const hit = document.elementFromPoint(x, y); return !hit || !(node.contains(hit) || hit.contains(node) && hit.matches('label')); });
      if (missed.length) blocked.push(name(node));
    }
    scrollTo(0, 0);
    for (const node of root.querySelectorAll('*')) if (node.scrollLeft) node.scrollLeft = 0;

    const pixelDigits = new Set();
    for (const {node} of lines) if (/\d/.test([...node.childNodes].filter(at => at.nodeType === 3).map(at => at.data).join('')) && /^"?Silkscreen"?,/.test(style(node).fontFamily)) pixelDigits.add(name(node));
    const digits = new Set(), scrollers = [], orphans = [], broken = [];
    for (const {node} of lines) if (/\d/.test(node.textContent) && !style(node).fontVariantNumeric.includes('tabular-nums') && !/mono/i.test(style(node).fontFamily)) digits.add(name(node));
    for (const node of root.querySelectorAll('*')) if (!unseen(node) && scrolls(node) && node.scrollWidth > node.clientWidth + 1 && style(node).scrollbarWidth === 'none') scrollers.push(`${name(node)} hides ${node.scrollWidth - node.clientWidth}px`);
    for (const node of root.querySelectorAll('h1, h2, h3, p, figcaption')) {
      if (unseen(node) || !node.textContent.trim()) continue;
      const range = document.createRange(), rows = new Map(); range.selectNodeContents(node);
      for (const box of range.getClientRects()) { if (box.width < 1) continue; const key = Math.round((box.top + box.bottom) / 2 / 8), row = [...rows.keys()].find(at => Math.abs(at - key) < 2) ?? key; const old = rows.get(row) || [Infinity, -Infinity]; rows.set(row, [Math.min(old[0], box.left), Math.max(old[1], box.right)]); }
      const widths = [...rows.values()].map(([left, right]) => right - left);
      if (widths.length > 1 && widths.at(-1) < Math.max(...widths) * .14) orphans.push(name(node));
    }
    for (const image of document.images) if (image.complete && !image.naturalWidth && image.getAttribute('src')) broken.push(image.getAttribute('src').slice(0, 80));
    const found = {small, blocked, clipped: [...new Set(clipped)], outside: [...outside], overlap: [...overlap], digits: [...digits], pixelDigits: location.pathname.startsWith('/benchmarks') ? [] : [...pixelDigits], scrollers, orphans, broken,
      overflow: document.documentElement.scrollWidth > width ? [`${document.documentElement.scrollWidth - width}px`] : []};
    if (accessibility) found.axe = (await axe.run(scope ? root : document, {runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']})).violations.map(entry => `${entry.id}: ${entry.nodes.map(node => node.target).slice(0, 3).join(' | ')}`);
    return Object.fromEntries(Object.entries(found).filter(([, list]) => list.length));
  }, {scope, target, accessibility});
}

module.exports = {STATES, PHONE, DESKTOP, start, open, problems};
