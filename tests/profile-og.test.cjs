const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { crc32, deflateSync } = require('node:zlib');
const { parseHTML } = require('linkedom');
const sharp = require('sharp');

const ORIGIN = 'https://cinnabar.gg', API = 'https://profiles.example/v1';
const SKIN = '/v1/profiles/skins/' + 'a'.repeat(64);
const HTML = fs.readFileSync(path.join(__dirname, '../dist/profile/index.html'), 'utf8');
const PUBLIC = {
  handle: 'River_31', banner: 'ridge', color: 'tide', member_since: '2026-12-17',
  badges: ['partner', 'contributor', 'developer', 'verified_creator', 'early_adopter', 'future', 'partner'],
};
const CONFIG = { backend: 'http', api_url: API };
let worker;
test.before(async () => { worker = (await import('../worker.mjs')).default; });

/** Supply real generated page markup and track every lookup through the two fetch boundaries. */
function site(t, reply, config = CONFIG, redirect = false) {
  const assets = [], calls = [];
  const env = { ASSETS: { async fetch(input) {
    assets.push(input);
    const url = new URL(input.url || input);
    if (url.pathname === '/downloads.js') {
      return new Response('window.CINNABAR_DOWNLOADS = ' + JSON.stringify({ marketplace: config }) + ';\n');
    }
    if (redirect && url.pathname === '/profile/index.html') return Response.redirect(ORIGIN + '/profile/', 307);
    if (url.pathname === '/profile/index.html' || url.pathname === '/profile/') {
      return new Response(HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8', ETag: 'static' } });
    }
    return new Response('asset');
  } } };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url: String(url), init });
    return reply(String(url), init);
  });
  return { assets, calls, request: (target, method = 'GET') =>
    worker.fetch(target instanceof Request ? target : new Request(ORIGIN + target, { method }), env) };
}

/** Fail for missing or duplicate tags, including the static defaults. */
function metadata(html) {
  const { document } = parseHTML(html);
  return key => {
    const nodes = document.head.querySelectorAll('meta[name="' + key + '"], meta[property="' + key + '"]');
    assert.equal(nodes.length, 1, key);
    return nodes[0].getAttribute('content');
  };
}

test('personalizes the generated head, escapes user text, and keeps the page body and robots policy', async t => {
  const bio = '"><script>alert(\'X\') & $&</script>';
  const { request, calls, assets } = site(t, () => Response.json({ ...PUBLIC, bio: ' \t' + bio + '\n  ' }), CONFIG, true);
  const response = await request('/%40river_31/?source=discord');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('etag'), null);
  const html = await response.text(), get = metadata(html);
  assert.equal(html.split('<body>')[1], HTML.split('<body>')[1]);
  assert.ok(!html.includes('<script>alert'));
  assert.ok(html.includes('&quot;&gt;&lt;script&gt;alert(&#39;X&#39;) &amp; $&amp;&lt;/script&gt;'));
  assert.equal(parseHTML(html).document.title, '@River_31 · Cinnabar');
  assert.equal(get('theme-color'), '#C850E8');
  assert.equal(get('robots'), 'noindex, follow');
  assert.equal(get('og:url'), ORIGIN + '/@River_31');
  assert.equal(get('og:image:type'), 'image/png');
  assert.equal(get('og:image:width'), '1200');
  assert.equal(get('og:image:height'), '630');
  assert.equal(get('twitter:card'), 'summary_large_image');
  assert.match(get('og:image'), /^https:\/\/cinnabar\.gg\/@River_31\/og\.png\?v=[a-f0-9]{12}$/);
  assert.equal(get('description'), bio + '\nDeveloper · Partner · Contributor · Verified creator · Early adopter');
  for (const name of ['og', 'twitter']) {
    assert.equal(get(name + ':title'), '@River_31 · Cinnabar');
    assert.equal(get(name + ':description'), get('description'));
    assert.equal(get(name + ':image'), get('og:image'));
    assert.equal(get(name + ':image:alt'), '@River_31’s Cinnabar profile');
  }
  for (const target of ['/@River_31', '/%40River_31/og.png']) {
    const head = await request(target, 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.body, null);
    assert.equal(head.headers.get('cache-control'), 'no-store');
  }
  assert.equal(assets.filter(url => url.pathname === '/downloads.js').length, 1);
  assert.equal(calls[0].url, API + '/profiles/river_31');
  assert.equal(calls.length, 3);
  assert.equal(calls[0].init.credentials, 'omit');
  assert.equal(calls[0].init.redirect, 'error');
  assert.ok(calls[0].init.signal instanceof AbortSignal);
});

