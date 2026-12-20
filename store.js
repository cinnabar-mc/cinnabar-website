(function () {
  "use strict";
  const core = window.CinnabarStore;
  const base = window.CINNABAR_DOWNLOADS.marketplace.api_url.replace(/\/$/, '');
  const main = document.getElementById('store');
  const accountBox = document.getElementById('store-account');
  const banner = document.getElementById('store-banner');
  const feedback = document.getElementById('store-feedback');
  const linkDialog = document.getElementById('link-dialog');
  let session = { account: null, owned_cosmetics: [], csrf: null };
  let products = null;
  let failure = null;
  let pending = null;
  let linkTimer = null;
  let catalog = new Map();
  const models = window.CinnabarCosmeticViewer;
  const viewer = models ? models.createViewer(path => new URL(path, base + '/').href) : null;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** Builds an element with attributes, event handlers (`on*` functions) and children. */
  function h(tag, attributes, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes || {})) {
      if (value === null || value === undefined || value === false) continue;
      if (typeof value === 'function') node.addEventListener(name.slice(2), value);
      else node.setAttribute(name, value === true ? '' : value);
    }
    node.append(...children.flat().filter(child => child !== null && child !== undefined && child !== false));
    return node;
  }

  /** Calls the API with the website session, answering `{status, body}`; network failures answer status 0. */
  async function api(method, path, body) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET' && session.csrf) headers['X-Cinnabar-CSRF'] = session.csrf;
    try {
      const response = await fetch(base + path, { method, credentials: 'include', referrerPolicy: 'strict-origin', headers,
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
      const data = response.status === 204 ? null : await response.json().catch(() => null);
      return { status: response.status, body: data };
    } catch (_) {
      return { status: 0, body: null };
    }
  }

  function announce(text, isError) {
    feedback.textContent = text;
    feedback.classList.toggle('error', !!isError);
  }

  async function loadSession() {
    const me = await api('GET', '/me');
    if (me.status === 200 && me.body) session = { ...me.body, owned_cosmetics: me.body.owned_cosmetics || [] };
  }

  async function loadProducts() {
    const list = await api('GET', '/shop/products');
    if (list.status === 200 && list.body && Array.isArray(list.body.products)) { products = list.body.products; failure = null; }
    else { products = null; failure = list.status === 503 ? 'closed' : 'unavailable'; }
  }

  async function loadCatalog() {
    const response = await api('GET', '/cosmetics/catalog');
    if (response.status === 200 && response.body && Array.isArray(response.body.items)) catalog = new Map(response.body.items.map(item => [item.id, item]));
  }

  /** A canvas drawing the product's real models, turning while hovered, or null when they can't be drawn. */
  function model(product) {
    const items = product.items.map(item => catalog.get(item.id));
    if (!viewer || items.some(item => !item)) return null;
    const canvas = h('canvas', { class: 'product-model', width: 640, height: 400, 'aria-hidden': 'true' });
    const rest = models.yawFor(items);
    let frame = 0, start = 0;
    const show = yaw => viewer.render(canvas, items, yaw).catch(() => canvas.replaceWith(glyph(product)));
    const spin = time => { start = start || time; show(rest + (time - start) / 25); frame = requestAnimationFrame(spin); };
    canvas.addEventListener('pointerenter', () => { if (!still) frame = requestAnimationFrame(spin); });
    canvas.addEventListener('pointerleave', () => { cancelAnimationFrame(frame); start = 0; show(rest); });
    queueMicrotask(() => show(rest));
    return canvas;
  }

  function glyph(product) {
    return h('span', { class: 'product-glyph', 'aria-hidden': 'true' }, product.items.length > 1 ? '×' + product.items.length : core.slotName(product.items[0].slot));
  }

  function signIn() {
    location.assign(base + '/auth/google/start?return_to=' + encodeURIComponent(location.origin + location.pathname));
  }

  async function signOut() {
    await api('POST', '/auth/signout');
    session = { account: null, owned_cosmetics: [], csrf: null };
    render(); announce('Signed out.');
  }

  /** Shows a one-time code for Cinnabar's account settings and waits for the game to confirm the link. */
  async function linkXbox() {
    const body = document.getElementById('link-body');
    body.replaceChildren(h('p', { class: 'muted' }, 'Getting a code…'));
    linkDialog.showModal();
    const issued = await api('POST', '/me/xbox/link-code');
    if (issued.status !== 200) {
      body.replaceChildren(h('p', { class: 'error' }, (issued.body && issued.body.error) || 'Couldn’t get a code. Try again.'));
      return;
    }
    body.replaceChildren(
      h('p', {}, 'In Cinnabar, open Settings → Account → Link website account and enter this code.'),
      h('p', { class: 'link-code', 'aria-label': 'Link code ' + issued.body.code.split('').join(' ') }, issued.body.code),
      h('p', { class: 'small muted' }, 'The code works for ten minutes. This window closes once the game confirms.'));
    const poll = async () => {
      if (!linkDialog.open) return;
      await loadSession();
      if (session.account && session.account.xbox) { linkDialog.close(); render(); announce('Xbox linked to ' + session.account.xbox.gamertag + '.'); return; }
      linkTimer = window.setTimeout(poll, 4000);
    };
    linkTimer = window.setTimeout(poll, 4000);
  }

  async function buy(product) {
    if (pending) return;
    pending = product.id; render();
    announce('Opening checkout…');
    const result = await api('POST', '/shop/checkout', { product_id: product.id });
    if (result.status === 200 && result.body && /^https:\/\//.test(result.body.url)) { location.assign(result.body.url); return; }
    pending = null;
    if (result.status === 401) await loadSession();
    render();
    announce((result.body && result.body.error) || 'Checkout couldn’t open. Try again in a minute.', true);
  }

  function renderAccount() {
    const account = session.account;
    if (!account) { accountBox.replaceChildren(h('button', { type: 'button', class: 'btn quiet auth-provider', onclick: signIn }, 'Sign in with Google')); return; }
    accountBox.replaceChildren(h('div', { class: 'account-details' },
      h('span', { class: 'who small' }, account.username || 'Cinnabar player',
        h('small', {}, account.xbox ? 'Delivers to ' + account.xbox.gamertag : 'No Xbox linked')),
      h('div', { class: 'account-actions' },
        account.xbox ? null : h('button', { type: 'button', class: 'btn quiet', onclick: linkXbox }, 'Link Xbox'),
        h('button', { type: 'button', class: 'btn quiet', onclick: signOut }, 'Sign out'))));
  }

  function action(product) {
    const state = core.offerState(product, session);
    const amount = core.price(product.price, product.currency);
    if (state.kind === 'owned') return h('span', { class: 'tag good owned' }, 'Owned');
    if (state.kind === 'signin') return h('button', { type: 'button', class: 'btn primary', onclick: signIn }, 'Sign in to buy');
    if (state.kind === 'link') return h('button', { type: 'button', class: 'btn primary', onclick: linkXbox }, 'Link Xbox to buy');
    return h('button', { type: 'button', class: 'btn primary', onclick: () => buy(product), disabled: !!pending,
      'aria-busy': pending === product.id ? 'true' : null, 'aria-label': 'Buy ' + product.name + ' for ' + amount },
    pending === product.id ? 'Opening…' : 'Buy');
  }

  function card(product) {
    const state = core.offerState(product, session);
    const set = product.items.length > 1;
    const save = core.saving(product, products);
    const art = product.image_url
      ? h('img', { src: product.image_url, alt: '', loading: 'lazy', width: 320, height: 200 })
      : model(product) || glyph(product);
    return h('article', { class: 'product-card' + (set ? ' product-set' : ''), 'data-collection': core.collection(product) || null },
      h('div', { class: 'product-art' }, art),
      h('div', { class: 'product-body' },
        h('div', { class: 'product-tags' },
          set ? h('span', { class: 'tag' }, 'Set') : h('span', { class: 'tag' }, core.slotName(product.items[0].slot)),
          save ? h('span', { class: 'tag warning' }, 'Save ' + core.price(save, product.currency)) : null,
          set && state.ownedCount && state.kind !== 'owned' ? h('span', { class: 'tag muted' }, 'You own ' + state.ownedCount + ' of ' + product.items.length) : null),
        h('h3', {}, product.name),
        set ? h('p', { class: 'small muted' }, product.items.map(item => item.display_name).join(' · ')) : (product.description ? h('p', { class: 'small muted' }, product.description) : null),
        h('div', { class: 'product-buy' },
          h('span', { class: 'product-price' },
            product.original_price > product.price ? h('s', { class: 'muted' }, core.price(product.original_price, product.currency)) : null,
            core.price(product.price, product.currency)),
          action(product))));
  }

  function render() {
    renderAccount();
    if (failure) {
      main.replaceChildren(h('div', { class: 'empty' },
        h('h2', {}, failure === 'closed' ? 'The store opens soon' : 'The store can’t be reached'),
        h('p', {}, failure === 'closed' ? 'Cosmetics go on sale here shortly.' : 'Try again in a minute.')));
      return;
    }
    if (!products) return;
    if (!products.length) { main.replaceChildren(h('div', { class: 'empty' }, h('h2', {}, 'Nothing for sale right now'), h('p', {}, 'Check back soon.'))); return; }
    main.replaceChildren(...core.shelves(products).map(shelf => h('section', { class: 'shelf', 'data-collection': shelf.key || null, 'aria-labelledby': 'shelf-' + (shelf.key || 'more') },
      h('h2', { class: 'rule-title shelf-title', id: 'shelf-' + (shelf.key || 'more') }, shelf.title),
      h('div', { class: 'product-grid' }, shelf.products.map(card)))));
  }

  document.getElementById('link-close').addEventListener('click', () => linkDialog.close());
  linkDialog.addEventListener('close', () => window.clearTimeout(linkTimer));

  const returned = core.checkoutMessage(location.search);
  if (returned) {
    banner.hidden = false;
    banner.classList.add(returned.tone);
    banner.textContent = returned.text;
    history.replaceState(null, '', location.pathname);
  }

  Promise.all([loadSession(), loadProducts(), loadCatalog()]).then(() => {
    render();
    if (returned && returned.tone === 'good') {
      let checks = 0;
      const refresh = async () => { await loadSession(); render(); if (++checks < 6) window.setTimeout(refresh, 5000); };
      window.setTimeout(refresh, 3000);
    }
  });
})();
