import fontData from './profile-og-font.mjs';

// The profile viewer's five-tone landscapes, marks and fallback portrait on an integer grid.
const GROUND = 0x0b0708, INK = 0xf6eee7, BIO = 0xd8ccc3, QUIET = 0xab9d93;
const THEMES = {
  cinnabar: '#B8281E', amber: '#c07a1f', moss: '#5f8a3a', tide: '#2f7f96', dusk: '#8a4f9e', slate: '#6c7688',
};
const ORCHID = '#C850E8';
export const BADGES = {
  maintainer: 'Maintainer', partner: 'Partner', contributor: 'Contributor',
  verified_creator: 'Verified creator', early_adopter: 'Early adopter',
};

/** Resolve known awards once each, in display order. */
export function awards({ badges }) {
  if (!Array.isArray(badges)) return [];
  return Object.keys(BADGES).filter(key => {
    if (key === 'maintainer') return badges.includes('developer');
    return badges.includes(key);
  });
}

/** Collapse whitespace for both the native description and the card. */
export function profileBio({ bio }) {
  return typeof bio === 'string' ? bio.replace(/[\s\p{Cc}]+/gu, ' ').trim() : '';
}

const theme = color => Object.hasOwn(THEMES, color) ? THEMES[color] : THEMES.cinnabar;
export const accent = profile => awards(profile).includes('partner') ? ORCHID : theme(profile.color);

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