test('non-partner colors follow the rendered theme rules and empty profiles keep the generic description', async t => {
  let color;
  const { request } = site(t, () => Response.json({ handle: 'River', color }));
  const css = fs.readFileSync(path.join(__dirname, '../dist/profile.css'), 'utf8');
  const themes = [...css.matchAll(/\.theme-(\w+) \{ --theme: (#[\da-fA-F]+);/g)];
  assert.equal(themes.length, 6);
  for (const [, name, value] of [...themes, ['', 'constructor', themes[0][2]]]) {
    color = name;
    const get = metadata(await (await request('/@river')).text());
    assert.equal(get('theme-color'), value);
    assert.equal(get('description'), 'A Cinnabar player’s public profile.');
  }
});

test('only card inputs version the absolute preview image URL', async t => {
  let profile;
  const { request } = site(t, () => Response.json(profile));
  async function image(change) {
    profile = { ...PUBLIC, skin: { url: SKIN, slim: false }, ...change };
    return metadata(await (await request('/@river_31')).text())('og:image');
  }
  const original = await image({});
  assert.equal(await image({ bio: 'New bio' }), original);
  for (const edit of [{ handle: 'RIVER_31' }, { badges: [] }, { banner: 'stars' }, { color: 'slate' },
    { member_since: null }, { skin: { url: SKIN, slim: true } }, { skin: { url: SKIN.replace(/a$/, 'b'), slim: false } }]) {
    assert.notEqual(await image(edit), original);
  }
});

for (const [name, reply, config] of [
  ['hidden', () => new Response('missing', { status: 404 })],
  ['redirected', () => Response.redirect('https://other.example/', 302)],
  ['private', () => new Response('private', { status: 403 })],
  ['unavailable', () => new Response('failure', { status: 503 })],
  ['malformed', () => new Response('{')],
  ['missing handle', () => Response.json({ bio: 'private' })],
  ['invalid handle', () => Response.json({ handle: 42 })],
  ['timeout', () => { throw new DOMException('deadline', 'TimeoutError'); }],
  ['network failure', () => { throw new TypeError('offline'); }],
  ['preview', () => Response.json(PUBLIC), { ...CONFIG, backend: 'mock' }],
  ['missing API', () => Response.json(PUBLIC), { backend: 'http' }],
]) test(name + ' gives an unchanged shell and no image', async t => {
  const { request, calls } = site(t, reply, config);
  const html = await request('/@River_31');
  assert.equal(html.status, 200);
  assert.equal(html.headers.get('etag'), 'static');
  assert.equal(await html.text(), HTML);
  assert.equal((await request('/@River_31/', 'HEAD')).body, null);
  for (const method of ['GET', 'HEAD']) {
    const image = await request('/@River_31/og.png?v=old', method);
    assert.equal(image.status, 404);
    assert.equal(image.headers.get('cache-control'), 'no-store');
    assert.equal(await image.text(), '');
  }
  assert.equal(calls.length, config ? 0 : 4);
});

test('unrelated requests reach Assets unchanged', async t => {
  const { request, assets, calls } = site(t, () => Response.json(PUBLIC));
  for (const target of ['/', '/downloads.js', '/profile/index.html', '/@ab', '/@abcdefghijklmnopq',
    '/@a-b', '/@river/og.png/', '/%40river/ogXpng', '/@river/more', '/@river//', '/@river%2F', '/@river']) {
    const input = new Request(ORIGIN + target, { method: target === '/@river' ? 'POST' : 'GET' });
    await request(input);
    assert.equal(assets.at(-1), input);
  }
  assert.equal(calls.length, 0);
});


/** Paint diagnostic texels on the face and hat, leaving the rest transparent or legacy black. */
async function fixture(width, height, opaque, indexed) {
  const face = width / 8, pixels = Buffer.alloc(width * height * 4);
  if (opaque) for (let p = 3; p < pixels.length; p += 4) pixels[p] = 255;
  for (let y = 0; y < face; y++) for (let x = 0; x < face; x++) {
    const offset = ((y + face) * width + x + face) * 4;
    pixels.writeUInt32BE(width === 128 ? ((x << 24) | (y << 16) | 0x56ff) : 0x123456ff, offset);
  }
  if (!opaque) pixels.writeUInt32BE(0xdeadbeff, (face * width + 5 * face) * 4);
  const png = await sharp(pixels, { raw: { width, height, channels: 4 } })
    .png({ palette: indexed, colours: 256, adaptiveFiltering: true }).toBuffer();
  assert.equal(png[24], 8);
  assert.equal(png[25], indexed ? 3 : 6);
  return png;
}

/** Decode the actual response with an independent PNG implementation. */
async function card(response) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('content-security-policy'), "default-src 'none'; sandbox");
  const bytes = Buffer.from(await response.arrayBuffer());
  const image = sharp(bytes);
  const { format, width, height } = await image.metadata();
  assert.deepEqual([format, width, height], ['png', 1200, 630]);
  const raw = await image.removeAlpha().raw().toBuffer();
  const pixel = (x, y) => raw.readUIntBE((y * width + x) * 3, 3);
  return { bytes, pixel, face: (x, y) => pixel(876 + x, 132 + y) };
}

for (const [name, width, height, opaque, indexed] of [
  ['RGBA', 64, 64, false, false], ['indexed', 64, 64, false, true], ['HD', 128, 128, false, false],
  ['legacy transparent', 64, 32, false, false], ['legacy opaque', 64, 32, true, false],
]) test(name + ' skin samples both front layers at whole pixel scales', async t => {
  const png = await fixture(width, height, opaque, indexed);
  const { request, calls } = site(t, url => url.endsWith(SKIN) ? new Response(png)
    : Response.json({ ...PUBLIC, skin: { url: SKIN } }));
  const { face, pixel } = await card(await request('/%40river_31/og.png?v=test'));
  assert.equal(calls[1].url, new URL(SKIN, API).href);
  assert.equal(calls[1].init.redirect, 'error');
  assert.equal(calls[1].init.credentials, 'omit');
  assert.ok(calls[1].init.signal instanceof AbortSignal);
  assert.equal(pixel(0, 0), 0xc850e8);
  assert.equal(face(0, 0), opaque ? 0x0b0708 : 0xdeadbe);
  assert.equal(face(width === 128 ? 15 : 31, 0), opaque ? 0x0b0708 : 0xdeadbe);
  assert.equal(face(width === 128 ? 16 : 32, 0), 0x0b0708);
  assert.equal(face(128, 128), width === 128 ? 0x080856 : 0x123456);
  assert.equal(face(239, 239), width === 128 ? 0x0f0f56 : 0x123456);
  assert.equal(face(240, 239), 0x0b0708);
});

/** Build greyscale and RGB scanlines with known predictor bytes, cycling all five PNG filters. */
function filteredSkin(type) {
  function chunk(tag, body) {
    const bytes = Buffer.alloc(body.length + 12);
    bytes.writeUInt32BE(body.length);
    bytes.write(tag, 4);
    body.copy(bytes, 8);
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), body.length + 8);
    return bytes;
  }
  const color = { 0: [99], 2: [99, 20, 80], 4: [99, 255] }[type];
  const lines = [];
  for (let y = 0; y < 32; y++) {
    const filter = y % 5;
    const line = [filter];
    for (let x = 0; x < 64; x++) for (const channel of color) {
      const a = x ? channel : 0, b = y ? channel : 0;
      line.push(channel - [0, a, b, (a + b) >> 1, a || b][filter]);
    }
    lines.push(...line);
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.from([0, 0, 0, 64, 0, 0, 0, 32, 8, type, 0, 0, 0])),
    chunk('IDAT', deflateSync(Buffer.from(lines))), chunk('IEND', Buffer.alloc(0))]);
}

