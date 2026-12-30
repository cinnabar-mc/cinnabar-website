// The profile viewer's five-tone landscapes, marks and fallback portrait on an integer grid.
const GROUND = 0x0b0708, INK = 0xf6eee7, QUIET = 0xab9d93, LINE = 0x2e2423;
const THEMES = {
  cinnabar: '#B8281E', amber: '#c07a1f', moss: '#5f8a3a', tide: '#2f7f96', dusk: '#8a4f9e', slate: '#6c7688',
};
const ORCHID = [0xf5baff, 0xc850e8, 0x801e9e], GOLD = [0xfff6cf, 0xffc62e, 0xb06f0c];
const MARKS = { partner: ORCHID, contributor: GOLD };
export const BADGES = {
  developer: 'Developer', partner: 'Partner', contributor: 'Contributor',
  verified_creator: 'Verified creator', early_adopter: 'Early adopter',
};

/** Resolve known awards once each, in display order. */
export function awards(profile) {
  return Object.keys(BADGES).filter(key => Array.isArray(profile.badges) && profile.badges.includes(key));
}

const theme = color => Object.hasOwn(THEMES, color) ? THEMES[color] : THEMES.cinnabar;
export const accent = profile => awards(profile).includes('partner') ? '#C850E8' : theme(profile.color);

/** Mix packed RGB channels with the same rounding as the profile canvas. */
function mix(from, to, amount) {
  let result = 0;
  for (const shift of [16, 8, 0]) {
    const a = (from >> shift) & 255, b = (to >> shift) & 255;
    result |= Math.round(a + (b - a) * amount) << shift;
  }
  return result;
}

const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});

/** PNG checksums cover the chunk type and payload. */
function crc(bytes) {
  let value = -1;
  for (let i = 0; i < bytes.length; i++) value = (value >>> 8) ^ crcTable[(value ^ bytes[i]) & 255];
  return ~value >>> 0;
}

/** Frame one PNG chunk in network byte order. */
function chunk(type, data) {
  const bytes = new Uint8Array(data.length + 12), view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  bytes.set(new TextEncoder().encode(type), 4);
  bytes.set(data, 8);
  view.setUint32(data.length + 8, crc(bytes.subarray(4, -4)));
  return bytes;
}

/** Stop reading when either the compressed or inflated byte budget is exceeded. */
async function readLimited(stream, limit) {
  const bytes = new Uint8Array(limit);
  let length = 0;
  for await (const piece of stream) {
    if (length + piece.length > limit) throw new Error('Oversized skin');
    bytes.set(piece, length);
    length += piece.length;
  }
  return bytes.subarray(0, length);
}

/** Nearest neighbour predictor from the PNG scanline specification. */
function paeth(a, b, c) {
  const x = Math.abs(b - c), y = Math.abs(a - c), z = Math.abs(a + b - 2 * c);
  return x <= y && x <= z ? a : y <= z ? b : c;
}

/** Decode supported skin sizes and return an RGBA sampler for the two face layers. */
async function decode(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (!signature.every((value, i) => bytes[i] === value)) throw new Error('Invalid PNG');
  const data = [];
  let width, height, type, channels, palette, alpha, end = false;
  for (let at = 8; at < bytes.length;) {
    const length = view.getUint32(at), next = at + 12 + length;
    if (next > bytes.length || crc(bytes.subarray(at + 4, next - 4)) !== view.getUint32(next - 4)) {
      throw new Error('Invalid PNG chunk');
    }
    const tag = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, next - 4);
    if (at === 8 && tag === 'IHDR' && length === 13) {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      type = body[9];
      channels = [1, 0, 3, 1, 2, 0, 4][type];
      if (!((width === 64 && (height === 32 || height === 64)) || (width === 128 && height === 128))
        || body[8] !== 8 || !channels || body[10] || body[11] || body[12]) throw new Error('Unsupported skin');
    } else if (tag === 'PLTE') palette = body;
    else if (tag === 'tRNS') alpha = body;
    else if (tag === 'IDAT') data.push(body);
    else if (tag === 'IEND') { end = length === 0; break; }
    else if (tag[0] === tag[0].toUpperCase()) throw new Error('Unknown critical PNG chunk');
    at = next;
  }
  if (!width || !end || !data.length || (type === 3 && !palette)) throw new Error('Incomplete PNG');
  const stride = width * channels + 1, size = stride * height;
  const raw = await readLimited(new Blob(data).stream().pipeThrough(new DecompressionStream('deflate')), size);
  if (raw.length !== size) throw new Error('Incomplete scanlines');
  for (let row = 0; row < size; row += stride) {
    const filter = raw[row];
    if (filter > 4) throw new Error('Unknown PNG filter');
    if (!filter) continue;
    for (let i = row + 1; i < row + stride; i++) {
      const left = i > row + channels ? raw[i - channels] : 0;
      const up = row ? raw[i - stride] : 0;
      const diagonal = row && i > row + channels ? raw[i - stride - channels] : 0;
      raw[i] += filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : paeth(left, up, diagonal);
    }
  }

  function pixel(x, y) {
    const i = y * stride + 1 + x * channels, v = raw[i];
    if (type === 3) {
      if (v * 3 + 2 >= palette.length) throw new Error('Missing palette entry');
      return [palette[v * 3], palette[v * 3 + 1], palette[v * 3 + 2], alpha?.[v] ?? 255];
    }
    if (type === 4) return [v, v, v, raw[i + 1]];
    if (type === 6) return raw.subarray(i, i + 4);
    const invisible = alpha && alpha.length === channels * 2
      && alpha.every((byte, j) => byte === (j % 2 ? raw[i + (j >> 1)] : 0));
    return [v, type ? raw[i + 1] : v, type ? raw[i + 2] : v, invisible ? 0 : 255];
  }
  let hat = height !== 32;
  for (let y = 0; !hat && y < 16; y++) {
    for (let x = 32; x < 64; x++) if (pixel(x, y)[3] < 255) { hat = true; break; }
  }
  return { pixel, hat, face: width / 8 };
}