/** Cancel a response or decompression stream if it exceeds its byte budget. */
export async function readLimited(stream, limit) {
  const bytes = new Uint8Array(limit);
  let length = 0;
  for await (const piece of stream) {
    if (length + piece.length > limit) throw new Error('Oversized response');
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

/** Decode supported skin sizes and composite the face before painting the card. */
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
    } else if (tag === 'PLTE') {
      if (!length || length % 3 || length > 768) throw new Error('Invalid PNG palette');
      palette = body;
    } else if (tag === 'tRNS') alpha = body;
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
  const face = width / 8, colors = [], layers = hat ? [1, 5] : [1];
  for (let y = 0; y < face; y++) for (let x = 0; x < face; x++) {
    let rgb = GROUND;
    for (const layer of layers) {
      const [r, g, b, a] = pixel(layer * face + x, face + y);
      if (a) rgb = mix(rgb, (r << 16) | (g << 8) | b, a / 255);
    }
    colors.push(rgb);
  }
  return { face, colors };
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

const GEM = ['...1...', '..121..', '.12111.', '1211111', '.11113.', '..133..', '...3...'];
const EMBER = ['...1...', '..131..', '.13332.', '1334332', '.23332.', '..232..', '...2...'];
const GEMS = {
  maintainer: [[0xff6254, 0xba1e18, 0x0e0506, 0xe3382c], EMBER],
  partner: [[parseInt(ORCHID.slice(1), 16), 0xf5baff, 0x801e9e], GEM],
  contributor: [[0xffc62e, 0xfff6cf, 0xb06f0c], GEM],
  verified_creator: [[0x78ca64, 0xdaffd1, 0x3e762e], GEM],
  early_adopter: [[0x3ce0e8, 0xc8ffff, 0x127b8e], GEM],
};

// Each row starts with PNG filter zero. Keep indices wide enough for detailed HD skins.
const STRIDE = 1200 + 1;

/** Encode the canvas directly as indices, expanding to RGB only for large palettes. */
async function encode(pixels, colors) {
  const indexed = colors.length <= 256;
  const header = new Uint8Array(13), dimensions = new DataView(header.buffer);
  dimensions.setUint32(0, 1200);
  dimensions.setUint32(4, 630);
  header[8] = 8;
  header[9] = indexed ? 3 : 2;
  const parts = [signature, chunk('IHDR', header)];
  let rows;
  if (indexed) {
    rows = new Uint8Array(pixels);
    parts.push(chunk('PLTE', new Uint8Array(colors.flatMap(rgb => [rgb >> 16, rgb >> 8, rgb]))));
  } else {
    rows = new Uint8Array((1200 * 3 + 1) * 630);
    let p = 0;
    for (let y = 0; y < 630; y++) {
      p++;
      for (let x = 1; x < STRIDE; x++) {
        const rgb = colors[pixels[y * STRIDE + x]];
        rows[p++] = rgb >> 16; rows[p++] = rgb >> 8; rows[p++] = rgb;
      }
    }
  }
  const stream = new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate'));
  parts.push(chunk('IDAT', new Uint8Array(await new Response(stream).arrayBuffer())), chunk('IEND', new Uint8Array()));
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

let atlas;
/** Cache only completed data so concurrent Worker requests own their own streams. */
async function fonts() {
  if (atlas) return atlas;
  const packed = Uint8Array.from(atob(fontData), c => c.charCodeAt(0));
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  const end = bytes.indexOf(10);
  const metrics = JSON.parse(new TextDecoder().decode(bytes.subarray(0, end)));
  atlas = { ...metrics, coverage: bytes.subarray(end + 1) };
  return atlas;
}

/** Keep fractional advances until painting. A visitor can stop at the first glyph that won't fit. */
function layout(font, text, paint, scale = 1) {
  const step = scale * font.size / font.units;
  let pen = 0, previous = '';
  for (const c of text) {
    pen += font.pairs[previous + c] ?? 0;
    const glyph = font.glyphs[c];
    if (paint?.(glyph, Math.round(pen * step), c) === false) break;
    pen += glyph[0];
    previous = c;
  }
  return Math.round(pen * step);
}

// Inset the text one pixel for the negative left bearing of j and y.
const BIO_X = 57, BIO_WIDTH = 856 - BIO_X;

/** Wrap at word boundaries, splitting oversized words and reserving space for a final ellipsis. */
function bioLines(face, profile) {
  let text = profileBio(profile).replace(/[‐‑]/g, '-');
  for (const c of text) if (!Object.hasOwn(face.glyphs, c)) return [];
  const lines = [];
  while (text) {
    let end = 0;
    layout(face, text, ([, dx, , w], left) => {
      if (left + dx + w > BIO_WIDTH) return false;
      end++;
    });
    if (end === text.length) return [...lines, text];
    if (lines.length) while (layout(face, text.slice(0, end) + '…') > BIO_WIDTH) end--;
    const space = text.lastIndexOf(' ', end);
    const split = space > 0 ? space : end;
    if (lines.length) return [...lines, text.slice(0, split) + '…'];
    lines.push(text.slice(0, split));
    text = text.slice(split).trimStart();
  }
  return lines;
}

/** Omit the date and its separator together when membership is hidden. */
function metadata({ handle, member_since: since }) {
  const link = 'cinnabar.gg/@' + handle;
  if (typeof since !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(since)) return link;
  const date = new Date(since + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime())) return link;
  const month = date.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  return 'Member since ' + month + '  ·  ' + link;
}

/** Paint on the final 1200×630 grid, keeping the landscape and portrait pixel-aligned. */
export async function renderCard(profile, apiOrigin) {
  const [font, skin] = await Promise.all([fonts(), skinFace(profile.skin?.url, apiOrigin).catch(() => null)]);
  const pixels = new Uint16Array(STRIDE * 630), palette = new Map([[GROUND, 0]]), colors = [GROUND];
  const base = parseInt(theme(profile.color).slice(1), 16);
  const tones = [.13, .37, .67, 1, 1.68].map(t => t <= 1 ? mix(GROUND, base, t) : mix(base, INK, t - 1));
  const badges = awards(profile);

  /** Reuse flat colors and the intermediate shades of each text run. */
  function index(rgb) {
    if (!palette.has(rgb)) palette.set(rgb, colors.push(rgb) - 1);
    return palette.get(rgb);
  }

  /** Clip landscape features crossing the canvas edge. */
  function box(x, y, w, h, rgb) {
    const left = Math.max(0, x), right = Math.min(1200, x + w);
    if (left >= right) return;
    const fill = index(rgb);
    for (let j = Math.max(0, y); j < Math.min(630, y + h); j++) {
      const row = j * STRIDE + 1;
      pixels.fill(fill, row + left, row + right);
    }
  }

  /** Composite glyph coverage against the flat surface beneath each line. */
  function label(face, text, x, baseline, color, background = GROUND, tint = color) {
    const ramp = rgb => Array.from({ length: 16 }, (_, i) => index(mix(background, rgb, i / 15)));
    const normal = ramp(color), prefix = tint === color ? normal : ramp(tint);
    return layout(face, text, ([, dx, dy, w, h, offset], left, c) => {
      const shades = c === '@' ? prefix : normal;
      for (let j = 0; j < h; j++) {
        let pos = (baseline + dy + j) * STRIDE + 1 + x + left + dx;
        for (let i = 0; i < w; i++, pos++) {
          const alpha = font.coverage[offset++];
          if (alpha) pixels[pos] = shades[alpha];
        }
      }
    });
  }

  /** Scale the site's small indexed marks by whole pixels. */
  function icon(x, y, size, ramp, rows) {
    rows.forEach((row, j) => [...row].forEach((pixel, i) => {
      if (pixel !== '.') box(x + i * size, y + j * size, size, size, ramp[pixel - 1]);
    }));
  }

  box(0, 4, 1200, 252, tones[1]);
  const scene = Object.hasOwn(BANNERS, profile.banner) ? BANNERS[profile.banner] : BANNERS.ridge;
  scene((x, y, w, h, i) => box(4 * x - 40, 4 + y * 4, w * 4, h * 4, tones[i]));
  box(0, 0, 1200, 4, parseInt(accent(profile).slice(1), 16));
  box(0, 256, 1200, 2, tones[2]);
  box(0, 258, 1200, 630 - 258, GROUND);

  box(56, 36, 300, 60, GROUND);
  icon(72, 52, 4, [0xe34234, 0xffa090, 0x9e2418], GEM);
  layout(font.brand, 'CINNABAR', ([, dx, dy, w, h, offset], left) => {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      if (font.coverage[offset++]) box(116 + left + 2 * (dx + i), 76 + 2 * (dy + j), 2, 2, INK);
    }
  }, 2);

  box(900, 166, 244, 244, 0x4c3c39);
  box(902, 168, 240, 240, GROUND);
  const faceBox = (x, y, w, h, rgb) => box(910 + x, 176 + y, w, h, rgb);
  if (skin) {
    const scale = 224 / skin.face;
    skin.colors.forEach((rgb, i) => faceBox(i % skin.face * scale, Math.floor(i / skin.face) * scale, scale, scale, rgb));
  } else {
    portrait((x, y, w, h, rgb) => faceBox(x * 14, y * 14, w * 14, h * 14, rgb), profile.handle, tones);
  }

  const name = '@' + profile.handle, lines = bioLines(font.bio, profile);
  const nameX = 56, nameRight = 860, gemScale = 6, gap = 20, spacing = 14;
  const gemPixels = badges.length * GEM.length;
  const available = nameRight - nameX - (badges.length ? gap + gemPixels * gemScale + (badges.length - 1) * spacing : 0);
  const face = profile.handle.length <= 10 && layout(font.hero, name) <= available ? font.hero
    : layout(font.compact, name) <= available ? font.compact : font.narrow;
  const tierGap = 24, lineHeight = 38, metadataHeight = 32;
  const bioHeight = lines.length ? tierGap + lines.length * lineHeight : 0;
  const center = (258 + 630 - bioHeight - tierGap - metadataHeight) / 2;
  const width = label(face, name, nameX, center + Math.round(face.size / 4), INK, GROUND, mix(base, INK, .6));
  const tight = width > available, markGap = tight ? 12 : gap, markSpacing = tight ? 5 : spacing;
  const markRoom = nameRight - nameX - width - markGap - (badges.length - 1) * markSpacing;
  const scale = tight ? Math.max(1, Math.min(4, Math.floor(markRoom / gemPixels))) : gemScale;
  const start = nameX + width + markGap, step = GEM.length * scale + markSpacing;
  badges.forEach((key, i) => {
    icon(start + i * step, center - Math.floor(GEM.length * scale / 2), scale, ...GEMS[key]);
  });
  const belowName = center + face.size / 2 + tierGap;
  lines.forEach((line, i) => label(font.bio, line, BIO_X, belowName + 26 + i * lineHeight, BIO));
  label(font.body, metadata(profile), 56, belowName + bioHeight + 22, QUIET);
  return encode(pixels, colors);
}