test('grayscale, RGB and grayscale-alpha decode each scanline filter', async t => {
  let skin;
  const { request } = site(t, url => url.endsWith(SKIN) ? new Response(skin)
    : Response.json({ ...PUBLIC, skin: { url: SKIN } }));
  for (const type of [0, 2, 4]) {
    skin = filteredSkin(type);
    const { face } = await card(await request('/@river_31/og.png'));
    for (let y = 0; y < 8; y++) assert.equal(face(128, 16 + 28 * y), type === 2 ? 0x631450 : 0x636363);
  }
});

test('missing, unsafe, corrupt and oversized skins keep the deterministic theme portrait', async t => {
  let skin, reply;
  const { request, calls } = site(t, url => url.endsWith(SKIN) ? reply() : Response.json({ ...PUBLIC, skin }));
  const image = async () => card(await request('/@River_31/og.png'));
  const baseline = await image();
  assert.equal(baseline.face(64, 80), 0x2f7f96);
  for (const url of ['https://evil.example' + SKIN, '//' + SKIN, SKIN + '?extra', SKIN.toUpperCase(),
    SKIN.slice(0, -1), SKIN + '0', '/v1/profiles/skins/../other', [SKIN]]) {
    skin = { url };
    assert.deepEqual((await image()).bytes, baseline.bytes);
  }
  assert.equal(calls.filter(call => !call.url.endsWith('/profiles/River_31')).length, 0);
  skin = { url: SKIN };
  const valid = await fixture(64, 64, false, false);
  for (reply of [() => new Response('broken'), () => new Response(valid.subarray(0, -5)),
    () => new Response(Buffer.concat([valid, Buffer.alloc(65537 - valid.length)])),
    () => Response.redirect('https://other.example/', 307),
    () => new Response(valid, { status: 404 }), () => { throw new TypeError('offline'); }]) {
    assert.deepEqual((await image()).bytes, baseline.bytes);
  }
});