let redirect;
/** Workerd lacks redirect:error. In manual mode callers likewise accept only a direct 200. */
export function publicFetch(url, timeout) {
  if (!redirect) {
    try { redirect = new Request(url, { redirect: 'error' }).redirect; }
    catch { redirect = 'manual'; }
  }
  return fetch(url, { credentials: 'omit', redirect, signal: AbortSignal.timeout(timeout) });
}

/** Restrict anonymous skin requests to public content-addressed paths on the API origin. */
async function skinFace(path, origin) {
  if (typeof path !== 'string' || !/^\/v1\/profiles\/skins\/[a-f0-9]{64}$/.test(path)) return;
  const response = await publicFetch(new URL(path, origin), 2000);
  if (response.status === 200) return decode(await readLimited(response.body, 64 * 1024));
}

/** Draw the base at 112 and the outer layer at 128, both centred on whole pixels. */
function drawSkin(box, { pixel, hat, face }) {
  for (const outer of hat ? [false, true] : [false]) {
    const scale = (outer ? 128 : 112) / face, start = outer ? 0 : 8;
    for (let y = 0; y < face; y++) for (let x = 0; x < face; x++) {
      const [r, g, b, a] = pixel((outer ? 5 : 1) * face + x, face + y);
      if (a) box(start + x * scale, start + y * scale, scale, scale, (r << 16) | (g << 8) | b, a);
    }
  }
}

const WIDTH = 320, HEIGHT = 72;

/** A small repeatable random source, so a banner looks the same on every visit. */
function random(seed) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
}

/** Scatter stars with occasional stepped flares. */
function sky(box, count, height) {
  const next = random(21);
  for (let i = 0; i < count; i++) {
    const x = 2 + Math.floor(next() * (WIDTH - 4)), y = 2 + Math.floor(next() * (height - 4));
    if (i % 13 === 0) { box(x - 2, y, 5, 1, 3); box(x, y - 2, 1, 5, 3); }
    box(x, y, 1, 1, i % 3 ? 4 : 2);
  }
}

/** Cut the disc into horizontal pixel runs. */
function moon(box, x, y, radius) {
  for (let row = -radius; row <= radius; row++) {
    const half = Math.round(Math.sqrt((radius + 0.25) ** 2 - row ** 2));
    box(x - half, y + row, half * 2 + 1, 1, 4);
  }
}

