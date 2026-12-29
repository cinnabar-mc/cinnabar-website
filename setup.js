(function () {
  'use strict';

  const { h, button } = window.CinnabarPage;
  const main = document.getElementById('setup');
  const PARTS = [['hud', 'Crosshair & HUD'], ['video', 'Animations & video'], ['controls', 'Sensitivity, FOV & keys']];

  /** The setup named by the address, or null. Ids have the API's fixed shape, so nothing else is requested. */
  function setupId(path) {
    const match = /^\/setup\/([A-Za-z0-9_-]{12})\/?$/.exec(path);
    return match && match[1];
  }

  const text = value => (typeof value === 'string' ? value : '');
  const list = value => (Array.isArray(value) ? value.filter(item => item && typeof item === 'object') : []);

  function show(...children) {
    main.removeAttribute('aria-busy');
    main.replaceChildren(...children);
  }

  function message(title, body, retry) {
    show(h('div', { class: 'empty', role: 'status' }, h('h1', {}, title), h('p', {}, body), retry && button('Try again', retry, 'btn')));
  }

  function part(title, note, ...content) {
    return h('section', { class: 'setup-part' }, h('h2', {}, title), note && h('p', { class: 'small' }, note), content);
  }

  /** The parts the creator shared, as text. Packs are only named: the site never links to pack files. */
  function parts(document, names) {
    const sections = [];
    const worn = document.cosmetics && typeof document.cosmetics === 'object' ? Object.values(document.cosmetics) : [];
    if (worn.length) {
      sections.push(part('Cosmetics', 'You can only wear the ones you own.',
        h('ul', {}, worn.map(id => h('li', {}, text(names[id]) || text(id))))));
    }
    const packs = list(document.packs);
    if (packs.length) {
      sections.push(part('Resource packs', 'Top pack first. Get any you are missing from their creators.',
        h('ol', {}, packs.map(pack => h('li', {}, text(pack.name), ' ', h('small', {}, text(pack.version)))))));
    }
    const mods = list(document.mods);
    if (mods.length) {
      sections.push(part('Mods', 'Install any you are missing yourself.', h('ul', {}, mods.map(mod => {
        const slug = /^[a-z0-9-]{1,64}$/.test(text(mod.slug)) && mod.slug;
        const name = slug ? h('a', { href: '/mods/#/mod/' + slug }, text(mod.name)) : text(mod.name);
        return h('li', {}, name, ' ', h('small', {}, text(mod.version)));
      }))));
    }
    for (const [key, title] of PARTS) {
      if (!document[key]) continue;
      const lines = list(document[key].summary);
      sections.push(part(title, null, lines.length
        ? h('dl', {}, lines.map(line => h('div', {}, h('dt', {}, text(line.label)), h('dd', {}, text(line.value)))))
        : h('p', {}, 'Open the setup in the client to see these settings.')));
    }
    return sections;
  }

  function render(id, setup) {
    const shared = setup.document && typeof setup.document === 'object' ? setup.document : {};
    const names = setup.cosmetic_names && typeof setup.cosmetic_names === 'object' ? setup.cosmetic_names : {};
    const name = text(shared.name) || 'Shared setup';
    document.title = name + ' · Cinnabar';
    show(
      h('header', { class: 'setup-heading' }, h('h1', {}, name), h('p', {}, 'By ' + (text(setup.creator) || 'a Cinnabar player'))),
      h('div', { class: 'setup-use' },
        h('a', { class: 'btn primary', href: 'cinnabar://setup/' + id }, 'Use this setup'),
        h('p', { class: 'setup-help' }, 'Opens Cinnabar, where you choose the parts to use and confirm before anything changes. Nothing happened? ',
          h('a', { href: '/' }, 'Get Cinnabar'), ', or paste this page’s address in the client under Settings, Setups.')),
      h('div', { class: 'setup-parts' }, parts(shared, names)));
  }

  async function load() {
    const id = setupId(window.location.pathname);
    if (!id) return message('Setup not found', 'Check the link, or ask its creator for a new one.');
    const api = ((window.CINNABAR_DOWNLOADS || {}).marketplace || {}).api_url;
    main.setAttribute('aria-busy', 'true');
    let response;
    try {
      response = await window.fetch(api + '/setups/' + id, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(10000) });
      if (response.status === 404) return message('Setup not found', 'It was deleted, or the link is mistyped.');
      if (response.status !== 200) throw new Error('status ' + response.status);
      render(id, await response.json());
    } catch (_) {
      message('This setup could not load', 'Check your connection and try again.', load);
    }
  }

  load();
})();
