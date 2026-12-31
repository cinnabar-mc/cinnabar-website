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
    // The generated handle rewrites match an encoded slash within the same path segment.
    if (url.pathname === '/profile/index.html' || url.pathname === '/profile/' || /^\/(?:@|%40)[^/]+\/?$/.test(url.pathname)) {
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
  assert.equal(get('description'), bio + '\nMaintainer · Partner · Contributor · Verified creator · Early adopter');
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

test('encoded public profile links personalize the same canonical page', async t => {
  const { request, calls } = site(t, () => Response.json(PUBLIC));
  for (const path of ['/%40River_31%2F', '/@River_31%2f', '/%40%52iver%5F31/']) {
    const response = await request(path + '?source=discord');
    assert.equal(response.status, 200);
    const get = metadata(await response.text());
    assert.equal(get('og:title'), '@River_31 · Cinnabar', path);
    assert.equal(get('og:url'), ORIGIN + '/@River_31');
    assert.match(get('og:image'), /^https:\/\/cinnabar\.gg\/@River_31\/og\.png\?v=[a-f0-9]{12}$/);
    const head = await request(path, 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.body, null);
    assert.equal(head.headers.get('cache-control'), 'no-store');
  }
  assert.deepEqual(calls.map(call => call.url), Array(6).fill(API + '/profiles/River_31'));
});

test('the Partner grant controls the label, gem and orchid accent', async t => {
  let badges = ['partner'];
  const { request } = site(t, () => Response.json({ ...PUBLIC, badges }));
  const readPreview = async () => metadata(await (await request('/@River_31')).text());
  const image = async () => card(await request('/@River_31/og.png'));

  const granted = await readPreview();
  assert.equal(granted('og:description'), 'Partner');
  assert.equal(granted('theme-color'), '#C850E8');
  const partner = await image();
  assert.equal(partner.pixel(1199, 3), 0xc850e8);

  badges = ['verified_creator', 'partner', 'partner'];
  const both = await readPreview();
  assert.equal(both('og:description'), 'Partner · Verified creator');
  assert.equal(both('theme-color'), '#C850E8');
  const bothMarks = await image();
  assert.ok(rowsOf(bothMarks.pixel, 0xc850e8).length);
  assert.ok(rowsOf(bothMarks.pixel, 0x78ca64).length);

  badges = ['verified_creator'];
  const creator = await readPreview();
  assert.equal(creator('og:description'), 'Verified creator');
  assert.equal(creator('theme-color'), '#2f7f96');
  const creatorMark = await image();
  assert.equal(creatorMark.pixel(1199, 3), 0x2f7f96);
  assert.ok(rowsOf(creatorMark.pixel, 0x78ca64).length);
  assert.equal(rowsOf(creatorMark.pixel, 0xc850e8).length, 0);

  badges = ['developer', 'contributor', 'early_adopter'];
  assert.equal((await image()).pixel(0, 0), 0x2f7f96);
});

test('card inputs including edits to an existing bio version the absolute preview image URL', async t => {
  let profile;
  const { request } = site(t, () => Response.json(profile));
  async function image(change) {
    profile = { ...PUBLIC, skin: { url: SKIN, slim: false }, ...change };
    return metadata(await (await request('/@river_31')).text())('og:image');
  }
  const original = await image({});
  assert.notEqual(await image({ bio: 'New bio' }), await image({ bio: 'Updated bio' }));
  for (const edit of [{ bio: 'New bio' }, { handle: 'RIVER_31' }, { badges: [] }, { banner: 'stars' }, { color: 'slate' },
    { member_since: null }, { skin: { url: SKIN, slim: true } }, { skin: { url: SKIN.replace(/a$/, 'b'), slim: false } }]) {
    assert.notEqual(await image(edit), original);
  }
});

for (const [name, reply, config] of [
  ['hidden', () => new Response('missing', { status: 404 })],
  ['redirected', () => Response.redirect('https://other.example/', 302)],
  ['private', () => new Response('private', { status: 403 })],
  ['unavailable', () => new Response('failure', { status: 503 })],
  ['oversized JSON', () => Response.json({ ...PUBLIC, bio: 'x'.repeat(64 * 1024) })],
  ['malformed', () => new Response('{')],
  ['missing handle', () => Response.json({ bio: 'private' })],
  ['invalid handle', () => Response.json({ handle: 42 })],
  ['timeout', () => { throw new DOMException('deadline', 'TimeoutError'); }],
  ['network failure', () => { throw new TypeError('offline'); }],
  ['preview', () => Response.json(PUBLIC), { ...CONFIG, backend: 'mock' }],
  ['missing API', () => Response.json(PUBLIC), { backend: 'http' }],
]) test(name + ' gives an unchanged shell and no image', async t => {
  const { request, calls } = site(t, reply, config);
  for (const path of ['/@River_31', '/%40River_31%2F']) {
    const html = await request(path);
    assert.equal(html.status, 200);
    assert.equal(html.headers.get('etag'), 'static');
    assert.equal(await html.text(), HTML);
  }
  assert.equal((await request('/@River_31/', 'HEAD')).body, null);
  for (const method of ['GET', 'HEAD']) {
    const image = await request('/@River_31/og.png?v=old', method);
    assert.equal(image.status, 404);
    assert.equal(image.headers.get('cache-control'), 'no-store');
    assert.equal(await image.text(), '');
  }
  assert.equal(calls.length, config ? 0 : 5);
});

test('unrelated requests reach Assets unchanged', async t => {
  const { request, assets, calls } = site(t, () => Response.json(PUBLIC));
  for (const target of ['/', '/downloads.js', '/profile/index.html', '/@ab', '/@abcdefghijklmnopq',
    '/@a-b', '/@river/og.png/', '/%40river/ogXpng', '/@river/more', '/@river//',
    '/@river%2Fog.png', '/@river%', '/@river']) {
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
  return { bytes, pixel, face: (x, y) => pixel(910 + x, 176 + y) };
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
  const scale = width === 128 ? 14 : 28;
  assert.equal(face(0, 0), opaque ? 0x123456 : 0xdeadbe);
  assert.equal(face(scale - 1, 0), opaque ? 0x123456 : 0xdeadbe);
  assert.equal(face(scale, 0), width === 128 ? 0x010056 : 0x123456);
  assert.equal(face(112, 112), width === 128 ? 0x080856 : 0x123456);
  assert.equal(face(223, 223), width === 128 ? 0x0f0f56 : 0x123456);
  assert.equal(face(224, 223), 0x0b0708);
  assert.equal(face(231, 223), 0x0b0708);
  assert.equal(face(232, 223), 0x4c3c39);
});

/** Frame test PNG chunks independently with Node's checksum implementation. */
function chunk(tag, body) {
  const bytes = Buffer.alloc(body.length + 12);
  bytes.writeUInt32BE(body.length);
  bytes.write(tag, 4);
  body.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), body.length + 8);
  return bytes;
}

