(function () {
  'use strict';

  const { h, button } = window.CinnabarPage;
  const main = document.getElementById('setup');
  const config = window.CINNABAR_DOWNLOADS?.marketplace;
  const preview = config?.backend === 'mock';
  const ID = /^[A-Za-z0-9_-]{12}$/;
  const PARTS = [['hud', 'Crosshair & HUD'], ['video', 'Animations & video'], ['controls', 'Sensitivity, FOV & keys']];

  /** Keep the preview on the mock marketplace and out of the installed client. */
  function sample(id) {
    if (id !== 'PreviewSetup') return;
    return {
      id, creator: 'BlockSmith42', owner: 'PreviewOwner0001',
      created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-02T00:00:00.000Z',
      cosmetic_names: { 'sample:cape': 'Sunset cape' },
      document: {
        schema: 1, name: 'Sunset bridging', cosmetics: { cape: 'sample:cape' },
        packs: [{ id: '058728db-7a88-3a63-af82-7174a02a2e35', name: 'Soft skies', version: '1.2.0', subpack: 'Dusk' }],
        mods: [{ name: 'Time Changer', version: '1.2.0', slug: 'time-changer' }],
        hud: { schema: 4, values: {}, gui_scale: -1 },
        video: { schema: 4, values: { gamma: 65 }, summary: [{ label: 'Brightness', value: '65%' }] },
        controls: { schema: 4, values: { sensitivity: 60 }, keys: { 'gamepad:key.jump': 512 },
          touch_layout: '040G0-ZW003-EG', summary: [{ label: 'Sensitivity', value: '60%' }, { label: 'Controller: Jump', value: 'A' }] },
      },
    };
  }

  /** Only strings can supply display text or part of a link. */
  function text(value) {
    return typeof value === 'string' ? value : '';
  }

  /** Read a public document without sending the page address or account credentials. */
  async function read(suffix) {
    if (config?.backend !== 'http' || !config.api_url) throw new Error('Missing API configuration');
    const response = await window.fetch(config.api_url + '/setups' + suffix, {
      credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(10000),
    });
    if (response.status === 404) return;
    if (response.status !== 200) throw new Error('Unexpected setup response');
    return response.json();
  }

  /** Announce the finished page once its content is in place. */
  function show(...children) {
    main.replaceChildren(...children.filter(Boolean));
    main.removeAttribute('aria-busy');
  }

  /** Offer a retry only for a failed read. */
  function message(title, body, retry) {
    show(h('div', { class: 'empty', role: 'status' }, h('h1', {}, title), h('p', {}, body), retry && button('Try again', retry)));
  }

  /** Preserve the difference between an omitted group and an explicitly empty selection. */
  function part(title, note, content) {
    return h('section', { class: 'setup-part' }, h('h2', {}, title), note && h('p', { class: 'small' }, note), content);
  }

  /** Prefer the client's labels. Binding codes are device-specific, so leave their interpretation to the client. */
  function settings(key, group) {
    const lines = Array.isArray(group.summary) ? group.summary.filter(line => text(line?.label) && text(line.value)) : [];
    const rows = lines.map(line => [line.label, line.value]);
    if (key === 'hud' && Number.isInteger(group.gui_scale)) rows.push(['GUI scale', group.gui_scale]);
    if (key === 'controls') {
      if (!lines.length) {
        for (const [name, code] of Object.entries(group.keys || {})) {
          if (name.length <= 64 && /^(gamepad:)?key\.\w+(\.\w+)*$/.test(name) && Number.isInteger(code) && code >= 0 && code <= 65535) {
            rows.push([name, code]);
          }
        }
      }
      if (text(group.touch_layout)) rows.push(['Touch layout', h('code', {}, group.touch_layout)]);
    }
    return rows.length
      ? h('dl', {}, rows.map(([label, value]) => h('div', {}, h('dt', {}, label), h('dd', {}, value))))
      : h('p', {}, 'Open the setup in the client to see these settings.');
  }

  /** Only marketplace slugs make links. Packs and local mods are references. */
  function parts(shared, names) {
    const sections = [];
    if (shared.cosmetics && typeof shared.cosmetics === 'object' && !Array.isArray(shared.cosmetics)) {
      const worn = Object.values(shared.cosmetics).filter(text);
      sections.push(part('Cosmetics', worn.length ? 'You can only wear the ones you own.' : 'No cosmetics equipped.',
        worn.length ? h('ul', {}, worn.map(id => h('li', {}, text(names?.[id]) || id))) : null));
    }
    if (Array.isArray(shared.packs)) {
      const packs = shared.packs.filter(pack => text(pack?.name));
      sections.push(part('Resource packs', packs.length ? 'Highest priority first.' : 'No resource packs active.',
        packs.length ? h('ol', {}, packs.map(pack => h('li', {}, pack.name, ' ', h('small', {}, text(pack.version)),
          text(pack.subpack) && ' · ' + pack.subpack))) : null));
    }
    if (Array.isArray(shared.mods)) {
      const mods = shared.mods.filter(mod => text(mod?.name));
      sections.push(part('Mods', mods.length ? 'Install missing mods separately.' : 'No mods enabled.',
        mods.length ? h('ul', {}, mods.map(mod => {
          const slug = text(mod.slug);
          const name = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug) ? h('a', { href: '/mods/#/mod/' + slug }, mod.name) : mod.name;
          return h('li', {}, name, text(mod.version) && h('small', {}, ' ' + mod.version));
        })) : null));
    }
    for (const [key, title] of PARTS) {
      const group = shared[key];
      if (group && typeof group === 'object' && !Array.isArray(group)) sections.push(part(title, null, settings(key, group)));
    }
    return sections;
  }

  /** Send only the validated id to the launcher and copy the address the client accepts. */
  function actions(id) {
    const link = main.dataset.origin + '/setup/' + id;
    const status = h('p', { role: 'status' });
    const open = h('a', { class: 'cta', href: 'cinnabar://setup/' + id, onclick: () => {
      status.textContent = 'If Cinnabar didn’t open, copy the link and paste it under Settings → Setups.';
    } }, 'Use this setup');
    const copy = button('Copy link', async () => {
      try {
        await window.navigator.clipboard.writeText(link);
        status.textContent = 'Link copied.';
      } catch {
        status.textContent = 'Copy this link manually: ' + link;
      }
    });
    return h('div', { class: 'setup-use' }, h('div', { class: 'row' }, open, copy), status,
      h('p', { class: 'setup-help' }, 'Choose what to use and confirm in the client. ', h('a', { href: '/' }, 'Get Cinnabar')));
  }

  /** Load the publisher's other links on demand without blocking the current setup. */
  function siblings({ id, owner, creator }) {
    const result = h('div', { role: 'status' });
    const more = button('More from ' + creator, async () => {
      more.disabled = true;
      result.textContent = 'Loading setups…';
      try {
        const { setups } = await read('?owner=' + owner);
        const others = setups.filter(item => item?.id !== id && ID.test(text(item?.id)) && text(item.name));
        result.replaceChildren(others.length ? h('ul', {}, others.map(item =>
          h('li', {}, h('a', { href: '/setup/' + item.id }, item.name)))) : 'No other public setups.');
        more.hidden = true;
      } catch {
        result.textContent = 'Other setups could not load. Try again.';
        more.disabled = false;
      }
    });
    return h('div', { class: 'setup-part' }, more, result);
  }

  /** Match the response to the requested link before offering a handoff. */
  async function load() {
    const id = /^\/(?:setup|s)\/([^/]+)\/?$/.exec(window.location.pathname)?.[1];
    if (!id || !ID.test(id)) return message('Setup not found', 'Check the link, or ask its creator for a new one.');
    if (main.contains(document.activeElement)) main.focus();
    main.setAttribute('aria-busy', 'true');
    main.replaceChildren(h('p', { class: 'empty', role: 'status' }, 'Loading setup…'));
    try {
      const setup = preview ? sample(id) : await read('/' + id);
      if (setup === undefined) return message('Setup not found', 'It may have been deleted or made unavailable. Check the link with its creator.');
      const shared = setup.document;
      if (setup.id !== id || shared?.schema !== 1 || !text(shared.name).trim() || !text(setup.creator).trim()
          || !/^[A-Za-z0-9_-]{16}$/.test(text(setup.owner))) throw new Error('Invalid setup');
      const sections = parts(shared, setup.cosmetic_names);
      document.title = shared.name + ' · Cinnabar';
      show(
        h('header', { class: 'setup-heading' }, h('span', {}, preview ? 'Sample setup' : 'Shared setup'),
          h('h1', {}, shared.name), h('p', {}, 'By ' + setup.creator)),
        preview ? h('p', { class: 'notice' }, 'Preview only. This sample isn’t available in the client.') : actions(id),
        sections.length ? h('div', { class: 'setup-parts' }, sections) : h('p', {}, 'No parts were shared.'),
        !preview && siblings(setup));
    } catch {
      message('This setup could not load', 'Check your connection and try again.', load);
    }
  }

  load();
})();
