(function () {
  'use strict';
  const { safeStorage, connect, h, button, showDashboardTab } = window.CinnabarPage;
  const { profileView, paintBanner, themeClass } = window.CinnabarProfileView;
  const REASONS = [['impersonation', 'Pretends to be someone else'], ['abusive', 'Abusive or hateful'], ['spam', 'Spam or advertising'], ['other', 'Something else']];
  const SECTIONS = { character: ['Character', 'The outfit you last wore in game while other players could see you use Cinnabar.'],
    showcase: ['Showcase', ''], badges: ['Badges', ''], member_since: ['Member since', 'The month you created your Cinnabar account.'],
    players_list: ['Players screen in game', 'Lets players on your server open this profile while they can see you use Cinnabar.'] };
  const app = document.getElementById('app');
  const feedback = document.getElementById('feedback');
  const storage = safeStorage();
  const backend = connect(storage, announce);
  let account = null;
  let cosmetics = { items: new Map(), viewer: null };

  /** Announce an outcome through one persistent live region. */
  function announce(message, error = false) { feedback.textContent = message; feedback.classList.toggle('error', error); }

  /** Answer `{status, body}` for every request, including one that never reached the API. */
  async function call(method, path, body) {
    try { return await backend.request(method, path, body); }
    catch (_) { return { status: 0, body: { error: 'Cannot reach Cinnabar. Check your connection and retry.' } }; }
  }

  /** Load the public cosmetics catalog and the 3D viewer. Profiles still show without either. */
  async function loadCosmetics() {
    const base = ((window.CINNABAR_DOWNLOADS || {}).marketplace || {}).api_url;
    try {
      const response = await window.fetch(base + '/cosmetics/catalog');
      const catalog = response.ok ? await response.json() : { items: [] };
      cosmetics = { items: new Map(catalog.items.map(item => [item.id, item])),
        viewer: window.CinnabarCosmeticViewer.createViewer(url => new URL(url, base).href) };
    } catch (_) { /* names and pictures stay out */ }
  }

  /** Read the signed-in account; visitors without one get null. */
  async function loadAccount() {
    const result = await call('GET', '/me');
    account = result.status === 200 ? result.body.account : null;
    showDashboardTab(storage, account);
  }

  /** Replace the page and paint its banners, which need the page's colours. */
  function mount(...nodes) {
    app.replaceChildren(...nodes.filter(Boolean));
    for (const page of app.querySelectorAll('.profile')) page.paint();
  }

  /** A message in place of a profile. */
  const notice = (title, text, ...actions) => h('section', { class: 'empty' }, h('h1', {}, title), h('p', {}, text), actions);

  /** Sign in with Google, or with a sample account in the preview. */
  async function signInChoices() {
    if (backend.backend !== 'mock') return button('Sign in with Google', () => backend.signIn(), 'btn primary');
    const personas = await call('GET', '/auth/personas');
    return h('div', { class: 'personas' }, personas.body.map(persona => button(h('span', {}, persona.username || 'New player',
      h('small', {}, persona.blurb)), async () => { await call('POST', '/auth/preview', { id: persona.id }); await start(); })));
  }

  /** The report form for one profile. It keeps what was typed when sending fails. */
  async function reportForm(handle, place) {
    if (!account) return place.replaceChildren(h('section', { class: 'sidebox' }, h('h2', {}, 'Sign in to report'),
      h('p', { class: 'gap' }, 'Reports need a Cinnabar account, so staff can stop false ones.'), await signInChoices()));
    const reason = h('select', { id: 'report-reason' }, REASONS.map(([value, label]) => h('option', { value }, label)));
    const details = h('textarea', { id: 'report-details', maxlength: 1000 });
    const error = h('p', { class: 'error', role: 'alert' });
    const send = h('button', { type: 'submit', class: 'btn primary' }, 'Send report');
    place.replaceChildren(h('form', { class: 'sidebox', onsubmit: async event => {
      event.preventDefault();
      send.disabled = true;
      const result = await call('POST', '/profiles/' + handle + '/reports', { reason: reason.value, details: details.value });
      send.disabled = false;
      if (result.status !== 200) { error.textContent = result.body.error; return; }
      place.replaceChildren(); announce('Report sent. Staff will look at this profile.');
    } }, h('h2', {}, 'Report @' + handle), h('label', { class: 'field gap', for: 'report-reason' }, 'Reason', reason),
    h('label', { class: 'field', for: 'report-details' }, 'What should staff know? (optional)', details), error,
    h('div', { class: 'row' }, send, button('Cancel', () => place.replaceChildren()))));
    reason.focus();
  }

  /** Show the public profile of a handle. */
  async function publicPage(handle) {
    const [result] = await Promise.all([call('GET', '/profiles/' + handle), loadAccount(), loadCosmetics()]);
    if (result.status === 404) return mount(notice('No public profile here', 'Nobody uses this name, or their profile isn’t public.',
      h('a', { class: 'btn primary', href: '/' }, 'Cinnabar home')));
    if (result.status !== 200) return mount(notice('This profile could not load', result.body.error, button('Try again', start, 'btn primary')));
    const profile = result.body, place = h('div', { class: 'gap' });
    document.title = '@' + profile.handle + ' · Cinnabar';
    mount(profileView(profile, cosmetics, h('div', { class: 'profile-actions' }, account?.id === profile.id
      ? h('a', { class: 'btn quiet', href: '/profile/' }, 'Edit your profile')
      : button('Report profile', () => reportForm(profile.handle, place)), place)));
  }

  /** One group of picture choices that behaves as radio buttons. */
  function choices(legend, name, values, current, draw, changed) {
    return h('fieldset', { class: 'choices' }, h('legend', {}, legend), h('div', { class: 'choice-row' }, values.map(value =>
      h('label', { class: 'choice' }, h('input', { type: 'radio', name, value, checked: value === current, onchange: () => changed(value) }), draw(value),
        h('span', {}, value.charAt(0).toUpperCase() + value.slice(1))))));
  }

  /** The form that claims a username or changes it, which the API allows once a month. */
  function handleForm(mine) {
    const input = h('input', { id: 'profile-handle', required: true, minlength: 3, maxlength: 16, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', value: mine.handle || '' });
    const error = h('p', { class: 'error', role: 'alert' });
    const locked = mine.handle_change_at && new Date(mine.handle_change_at).toLocaleDateString([], { dateStyle: 'long' });
    input.disabled = !!locked;
    return h('form', { class: 'sidebox', onsubmit: async event => {
      event.preventDefault();
      const result = await call('POST', '/me/profile/username', { username: input.value.trim() });
      if (result.status !== 200) { error.textContent = result.body.error; input.focus(); return; }
      announce('Your username is @' + result.body.handle + '.'); editor(result.body);
    } }, h('label', { class: 'field', for: 'profile-handle' }, 'Username', input,
      h('span', { class: 'hint' }, locked ? 'You can change it again on ' + locked + '.' : mine.handle
        ? 'Changing it also changes your profile’s address. You can do this once every 30 days, and nobody else can take your old name for 30 days.'
        : 'Your profile’s address will be cinnabar.gg/@username. Use 3–16 letters, digits or underscores.')), error,
    mine.handle && !mine.handle_allowed ? h('p', { class: 'warning small' }, 'This username is now reserved. Change it to publish your profile.') : null,
    locked ? null : h('button', { type: 'submit', class: 'btn' }, mine.handle ? 'Change username' : 'Claim username'));
  }

  /** The profile editor, drawn from the API's answer to the last read or write. */
  function editor(mine) {
    const draft = structuredClone(mine.profile), { options } = mine;
    const preview = h('div', { class: 'profile-preview' }), error = h('p', { class: 'error', role: 'alert' });
    const count = h('span', { class: 'hint' });
    const on = section => draft.visible.includes(section);

    /** Redraw the preview from what is on the form, with the server's own facts. */
    function refresh() {
      count.textContent = [...draft.bio].length + ' of ' + options.bio_max + ' characters';
      const live = mine.public || {};
      preview.replaceChildren(profileView({ handle: mine.handle || 'username', bio: draft.bio, banner: draft.banner, color: draft.color,
        ...(on('member_since') ? { member_since: live.member_since } : {}), ...(on('badges') ? { badges: mine.badges } : {}),
        ...(on('character') ? { character: live.character } : {}), ...(on('showcase') ? { showcase: draft.showcase } : {}) }, cosmetics));
      if (preview.isConnected) preview.firstChild.paint();
    }
    /** Send the draft; `published` sets whether the page is public. */
    async function save(published, message) {
      error.textContent = '';
      const { bio, banner, color, showcase, visible } = draft;
      const result = await call('POST', '/me/profile', { published, bio, banner, color, showcase, visible });
      if (result.status !== 200) { error.textContent = result.body.error; return; }
      announce(message); editor(result.body);
    }
    /** Add or remove one value, keeping the order choices were made in. */
    const toggle = (list, value, wanted) => wanted ? [...list, value] : list.filter(item => item !== value);
    const bio = h('input', { id: 'profile-bio', maxlength: options.bio_max * 2, value: draft.bio, oninput: () => { draft.bio = bio.value; refresh(); } });
    const wearable = mine.wearable.map(id => cosmetics.items.get(id)).filter(Boolean);
    const boxes = wearable.map(item => h('label', { class: 'row' }, h('input', { type: 'checkbox', value: item.id, checked: draft.showcase.includes(item.id),
      onchange: event => { draft.showcase = toggle(draft.showcase, item.id, event.target.checked); limit(); refresh(); } }), item.display_name));
    /** Stop at the largest showcase the API takes. */
    function limit() {
      for (const box of boxes.map(label => label.querySelector('input'))) box.disabled = !box.checked && draft.showcase.length >= options.showcase_max;
    }
    const published = mine.profile.published;
    const state = mine.hidden_reason !== null ? h('p', { class: 'notice' }, h('b', {}, 'Staff hid your profile. '), mine.hidden_reason)
      : mine.public ? h('p', { class: 'notice' }, 'Public at ', h('a', { href: '/@' + mine.handle }, 'cinnabar.gg/@' + mine.handle))
        : h('p', { class: 'notice' }, 'Your profile is private. Nobody else can see it until you publish it.');
    const form = h('form', { class: 'sidebox', onsubmit: event => { event.preventDefault(); save(published, 'Profile saved.'); } },
      h('label', { class: 'field', for: 'profile-bio' }, 'Bio', bio, count),
      choices('Banner', 'banner', options.banners, draft.banner, value => h('canvas', { class: 'choice-banner', 'data-banner': value, 'aria-hidden': 'true' }),
        value => { draft.banner = value; refresh(); }),
      choices('Colour', 'color', options.colors, draft.color, value => h('span', { class: 'swatch ' + themeClass(value), 'aria-hidden': 'true' }),
        value => { draft.color = value; repaint(); refresh(); }),
      wearable.length ? h('fieldset', { class: 'choices' }, h('legend', {}, 'Showcase, up to ' + options.showcase_max), h('div', { class: 'choice-list' }, boxes)) : null,
      h('fieldset', { class: 'choices' }, h('legend', {}, 'What to show'), options.sections.filter(section => SECTIONS[section]).map(section =>
        h('label', { class: 'row' }, h('input', { type: 'checkbox', value: section, checked: on(section),
          onchange: event => { draft.visible = toggle(draft.visible, section, event.target.checked); refresh(); } }),
        h('span', {}, SECTIONS[section][0], SECTIONS[section][1] ? h('small', { class: 'muted' }, SECTIONS[section][1]) : null)))),
      error, h('div', { class: 'review-actions' },
        published ? [h('button', { type: 'submit', class: 'btn primary' }, 'Save changes'), button('Unpublish', () => save(false, 'Your profile is private again.'))]
          : [button('Publish profile', () => save(true, 'Your profile is public.'), 'btn primary'), h('button', { type: 'submit', class: 'btn' }, 'Save without publishing')]));
    const banners = [...form.querySelectorAll('.choice-banner')];
    /** Show the banner choices in the chosen colour. */
    function repaint() { for (const canvas of banners) { canvas.className = 'choice-banner ' + themeClass(draft.color); paintBanner(canvas, canvas.getAttribute('data-banner')); } }
    const removal = h('div', { class: 'gap' });
    const askDelete = () => removal.replaceChildren(h('p', {}, 'Delete your profile? Its text, showcase and outfit are erased. You keep your username and cosmetics.'),
      h('div', { class: 'review-actions' }, button('Delete profile', async () => {
        const result = await call('POST', '/me/profile/delete');
        if (result.status !== 200) return announce(result.body.error, true);
        announce('Your profile was deleted.'); editor(result.body);
      }, 'btn primary'), button('Keep it', () => removal.replaceChildren())));
    refresh(); limit();
    app.replaceChildren(h('div', { class: 'market-heading dashboard-heading' }, h('div', {}, h('h1', {}, 'Your profile'))), state,
      h('div', { class: 'profile-editor' }, h('div', { class: 'stack' }, handleForm(mine), form,
        mine.saved ? h('div', {}, button('Delete profile…', askDelete), removal) : null), h('section', { 'aria-label': 'Preview' }, preview)));
    preview.firstChild.paint(); repaint();
  }

  /** The owner's page: sign in, then edit. */
  async function ownPage() {
    document.title = 'Your profile · Cinnabar';
    await Promise.all([loadAccount(), loadCosmetics()]);
    if (!account) return mount(h('section', { class: 'sidebox dashboard-login' }, h('h1', {}, 'Your profile'),
      h('p', { class: 'gap' }, 'Sign in to make a public page for your Cinnabar character, cosmetics and badges.'), await signInChoices()));
    const mine = await call('GET', '/me/profile');
    if (mine.status !== 200) return mount(notice('Your profile could not load', mine.body.error, button('Try again', start, 'btn primary')));
    editor(mine.body);
  }

  /** Draw the page its address names: `/@handle`, or the signed-in player's editor. */
  async function start() {
    let path = location.pathname;
    try { path = decodeURIComponent(path); } catch (_) { /* not a handle */ }
    const handle = /^\/@(\w{1,16})\/?$/.exec(path)?.[1];
    await (handle ? publicPage(handle) : ownPage());
  }

  document.getElementById('preview-note').hidden = backend.backend !== 'mock';
  if (new URLSearchParams(location.search).get('signin_error')) {
    announce('Sign-in could not finish. Please retry.', true);
    window.history.replaceState(null, '', location.pathname);
  }
  start();
})();
