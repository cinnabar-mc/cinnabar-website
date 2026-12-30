(function () {
  'use strict';
  const { h } = window.CinnabarPage;
  const COLORS = ['cinnabar', 'amber', 'moss', 'tide', 'dusk', 'slate'];
  const BADGES = {
    developer: ['Developer', 'Works on Cinnabar'],
    contributor: ['Contributor', 'Helped build Cinnabar'],
    verified_creator: ['Verified creator', 'Has a reviewed mod in the marketplace'],
    early_adopter: ['Early adopter', 'Joined Cinnabar before 2027'],
  };
  const WIDTH = 320, HEIGHT = 72;

  /** A small repeatable random source, so a banner looks the same on every visit. */
  function random(seed) {
    return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  }

  /** The original pixel scenes a banner can show, drawn from five tones of one colour, darkest first. */
  const BANNERS = {
    ridge(box) {
      [[34, 14, 0.021, 2], [46, 11, 0.034, 1], [58, 8, 0.05, 0]].forEach(([base, rise, pace, tone], layer) => {
        for (let x = 0; x < WIDTH; x += 4) {
          const top = Math.round((base - rise * Math.sin(x * pace + layer * 2) - rise / 2 * Math.sin(x * pace * 2.3)) / 4) * 4;
          box(x, top, 4, HEIGHT - top, tone); box(x, top, 4, 2, tone + 1);
        }
      });
    },
    crystals(box) {
      const next = random(5);
      for (let cluster = 0; cluster < 11; cluster++) {
        const root = 8 + cluster * 30 + Math.floor(next() * 6) * 2;
        // Tall shards stand in the middle of a cluster, short ones lean away on both sides.
        for (const [lean, tall, wide] of [[-0.9, 20, 6], [0.8, 24, 6], [-0.4, 38, 8], [0.3, 46 + Math.floor(next() * 8) * 2, 10]]) {
          for (let up = 0; up < tall; up += 2) {
            const width = Math.max(2, Math.min(wide, Math.ceil((tall - up) / 4) * 2)), x = root + Math.round(up * lean / 2) * 2 - width / 2;
            const y = HEIGHT - 2 - up;
            box(x, y, width, 2, 2); box(x, y, 2, 2, 4);
            if (width > 4) box(x + width - 2, y, 2, 2, 1);
          }
        }
      }
    },
    stars(box) {
      const next = random(21);
      for (let i = 0; i < 90; i++) box(Math.floor(next() * WIDTH / 2) * 2, Math.floor(next() * HEIGHT / 2) * 2, 2, 2, 1 + Math.floor(next() * 4));
      for (let i = 0; i < 7; i++) {
        const x = 8 + Math.floor(next() * 150) * 2, y = 8 + Math.floor(next() * 28) * 2;
        box(x - 4, y, 10, 2, 3); box(x, y - 4, 2, 10, 3); box(x, y, 2, 2, 4);
      }
    },
    waves(box) {
      for (let row = 0; row < 5; row++) for (let x = 0; x < WIDTH; x += 4) {
        const y = 14 + row * 13 + Math.round(5 * Math.sin(x * 0.045 + row * 1.7) / 2) * 2;
        box(x, y, 4, HEIGHT - y, 3 - Math.min(3, row)); box(x, y, 4, 2, 4 - Math.min(3, row));
      }
    },
  };

  /** Paint a banner scene into `canvas` in its page theme's colour. A scene this page doesn't know becomes the first one. */
  function paintBanner(canvas, name) {
    canvas.width = WIDTH; canvas.height = HEIGHT;
    let context;
    try { context = canvas.getContext('2d'); } catch (_) { return; }
    if (!context) return;
    const theme = /^#([0-9a-f]{6})$/i.exec(window.getComputedStyle(canvas).getPropertyValue('--theme').trim())?.[1] || '888888';
    const channels = [0, 2, 4].map(at => parseInt(theme.slice(at, at + 2), 16));
    /** The theme colour, darkened towards the page or lightened towards ink. */
    const tone = amount => 'rgb(' + channels.map((value, i) => Math.round(amount <= 1
      ? [11, 7, 8][i] + (value - [11, 7, 8][i]) * amount : value + ([246, 238, 231][i] - value) * (amount - 1))).join() + ')';
    for (let band = 0; band < 9; band++) { context.fillStyle = tone(0.1 + band * 0.035); context.fillRect(0, band * 8, WIDTH, 8); }
    const tones = [0.3, 0.5, 0.72, 1, 1.45].map(tone);
    (Object.hasOwn(BANNERS, name) ? BANNERS[name] : BANNERS.ridge)((x, y, w, height, index) => { context.fillStyle = tones[index]; context.fillRect(x, y, w, height); });
  }

  /** The theme class of a colour choice; an unknown one becomes the first. */
  const themeClass = color => 'theme-' + (COLORS.includes(color) ? color : COLORS[0]);

  /** Draw a set of items on a player the reader can turn by dragging or with the arrow keys. */
  function stage(viewer, items, label) {
    const canvas = h('canvas', { class: 'profile-stage-canvas', width: 480, height: 640, tabindex: 0, role: 'img',
      'aria-label': label + '. Use the left and right arrow keys to turn.' });
    let yaw = window.CinnabarCosmeticViewer.yawFor(items), from = null, busy = false, stale = false;
    /** Draw the newest angle once the one in progress is done. */
    async function draw() {
      if (busy) { stale = true; return; }
      busy = true;
      try { do { stale = false; await viewer.render(canvas, items, yaw, { player: true }); } while (stale); }
      catch (_) { canvas.hidden = true; }
      busy = false;
    }
    canvas.addEventListener('pointerdown', event => { from = event.clientX; canvas.setPointerCapture?.(event.pointerId); });
    canvas.addEventListener('pointermove', event => { if (from !== null) { yaw += (event.clientX - from) * 0.8; from = event.clientX; draw(); } });
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(end, () => { from = null; });
    canvas.addEventListener('keydown', event => {
      const turn = event.key === 'ArrowLeft' ? -15 : event.key === 'ArrowRight' ? 15 : 0;
      if (turn) { event.preventDefault(); yaw += turn; draw(); }
    });
    draw();
    return canvas;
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
  function profileView(profile, cosmetics, actions) {
    /** Resolve only catalog entries that are still available. */
    const known = ids => (Array.isArray(ids) ? ids : []).map(id => cosmetics.items.get(id)).filter(Boolean);
    const worn = known(Object.values(profile.character || {}));
    const shown = known(profile.showcase);
    const badges = (Array.isArray(profile.badges) ? profile.badges : []).filter(badge => Object.hasOwn(BADGES, badge));
    const since = month(profile.member_since);
    const banner = h('canvas', { class: 'profile-banner', 'aria-hidden': 'true' });
    const page = h('article', { class: 'profile ' + themeClass(profile.color) }, banner,
      h('div', { class: 'profile-body' + (worn.length ? '' : ' profile-body-plain') },
        worn.length ? h('section', { class: 'profile-stage', 'aria-label': 'Wearing' },
          cosmetics.viewer ? stage(cosmetics.viewer, worn, '@' + profile.handle + ' wearing ' + worn.map(item => item.display_name).join(', ')) : null,
          h('p', { class: 'small' }, worn.map(item => item.display_name).join(' · '))) : null,
        h('div', { class: 'profile-about' }, h('h1', {}, h('span', { class: 'profile-at' }, '@'), profile.handle),
          profile.bio || !actions ? h('p', { class: 'profile-bio', dir: 'auto', hidden: !profile.bio }, profile.bio) : null,
          since ? h('p', { class: 'muted' }, 'Cinnabar member since ', h('time', { datetime: profile.member_since }, since)) : null,
          badges.length ? h('ul', { class: 'profile-badges', 'aria-label': 'Badges' }, badges.map(badge =>
            h('li', {}, h('strong', {}, BADGES[badge][0]), h('span', {}, BADGES[badge][1])))) : null,
          shown.length ? h('section', { class: 'profile-showcase' }, h('h2', {}, 'Showcase'), h('ul', {}, shown.map(item => {
            const picture = cosmetics.viewer ? h('canvas', { width: 240, height: 200, 'aria-hidden': 'true' }) : null;
            if (picture) cosmetics.viewer.render(picture, [item], window.CinnabarCosmeticViewer.yawFor([item])).catch(() => { picture.hidden = true; });
            return h('li', {}, picture, h('strong', {}, item.display_name));
          }))) : null, actions)));
    page.paint = () => paintBanner(banner, profile.banner);
    return page;
  }

  window.CinnabarProfileView = { BADGES, BANNERS, COLORS, paintBanner, profileView, themeClass };
})();