test('a runtime without redirect:error requests manual handling and rejects redirected skins', async t => {
  const { renderCard } = await import('../profile-og.mjs?manual');
  const NativeRequest = Request;
  t.mock.method(globalThis, 'Request', function (url, init) {
    if (init?.redirect === 'error') throw new TypeError('unsupported redirect mode');
    return new NativeRequest(url, init);
  });
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.redirect('https://other.example/', 302));
  const result = await renderCard({ ...PUBLIC, skin: { url: SKIN } }, API);
  assert.deepEqual(result, await renderCard(PUBLIC, API));
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(fetch.mock.calls[0].arguments[1].redirect, 'manual');
});

test('each scene fits the longest name with both marks and a second row of badges', async t => {
  let banner;
  const { request } = site(t, () => Response.json({ ...PUBLIC, banner, handle: 'WWWWWWWWWWWWWWWW' }));
  const images = new Set();
  for (banner of ['ridge', 'crystals', 'stars', 'waves']) {
    const { bytes, pixel } = await card(await request('/@WWWWWWWWWWWWWWWW/og.png'));
    images.add(crc32(bytes));
    assert.equal(pixel(856, 342), 0x4c3c39);
    assert.equal(pixel(48, 544), 0x539bae);
    assert.equal(pixel(48, 576), 0x2e2423);
  }
  assert.equal(images.size, 4);
});