/** Pixel scenes use five solid tones of the profile colour, darkest first. */
const BANNERS = {
  ridge(box) {
    sky(box, 64, 31);
    moon(box, 202, 24, 13);
    for (const [x, y, w] of [[18, 24, 34], [99, 15, 22], [168, 28, 32], [211, 21, 23], [250, 31, 45]]) {
      box(x, y, w, 2, 2); box(x + 7, y - 2, Math.floor(w / 2), 2, 2);
    }
    const next = random(51);
    // Each ridge follows its own skyline. The sun catches the left faces of the peaks.
    const peaks = [[39, 24, 35, 18, 37, 29, 41, 34, 17, 32, 23],
      [46, 38, 47, 42, 27, 44, 49, 41, 34, 44, 39], [48, 56, 54, 63, 55, 50, 59, 57, 49, 45, 57]];
    peaks.forEach((points, layer) => {
      for (let x = 0; x < WIDTH; x += 2) {
        const i = Math.floor(x / 32), slope = points[i + 1] - points[i];
        const y = Math.round(points[i] + slope * (x % 32) / 32 + next() * 2);
        box(x, y, 2, HEIGHT - y, 2 - layer);
        if (layer < 2 && slope < 0) box(x, y, 2, 1 + Math.floor(next() * 5), 3 - layer);
        if (layer === 2 && next() < .36) {
          const top = y - 4 - Math.floor(next() * 12);
          box(x, top, 1, y - top, 0);
          for (let j = 1; j < 4; j++) box(x - j, top + 3 * j, 2 * j + 1, 2, 0);
        }
      }
    });
  },
  crystals(box) {
    sky(box, 45, 50);
    const next = random(5);
    for (let root = 0; root < WIDTH; root += 42) {
      for (const [lean, height, width] of [[-.7, 26, 5], [.65, 34, 6], [.15, 48, 9], [-.2, 17, 5]]) {
        const tall = height + Math.floor(next() * 15);
        for (let up = 1; up <= tall; up++) {
          const half = Math.min(width, Math.ceil((tall + 1 - up) / 2));
          const x = root + Math.round(up * lean), y = HEIGHT - up;
          box(x - half, y, half, 1, up > tall - width * 2 ? 4 : 3);
          box(x, y, half, 1, up > tall - width * 2 ? 2 : 1);
          box(x - half, y, 1, 1, 4);
        }
      }
    }
  },
  stars(box) {
    sky(box, 155, HEIGHT);
    moon(box, 211, 32, 19);
    for (const [x, y, w] of [[199, 26, 5], [206, 40, 7], [220, 30, 4]]) box(x, y, w, 3, 3);
    for (const [x, y] of [[56, 23], [114, 48], [263, 34]]) {
      for (let i = 0; i < 14; i++) box(x + i * 2, y - i, 3, 2, 3 - Math.floor(i / 5));
      box(x - 1, y, 4, 3, 4);
    }
  },
  waves(box) {
    moon(box, 129, 20, 14);
    for (let row = 0; row < 5; row++) for (let x = 0; x < WIDTH; x += 2) {
      const angle = x * .07 + row * 1.7;
      const y = 23 + row * 10 + Math.round(5 * Math.sin(angle) + 2 * Math.cos(angle * 2));
      const tone = Math.max(0, 3 - row);
      box(x, y, 2, HEIGHT - y, tone);
      box(x, y, 2, 2, Math.sin(angle) < -.6 ? 4 : tone + 1);
      if ((x + row * 2) % 26 === 0) box(x, y + 5, 6, 1, tone + 1);
    }
  },
};

/** A handle seeds the face and fringe. Only the headband follows the chosen colour. */
function portrait(paint, handle, tones) {
  const next = random([...handle.toLowerCase()].reduce((seed, c) => (seed * 31 + c.charCodeAt(0)) >>> 0, 0));
  const pick = colors => colors[Math.floor(next() * colors.length)];
  const [skin, shade] = pick([[0xefb789, 0xb87651], [0xb57550, 0x81472e], [0xf4ccaa, 0xcd916b], [0x89563d, 0x603523]]);
  const [hair, light] = pick([[0x271c21, 0x503239], [0x37221a, 0x74432b], [0x252433, 0x47445d]]);
  paint(0, 0, 16, 16, hair);
  paint(1, 6, 14, 10, shade); paint(2, 7, 12, 8, skin);
  for (let x = 0; x < 16; x += 2) {
    paint(x, Math.floor(next() * 2), 2, 1 + Math.floor(next() * 3), light);
    paint(x, 6, 2, Math.floor(next() * 3), hair);
  }
  paint(0, 4, 16, 2, tones[3]); paint(2, 3, 12, 1, tones[4]);
  paint(1, 4, 2, 2, tones[2]); paint(11, 4, 3, 1, tones[4]);
  for (const x of [3, 10]) {
    paint(x, 9, 3, 1, shade); paint(x, 10, 3, 2, 0xfff6ed);
    paint(x === 3 ? 4 : 10, 10, 2, 2, hair);
  }
  paint(7, 12, 2, 1, shade); paint(6, 14, 4, 1, shade);
}