/** Give deliberately invalid data correct framing so the decoder reaches the intended check. */
function skinPng(type, lines, width = 64, height = 32, palette) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = type;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    ...(palette ? [chunk('PLTE', palette)] : []),
    chunk('IDAT', deflateSync(lines)), chunk('IEND', Buffer.alloc(0))]);
}

/** Build greyscale and RGB scanlines with known predictor bytes, cycling all five PNG filters. */
function filteredSkin(type) {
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
  return skinPng(type, Buffer.from(lines));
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

test('excess inflation, impossible dimensions, bad CRC and short palettes fall back to the portrait', async t => {
  let skin, payload;
  const { request } = site(t, url => url.endsWith(SKIN) ? new Response(payload)
    : Response.json({ ...PUBLIC, skin }));
  const image = async () => Buffer.from(await (await request('/@River_31/og.png')).arrayBuffer());
  const fallback = await image();
  skin = { url: SKIN };
  const grey = Buffer.alloc(65 * 32);
  const badCrc = skinPng(0, grey);
  badCrc[32] ^= 1;
  for (const [name, value] of [
    ['zlib bomb', skinPng(0, Buffer.alloc(1024 * 1024))],
    ['huge IHDR', skinPng(0, grey, 60000, 60000)],
    ['bad IHDR checksum', badCrc],
    ['two-byte PLTE', skinPng(3, grey, 64, 32, Buffer.from([100, 50]))],
  ]) {
    payload = value;
    assert.deepEqual(await image(), fallback, name);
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

/** Collect the rows of solid text or gem pixels inside the stage. */
function rowsOf(pixel, color) {
  const rows = [];
  for (let y = 258; y < 630; y++) for (let x = 0; x < 900; x++) {
    if (pixel(x, y) === color) { rows.push(y); break; }
  }
  return rows;
}

test('each scene fits the widest handle and five ordered gems without chips', async t => {
  let banner;
  const { request } = site(t, () => Response.json({ ...PUBLIC, banner, handle: 'WWWWWWWWWWWWWWWW' }));
  const images = new Set();
  for (banner of ['ridge', 'crystals', 'stars', 'waves']) {
    const { bytes, pixel } = await card(await request('/@WWWWWWWWWWWWWWWW/og.png'));
    images.add(crc32(bytes));
    assert.equal(pixel(900, 342), 0x4c3c39);
    const [center] = rowsOf(pixel, 0xe3382c);
    assert.ok(center);
    const line = Array.from({ length: 900 }, (_, x) => pixel(x, center));
    const colors = [0xf6eee7, 0xff6254, 0x0e0506, 0xe3382c, 0xba1e18, 0xc850e8, 0xffc62e, 0x78ca64, 0x3ce0e8, 0xc8ffff];
    let previous = -1;
    for (const color of colors) {
      const x = line.indexOf(color);
      assert.ok(x > previous, color.toString(16));
      previous = x;
    }
    assert.ok(line.slice(-40).every(color => color === 0x0b0708));
    assert.ok(rowsOf(pixel, 0x127b8e)[0] > center);
    assert.deepEqual(rowsOf(pixel, 0x2e2423), []);
    assert.deepEqual(rowsOf(pixel, 0x151011), []);
    assert.equal(pixel(84, 52), 0xe34234);
    assert.equal(pixel(84, 56), 0xffa090);
    assert.equal(pixel(84, 76), 0x9e2418);
  }
  assert.equal(images.size, 4);
});

test('Archivo renders printable ASCII and punctuation, hiding unsupported bios only in the PNG', async t => {
  let bio;
  const { request } = site(t, () => Response.json({ ...PUBLIC, bio }));
  const image = async () => card(await request('/@River_31/og.png'));
  const empty = await image();
  for (bio of ['   ', 'English and 日本語', 'Minecraft 🪨', 'W'.repeat(150) + '😃']) {
    assert.deepEqual((await image()).bytes, empty.bytes);
    if (bio.trim()) assert.ok(metadata(await (await request('/@River_31')).text())('og:description').startsWith(bio));
  }
  const chars = Array.from({ length: 95 }, (_, i) => String.fromCharCode(i + 32)).join('') + '·—–’‘“”…';
  for (let i = 0; i < chars.length; i += 24) {
    bio = chars.slice(i, i + 24);
    const { pixel } = await image();
    const rows = rowsOf(pixel, 0xd8ccc3);
    assert.ok(rows.length > 0 && rows.at(-1) - rows[0] < 30);
    assert.ok(rows[0] > rowsOf(pixel, 0xf6eee7).at(-1));
    assert.ok(rows.at(-1) < rowsOf(pixel, 0xab9d93)[0]);
  }
  bio = '  Bedrock\tPvP\n&\u00a0performance  ';
  const normalized = await image();
  bio = 'Bedrock PvP & performance';
  assert.deepEqual((await image()).bytes, normalized.bytes);
});

test('long bios wrap at words and ellipsize the second line within the text column', async t => {
  let bio;
  const { request } = site(t, () => Response.json({ ...PUBLIC, bio }));
  const image = async () => card(await request('/@River_31/og.png'));
  const first = 'W'.repeat(28);
  bio = first + ' ' + 'W'.repeat(80);
  const { bytes, pixel } = await image();
  const rows = rowsOf(pixel, 0xd8ccc3);
  assert.ok(rows.at(-1) - rows[0] > 40);
  for (const y of rows) for (let x = 856; x < 900; x++) assert.equal(pixel(x, y), 0x0b0708);
  bio = first + ' ' + 'W'.repeat(29) + '…';
  assert.deepEqual((await image()).bytes, bytes);
  bio = 'W'.repeat(100);
  const unbroken = await image();
  bio = 'W'.repeat(30) + ' ' + 'W'.repeat(29) + '…';
  assert.deepEqual((await image()).bytes, unbroken.bytes);
  bio = first + ' ' + first + ' performance';
  const wrapped = await image();
  bio = first + ' ' + first + '…';
  assert.deepEqual((await image()).bytes, wrapped.bytes);
});

test('a hidden date leaves just the link below a centered, antialiased name without badges', async t => {
  let since;
  const { request } = site(t, () => Response.json({ handle: 'cqdet', member_since: since }));
  const image = async () => card(await request('/@cqdet/og.png'));
  const { pixel } = await image();
  const row = y => Array.from({ length: 800 }, (_, x) => pixel(x, y));
  assert.ok(new Set(row(410)).size > 6);
  assert.ok(row(500).includes(0xab9d93));
  assert.ok(row(500).slice(320).every(color => color === 0x0b0708));
  assert.ok(row(558).every(color => color === 0x0b0708));
  since = '2026-12-17';
  const dated = await image();
  assert.ok(Array.from({ length: 250 }, (_, x) => dated.pixel(320 + x, 500)).includes(0xab9d93));
});
