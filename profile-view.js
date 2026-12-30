(function () {
  'use strict';
  const { h, button } = window.CinnabarPage;
  const COLORS = ['cinnabar', 'amber', 'moss', 'tide', 'dusk', 'slate'];
  const BADGES = {
    developer: ['Developer', 'Works on Cinnabar'],
    partner: ['Partner', 'Official Cinnabar creator partner'],
    contributor: ['Contributor', 'Helped build Cinnabar'],
    verified_creator: ['Verified creator', 'Has a reviewed mod in the marketplace'],
    early_adopter: ['Early adopter', 'Joined Cinnabar before 2027'],
  };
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

  /** Resolve the theme after mounting, sharing its palette with the face and banner. */
  function palette(canvas) {
    const theme = /^#([0-9a-f]{6})$/i.exec(window.getComputedStyle(canvas).getPropertyValue('--theme').trim())?.[1] || '888888';
    const channels = [0, 2, 4].map(at => parseInt(theme.slice(at, at + 2), 16));
    return [.13, .37, .67, 1, 1.68].map(amount => 'rgb(' + channels.map((value, i) => Math.round(amount <= 1
      ? [11, 7, 8][i] + (value - [11, 7, 8][i]) * amount : value + ([246, 238, 231][i] - value) * (amount - 1))).join() + ')');
  }

  /** Keep the text usable in browsers where painting is unavailable. */
  function painter(canvas) {
    let context;
    try { context = canvas.getContext('2d'); } catch (_) { return; }
    if (context) return (x, y, w, height, color) => { context.fillStyle = color; context.fillRect(x, y, w, height); };
  }

  /** An unknown scene falls back to the ridge. */
  function paintBanner(canvas, name) {
    canvas.width = WIDTH; canvas.height = HEIGHT;
    const paint = painter(canvas);
    if (!paint) return;
    const tones = palette(canvas);
    paint(0, 0, WIDTH, HEIGHT, tones[1]);
    (Object.hasOwn(BANNERS, name) ? BANNERS[name] : BANNERS.ridge)((x, y, w, h, index) => paint(x, y, w, h, tones[index]));
  }

  /** A handle seeds the face and fringe. Only the headband follows the chosen colour. */
  function portrait(canvas, handle) {
    const paint = painter(canvas);
    if (!paint) return;
    const next = random([...handle.toLowerCase()].reduce((seed, c) => (seed * 31 + c.charCodeAt(0)) >>> 0, 0));
    const pick = colors => colors[Math.floor(next() * colors.length)];
    const [skin, shade] = pick([['#efb789', '#b87651'], ['#b57550', '#81472e'], ['#f4ccaa', '#cd916b'], ['#89563d', '#603523']]);
    const [hair, light] = pick([['#271c21', '#503239'], ['#37221a', '#74432b'], ['#252433', '#47445d']]);
    const tones = palette(canvas);
    paint(0, 0, 16, 16, hair);
    paint(1, 6, 14, 10, shade); paint(2, 7, 12, 8, skin);
    for (let x = 0; x < 16; x += 2) {
      paint(x, Math.floor(next() * 2), 2, 1 + Math.floor(next() * 3), light);
      paint(x, 6, 2, Math.floor(next() * 3), hair);
    }
    paint(0, 4, 16, 2, tones[3]); paint(2, 3, 12, 1, tones[4]);
    paint(1, 4, 2, 2, tones[2]); paint(11, 4, 3, 1, tones[4]);
    for (const x of [3, 10]) {
      paint(x, 9, 3, 1, shade); paint(x, 10, 3, 2, '#fff6ed');
      paint(x === 3 ? 4 : 10, 10, 2, 2, hair);
    }
    paint(7, 12, 2, 1, shade); paint(6, 14, 4, 1, shade);
  }

  /** Replace the painted fallback with the front face and a slightly larger hat. */
  async function skinPortrait(avatar, skin, loadSkin) {
    const bitmap = await loadSkin(skin);
    try {
      if (!avatar.isConnected) return;
      const context = avatar.getContext('2d');
      if (!context) return;
      const scale = bitmap.width / 64, face = 8 * scale;
      avatar.width = avatar.height = 16 * scale;
      context.imageSmoothingEnabled = false;
      context.drawImage(bitmap, face, face, face, face, scale, scale, 14 * scale, 14 * scale);
      context.drawImage(bitmap, 5 * face, face, face, face, 0, 0, avatar.width, avatar.height);
    } finally { bitmap.close(); }
  }

  const ORCHID = ['#F5BAFF', '#C850E8', '#801E9E'];
  const GOLD = ['#FFF6CF', '#FFC62E', '#B06F0C'];
  const MARKS = { partner: ORCHID, contributor: GOLD };

  /** Solid pixel paths drawn only from the local emblem definitions. */
  function icon(size, colors, paths) {
    const element = name => document.createElementNS('http://www.w3.org/2000/svg', name);
    const svg = element('svg');
    svg.setAttribute('viewBox', '0 0 ' + size + ' ' + size);
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('aria-hidden', 'true');
    paths.forEach((d, index) => {
      const path = element('path');
      path.setAttribute('d', d);
      path.setAttribute('fill', colors[index]);
      svg.append(path);
    });
    return svg;
  }

  /** Seven-pixel identity marks share the facets of their matching badges. */
  function diamond(colors) {
    return icon(7, colors, ['M3 0h1v1h1v1h1v1h1v1H0V3h1V2h1V1h1z',
      'M3 1h1v1h1v1h1v1H5v1H4v1H3V5H2V4H1V3h2z', 'M6 3h1v1H6v1H5v1H4v1H3V6H2V5H1V4h2v1h1V4h2z']);
  }

  const EMBLEMS = {
    developer: () => icon(12, ['var(--red-line)', 'var(--ink)'], [
      'M0 1h12v10H0z M1 3v7h10V3z', 'M2 4h1v1h1v1h1v1H4v1H3v1H2V8h1V7h1V6H3V5H2z M6 8h4v1H6z']),
    partner: () => diamond(ORCHID),
    contributor: () => icon(12, GOLD, ['M2 2h6v1H2z M1 3h1v2H1z M8 3h1v1H8z',
      'M2 3h6v1h1v1h1v2h1v2H9V7H8V6H7V5H5v1H3V5H2z',
      'M1 10h1V9h1V8h1V7h1V6h1V5h1v2H6v1H5v1H4v1H3v1H1z']),
    verified_creator: () => icon(12, ['#539bae', '#d8fbff'], [
      'M4 0h4v1h2v1h1v2h1v4h-1v2h-1v1H8v1H4v-1H2v-1H1V8H0V4h1V2h1V1h2z',
      'M2 5h2v1h1v1h1V6h1V5h1V4h1V3h1v3H9v1H8v1H7v1H6v1H4V9H3V8H2z']),
    early_adopter: () => icon(12, ['#d8ccc3', '#d78363'], [
      'M2 0h8v1H2z M2 11h8v1H2z M2 1h1v3h1v1H3V4H2z M9 1h1v3H9v1H8V4h1z M2 8h1V7h1v1H3v3H2z M8 7h1v1h1v3H9V8H8z',
      'M4 3h4v2H7v2H5V5H4z M4 9h1V8h2v1h1v1H4z']),
  };

  /** The theme class of a colour choice; an unknown one becomes the first. */
  const themeClass = color => 'theme-' + (COLORS.includes(color) ? color : COLORS[0]);

  /** Show equipped items even if the player cannot be rendered. */
  function stage(viewer, items, handle, skin) {
    const list = h('ul', { class: 'profile-wearing-list' });
    const title = items.length ? 'Wearing' : 'Character';
    const section = h('section', { class: 'profile-stage', 'aria-label': title }, h('h2', {}, title));
    const outfit = items.length ? ' wearing ' + items.map(item => item.display_name).join(', ') : '';
    const canvas = h('canvas', { class: 'profile-stage-canvas', width: 480, height: 640, tabindex: 0, role: 'img',
      'aria-label': '@' + handle + outfit + '. Use the left and right arrow keys to turn.' });
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let yaw = viewer && items.length ? window.CinnabarCosmeticViewer.yawFor(items) : 205;
    let from = null, busy = false, stale = false, frame = null, previous;
    const spin = button('Spin', () => {
      if (frame !== null) return stop();
      if (motion?.matches) return;
      selectItem();
      spin.setAttribute('aria-pressed', 'true');
      previous = null;
      frame = window.requestAnimationFrame(rotate);
    });
    spin.setAttribute('aria-pressed', 'false');
    const controls = h('div', { class: 'profile-controls' },
      h('div', { class: 'profile-turn' }, button('Front', () => turn(205)), button('Back', () => turn(25)), spin),
      h('p', { class: 'small muted' }, 'Drag or use arrow keys'));

    /** Replace item buttons with plain labels when there is no working camera. */
    function equipment(interactive) {
      list.replaceChildren(...items.map(item => {
        const slot = (item.slot || '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
        const label = [h('strong', {}, item.display_name), h('span', {}, slot)];
        return h('li', {}, interactive ? h('button', { type: 'button', 'aria-pressed': 'false',
          onclick: event => turn(window.CinnabarCosmeticViewer.yawFor([item]), event.currentTarget) }, label) : h('div', {}, label));
      }));
    }

    /** Draw only the latest requested angle if assets are still loading. */
    async function draw() {
      if (busy) { stale = true; return; }
      busy = true;
      try { do { stale = false; await viewer.render(canvas, items, yaw, { player: true, skin }); } while (stale && canvas.isConnected); }
      catch (_) { stop(); canvas.hidden = controls.hidden = true; equipment(false); if (!items.length) unavailable(); }
      busy = false;
    }

    /** Cancel pending frames before another interaction takes control. */
    function stop() {
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = null;
      spin.setAttribute('aria-pressed', 'false');
    }

    /** Advance at 45 degrees per second while motion is permitted. */
    function rotate(now) {
      if (!canvas.isConnected || motion?.matches) return stop();
      frame = window.requestAnimationFrame(rotate);
      if (previous !== null) { yaw += (now - previous) * .045; draw(); }
      previous = now;
    }

    /** Only an explicit focus on one item leaves its button pressed. */
    function selectItem(selected) {
      list.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false');
      selected?.setAttribute('aria-pressed', 'true');
    }

    /** A manual camera change takes over from spin. */
    function turn(angle, selected) {
      stop();
      selectItem(selected);
      yaw = angle;
      draw();
    }

    /** Keep a skin-only stage readable when WebGL is unavailable. */
    function unavailable() { section.append(h('p', { class: 'small muted' }, '3D preview unavailable.')); }

    equipment(!!viewer);
    if (viewer) {
      section.append(canvas, controls);
      canvas.addEventListener('pointerdown', event => { stop(); from = event.clientX; canvas.setPointerCapture?.(event.pointerId); });
      canvas.addEventListener('pointermove', event => {
        if (from !== null) { turn(yaw + (event.clientX - from) * .8); from = event.clientX; }
      });
      for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(end, () => { from = null; });
      canvas.addEventListener('keydown', event => {
        const delta = event.key === 'ArrowLeft' ? -15 : event.key === 'ArrowRight' ? 15 : 0;
        if (delta) { event.preventDefault(); turn(yaw + delta); }
      });
      draw();
    }
    if (items.length) section.append(list);
    else if (!viewer) unavailable();
    return section;
  }

  /** `YYYY-MM-DD` as a reader's month and year, or null for anything else. */
  function month(day) {
    const date = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(day + 'T00:00:00Z') : null;
    return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString([], { month: 'long', year: 'numeric', timeZone: 'UTC' }) : null;
  }

  /**
   * Build a profile page from the API's public body. Sections it leaves out, and ones with nothing in them, don't
   * appear. `cosmetics` is `{items: Map, viewer}`, where a missing viewer leaves only names.
   */
  function profileView(profile, cosmetics, actions, footer) {
    /** Resolve only catalog entries that are still available. */
    const known = ids => (Array.isArray(ids) ? ids : []).map(id => cosmetics.items.get(id)).filter(Boolean);
    const worn = known(Object.values(profile.character || {}));
    const shown = known(profile.showcase);
    const badges = (Array.isArray(profile.badges) ? profile.badges : []).filter(badge => Object.hasOwn(BADGES, badge));
    const since = month(profile.member_since);
    const banner = h('canvas', { class: 'profile-banner', 'aria-hidden': 'true' });
    const avatar = h('canvas', { class: 'profile-avatar', width: 16, height: 16, 'aria-hidden': 'true' });
    const marks = Object.keys(MARKS).filter(key => badges.includes(key));
    const header = h('header', { class: 'profile-header' }, avatar,
      h('div', { class: 'profile-identity' },
        h('div', { class: 'profile-name-row' }, h('h1', {}, h('span', { class: 'profile-at' }, '@'), profile.handle),
          marks.length ? h('span', { class: 'profile-marks' }, marks.map(key =>
            h('span', { title: BADGES[key][0] }, diamond(MARKS[key])))) : null),
        profile.bio || !actions ? h('p', { class: 'profile-bio', dir: 'auto', hidden: !profile.bio }, profile.bio) : null,
        since ? h('p', { class: 'small muted' }, 'Cinnabar member since ', h('time', { datetime: profile.member_since }, since)) : null),
      actions);
    const wearing = worn.length || profile.skin ? stage(cosmetics.viewer, worn, profile.handle, profile.skin) : null;
    const awards = badges.length ? h('section', {}, h('h2', {}, 'Badges'),
      h('ul', { class: 'profile-badges', 'aria-label': 'Badges' }, badges.map(key =>
        h('li', {}, EMBLEMS[key](), h('strong', {}, BADGES[key][0]), h('span', {}, BADGES[key][1]))))) : null;
    const showcase = shown.length ? h('section', { class: 'profile-showcase' }, h('h2', {}, 'Showcase'), h('ul', {}, shown.map(item => {
      const picture = cosmetics.viewer ? h('canvas', { width: 240, height: 200, 'aria-hidden': 'true' }) : null;
      if (picture) cosmetics.viewer.render(picture, [item], window.CinnabarCosmeticViewer.yawFor([item])).catch(() => { picture.hidden = true; });
      return h('li', {}, picture, h('strong', {}, item.display_name));
    }))) : null;
    const page = h('article', { class: 'profile ' + themeClass(profile.color) }, banner, header,
      wearing || awards || showcase ? h('div', { class: 'profile-body' }, wearing,
        awards || showcase ? h('div', { class: 'profile-collection' }, awards, showcase) : null) : null, footer);
    page.paint = () => {
      paintBanner(banner, profile.banner);
      portrait(avatar, profile.handle);
      if (profile.skin && cosmetics.loadSkin) skinPortrait(avatar, profile.skin, cosmetics.loadSkin).catch(() => { /* Keep the painted face. */ });
    };
    return page;
  }

  window.CinnabarProfileView = { BADGES, BANNERS, COLORS, paintBanner, profileView, themeClass };
})();