// Original bitmap lettering. Each byte is one column, with the top pixel in bit zero.
const GLYPHS = {
  A: '7e0909097e', B: '7f49494936', C: '3e41414122', D: '7f4141413e', E: '7f49494941',
  F: '7f09090901', G: '3e4149497a', H: '7f0808087f', I: '417f41', J: '2040413f01',
  K: '7f08142241', L: '7f40404040', M: '7f020c027f', N: '7f0408107f', O: '3e4141413e',
  P: '7f09090906', Q: '3e4151215e', R: '7f09192946', S: '2649494932', T: '01017f0101',
  U: '3f4040403f', V: '1f2040201f', W: '7f2018207f', X: '6314081463', Y: '0304780403', Z: '6151494543',
  a: '2054545478', b: '7f48444438', c: '3844444420', d: '384444487f', e: '3854545418',
  f: '087e0901', g: '18a4a4a47c', h: '7f08040478', i: '447d40', j: '4080847d',
  k: '7f102844', l: '417f40', m: '7c04780478', n: '7c08040478', o: '3844444438',
  p: 'fc24242418', q: '18242424fc', r: '7c080404', s: '4854545420', t: '043f4440',
  u: '3c4040207c', v: '1c2040201c', w: '3c4030403c', x: '4428102844', y: '1ca0a0a07c', z: '4464544c44',
  0: '3e5149453e', 1: '427f40', 2: '4261514946', 3: '2241494936', 4: '1814127f10',
  5: '2745454539', 6: '3e49494932', 7: '0171090503', 8: '3649494936', 9: '264949493e',
  '@': '3e415d555d511e', '.': '6060', '/': '6010080403', '_': '4040404040', ' ': '000000',
};
const letters = Object.fromEntries(Object.entries(GLYPHS).map(([key, glyph]) =>
  [key, glyph.match(/../g).map(byte => parseInt(byte, 16))]));
const measure = text => [...text].reduce((width, c) => width + letters[c].length + 1, -1);

const DIAMOND = ['...1...', '..121..', '.11221.', '1222223', '.33233.', '..333..', '...3...'];
const EMBLEMS = {
  developer: [[0xcd5340, INK], [
    '............', '111111111111', '111111111111', '1..........1', '1.2........1', '1..2.......1',
    '1...2......1', '1..2.......1', '1.2...2222.1', '1..........1', '111111111111', '............',
  ]],
  partner: [ORCHID, DIAMOND],
  contributor: [GOLD, [
    '............', '............', '..111111....', '.12222221...', '.12222222...', '...22.3222..',
    '.....33.22..', '....33...22.', '...33....22.', '..33........', '.33.........', '............',
  ]],
  verified_creator: [[0x539bae, 0xd8fbff], [
    '....1111....', '..11111111..', '.1111111111.', '.1111111121.', '111111112211', '112211122211',
    '112221222111', '112222221111', '.1122221111.', '.1112211111.', '..11111111..', '....1111....',
  ]],
  early_adopter: [[0xd8ccc3, 0xd78363], [
    '..11111111..', '..1......1..', '..1......1..', '..1.2222.1..', '...122221...', '.....22.....',
    '.....22.....', '...1....1...', '..1..22..1..', '..1.2222.1..', '..1......1..', '..11111111..',
  ]],
};

/** Small palettes use indexed PNG. Detailed HD skins can require true colour. */
async function encode(pixels, colors) {
  const indexed = colors.length <= 256;
  const header = new Uint8Array(13), dimensions = new DataView(header.buffer);
  dimensions.setUint32(0, 1200);
  dimensions.setUint32(4, 630);
  header[8] = 8;
  header[9] = indexed ? 3 : 2;
  const stride = 1200 * (indexed ? 1 : 3) + 1, rows = new Uint8Array(stride * 630);
  for (let y = 0; y < 315; y++) {
    const row = y * 2 * stride;
    let p = row + 1;
    for (let x = 0; x < 600; x++) {
      const index = pixels[y * 600 + x];
      if (indexed) rows[p++] = rows[p++] = index;
      else {
        const rgb = colors[index];
        for (let i = 0; i < 2; i++) {
          rows[p++] = rgb >> 16; rows[p++] = rgb >> 8; rows[p++] = rgb;
        }
      }
    }
    rows.copyWithin(row + stride, row, row + stride);
  }
  const parts = [signature, chunk('IHDR', header)];
  if (indexed) parts.push(chunk('PLTE', new Uint8Array(colors.flatMap(rgb => [rgb >> 16, rgb >> 8, rgb]))));
  const stream = new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate'));
  parts.push(chunk('IDAT', new Uint8Array(await new Response(stream).arrayBuffer())), chunk('IEND', new Uint8Array()));
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

/** Paint the profile in whole logical pixels before encoding at double resolution. */
export async function renderCard(profile, apiOrigin) {
  const pixels = new Uint16Array(600 * 315), palette = new Map([[GROUND, 0]]), colors = [GROUND];
  const base = parseInt(theme(profile.color).slice(1), 16);
  const tones = [.13, .37, .67, 1, 1.68].map(t => t <= 1 ? mix(GROUND, base, t) : mix(base, INK, t - 1));
  const badges = awards(profile);

  /** Intern flat fills and clip landscape features that cross the canvas edge. */
  function box(x, y, w, h, rgb, alpha = 255) {
    const left = Math.max(0, x), right = Math.min(600, x + w);
    if (left >= right) return;
    if (alpha !== 255) {
      for (let j = y; j < y + h; j++) for (let i = left; i < right; i++) {
        box(i, j, 1, 1, mix(colors[pixels[j * 600 + i]], rgb, alpha / 255));
      }
      return;
    }
    if (!palette.has(rgb)) palette.set(rgb, colors.push(rgb) - 1);
    const index = palette.get(rgb);
    for (let j = Math.max(0, y); j < Math.min(315, y + h); j++) pixels.fill(index, j * 600 + left, j * 600 + right);
  }

  function label(text, x, y, size, color) {
    for (const c of text) {
      for (const column of letters[c]) {
        for (let j = 0; j < 8; j++) if (column & (1 << j)) box(x, y + j * size, size, size, color);
        x += size;
      }
      x += size;
    }
  }

  function icon(x, y, size, ramp, rows) {
    rows.forEach((row, j) => [...row].forEach((pixel, i) => {
      if (pixel !== '.') box(x + i * size, y + j * size, size, size, ramp[pixel - 1]);
    }));
  }

  box(0, 1, 600, 144, tones[1]);
  const scene = Object.hasOwn(BANNERS, profile.banner) ? BANNERS[profile.banner] : BANNERS.ridge;
  scene((x, y, w, h, i) => box(2 * x - 20, 1 + y * 2, w * 2, h * 2, tones[i]));
  box(0, 0, 600, 1, parseInt(accent(profile).slice(1), 16));
  box(0, 145, 600, 1, LINE);
  box(20, 16, 134, 30, GROUND);
  icon(28, 20, 3, [0xf18165, parseInt(THEMES.cinnabar.slice(1), 16), 0x88201a], DIAMOND);
  label('CINNABAR', 57, 24, 2, INK);

  box(428, 56, 148, 148, 0x4c3c39);
  box(429, 57, 146, 146, GROUND);
  const faceBox = (x, y, w, h, rgb, alpha) => box(438 + x, 66 + y, w, h, rgb, alpha);
  let skin;
  try {
    skin = await skinFace(profile.skin?.url, apiOrigin);
    if (skin) drawSkin(faceBox, skin);
  } catch { skin = null; }
  if (!skin) {
    portrait((x, y, w, h, rgb) => faceBox(x * 8, y * 8, w * 8, h * 8, rgb), profile.handle, tones);
  }

  const marks = badges.filter(key => Object.hasOwn(MARKS, key));
  const units = measure('@' + profile.handle);
  const size = Math.min(5, Math.floor((388 - 34 * marks.length) / units));
  const top = 176 - Math.floor(size * 3.5);
  label('@', 24, top, size, base);
  label(profile.handle, 24 + 8 * size, top, size, INK);
  marks.forEach((key, i) => icon(36 + units * size + i * 30, 165, 3, MARKS[key], DIAMOND));

  if (typeof profile.member_since === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(profile.member_since)) {
    const date = new Date(profile.member_since + 'T00:00:00Z');
    if (Number.isFinite(date.getTime())) {
      const month = date.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      label('Member since ' + month, 24, 201, 2, QUIET);
    }
  }
  box(24, 224, 552, 1, LINE);
  let x = 24, y = 231;
  for (const key of badges) {
    const width = 31 + measure(BADGES[key]) * 2;
    if (x + width > 576) { x = 24; y += 28; }
    icon(x, y + (key === 'partner' ? 1 : 0), key === 'partner' ? 3 : 2, ...EMBLEMS[key]);
    label(BADGES[key], x + 31, y + 5, 2, 0xd8ccc3);
    x += width + 24;
  }

  box(0, 288, 600, 1, LINE);
  box(0, 289, 600, 26, 0x151011);
  tones.forEach((rgb, i) => box(24 + i * 10, 298, 8, 8, rgb));
  const link = 'cinnabar.gg/@' + profile.handle;
  label(link, 576 - measure(link) * 2, 294, 2, QUIET);
  return encode(pixels, colors);
}
