(function () {
  'use strict';
  const { safeStorage, connect, h, button, showDashboardTab } = window.CinnabarPage;
  const { profileView, paintBanner, themeClass } = window.CinnabarProfileView;
  const REASONS = [['impersonation', 'Pretends to be someone else'], ['abusive', 'Abusive or hateful'], ['spam', 'Spam or advertising'], ['other', 'Something else']];
  const SECTIONS = { character: ['Character', 'Your skin and the outfit you last wore while other players could see you use Cinnabar.'],
    showcase: ['Showcase', ''], badges: ['Badges', ''], member_since: ['Member since', 'The month you created your Cinnabar account.'],
    players_list: ['Players screen in game', 'Lets players on your server open this profile while they can see you use Cinnabar.'] };
  const app = document.getElementById('app');
  const feedback = document.getElementById('feedback');
  const storage = safeStorage();
  const backend = connect(storage, announce);
  let account = null;
  let writing = false;
  let cosmetics = { items: new Map(), viewer: null };

  /** Announce an outcome through one persistent live region. */
  function announce(message, error = false) { feedback.textContent = message; feedback.classList.toggle('error', error); }

  /** Answer `{status, body}` for every request, including one that never reached the API. */
  async function call(method, path, body) {
    try { return await backend.request(method, path, body); }
    catch (_) { return { status: 0, body: { error: 'Cannot reach Cinnabar. Check your connection and retry.' } }; }
  }

  /** Serialize owner changes so an older response cannot undo a privacy choice. */
  async function write(path, body) {
    if (writing) return null;
    writing = true;
    app.inert = true;
    try { return await call('POST', '/me/profile' + path, body); }
    finally { app.inert = false; writing = false; }
  }

  /** Load the public cosmetics catalog and the 3D viewer. Profiles still show without either. */
  async function loadCosmetics() {
    const base = ((window.CINNABAR_DOWNLOADS || {}).marketplace || {}).api_url;
    if (cosmetics.items.size) return;
    const viewer = window.CinnabarCosmeticViewer;
    cosmetics.loadSkin ||= viewer?.createSkinLoader(base);
    cosmetics.viewer ||= viewer?.createViewer(base, cosmetics.loadSkin);
    if (!base) return;
    try {
      const response = await window.fetch(base + '/cosmetics/catalog', { signal: AbortSignal.timeout(5000), credentials: 'omit' });
      if (!response.ok) return;
      const catalog = await response.json();
      cosmetics.items = new Map(catalog.items.map(item => [item.id, item]));
    } catch (_) { /* Profiles and saved choices still work without pictures. */ }
  }

  /** Read the signed-in account; visitors without one get null. */
  async function loadAccount() {
    const result = await call('GET', '/me');
    account = result.status === 200 ? result.body.account : null;
    showDashboardTab(storage, account);
    return result;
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

  /** Use the same response for malformed, private, suspended and unknown handles. */
  function missing() {
    mount(notice('No public profile here', 'Nobody uses this name, or their profile isn’t public.',
      h('a', { class: 'btn primary', href: '/' }, 'Cinnabar home')));
  }

  /** Leave a selectable address beside the button if clipboard access is denied. */
  function copyLink(handle) {
    const url = 'https://cinnabar.gg/@' + handle;
    const fallback = h('span', { class: 'profile-url', hidden: true }, url);
    let reset;
    const copy = button('Copy link', async () => {
      try { await window.navigator.clipboard.writeText(url); }
      catch (_) { fallback.hidden = false; announce('Copy this link: ' + url); return; }
      fallback.hidden = true;
      copy.textContent = 'Copied';
      announce('Profile link copied.');
      window.clearTimeout(reset);
      reset = window.setTimeout(() => { copy.textContent = 'Copy link'; }, 2000);
    });
    return [copy, fallback];
  }

  /** Show the public profile of a handle. */
  async function publicPage(handle) {
    const [result] = await Promise.all([call('GET', '/profiles/' + handle), loadAccount(), loadCosmetics()]);
    if (result.status === 404) return missing();
    if (result.status !== 200) return mount(notice('This profile could not load', result.body.error, button('Try again', start, 'btn primary')));
    const profile = result.body, place = h('div');
    const owner = account && account.id === profile.id;
    document.title = '@' + profile.handle + ' · Cinnabar';
    const actions = h('div', { class: 'profile-actions' }, copyLink(profile.handle),
      account ? h('a', { class: owner ? 'btn primary' : 'btn quiet', href: '/profile/' }, owner ? 'Edit your profile' : 'Your profile') : null);
    const footer = owner ? null : h('footer', { class: 'profile-footer' },
      button('Report profile', () => reportForm(profile.handle, place), 'btn report-link'), place);
    mount(profileView(profile, cosmetics, actions, footer));
  }

  /** One group of picture choices that behaves as radio buttons. */
  function choices(legend, name, values, current, draw, changed) {
    return h('fieldset', { class: 'choices' }, h('legend', {}, legend), h('div', { class: 'choice-row' }, values.map(value =>
      h('label', { class: 'choice' }, h('input', { type: 'radio', name, value, checked: value === current, onchange: () => changed(value) }), draw(value),
        h('span', {}, value.charAt(0).toUpperCase() + value.slice(1))))));
  }

  /** The form that claims a username or changes it, which the API allows once a month. */
  function handleForm(mine, draft) {
    const input = h('input', { id: 'profile-handle', required: true, minlength: 3, maxlength: 16, pattern: '[A-Za-z0-9_]{3,16}', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', value: mine.handle || '' });
    const error = h('p', { class: 'error', role: 'alert' });
    const locked = mine.handle_change_at && new Date(mine.handle_change_at).toLocaleDateString([], { dateStyle: 'long' });
    input.disabled = !!locked;
    return h('form', { class: 'profile-section', onsubmit: async event => {
      event.preventDefault();
      const result = await write('/username', { username: input.value.trim() });
      if (!result) return;
      if (result.status !== 200) { error.textContent = result.body.error; input.focus(); return; }
      announce('Your username is @' + result.body.handle + '.'); editor(result.body, draft);
    } }, h('h2', {}, 'Address'), h('label', { class: 'field', for: 'profile-handle' }, 'Username',
      h('span', { class: 'profile-address' }, h('span', { 'aria-hidden': 'true' }, 'cinnabar.gg/@'), input),
      h('span', { class: 'hint' }, locked ? 'You can change it again on ' + locked + '.' : mine.handle
        ? 'Changing it also changes your profile’s address. You can do this once every 30 days, and nobody else can take your old name for 30 days.'
        : 'Use 3–16 letters, digits or underscores.')), error,
    mine.handle && !mine.handle_allowed ? h('p', { class: 'warning small' }, 'This username is now reserved. Change it to publish your profile.') : null,
    locked ? null : h('button', { type: 'submit', class: 'btn' }, mine.handle ? 'Change username' : 'Claim username'));
  }

  /** Change the saved skin separately from the profile draft. */
  function skinFields(mine, draft) {
    const { skin } = mine;
    const error = h('p', { class: 'error', role: 'alert' });
    const slim = h('input', { type: 'checkbox', id: 'profile-slim', checked: skin?.slim });
    const file = h('input', { type: 'file', id: 'profile-skin', accept: 'image/png', 'aria-describedby': 'skin-hint skin-visibility' });
    const notice = h('span', { class: 'hint', id: 'skin-visibility', 'aria-live': 'polite' });
    const publicCharacter = mine.public?.character != null;
    const hiding = () => publicCharacter && !draft.visible.includes('character');
    let reading = false;
    /** Check current visibility again after the asynchronous file read. */
    function updateUpload() {
      file.disabled = reading || hiding();
      notice.textContent = hiding() ? 'Save changes to hide Character before uploading.' :
        publicCharacter ? 'Uploading immediately updates your public Character.' : '';
    }
    /** Preserve unsaved text, choices and visibility after either mutation. */
    async function change(upload) {
      const result = await write(upload ? '/skin' : '/skin/delete', upload || {});
      if (!result) return;
      if (result.status !== 200) { error.textContent = result.body.error; return; }
      announce(upload ? 'Skin uploaded.' : 'Skin removed.');
      editor(result.body, draft);
    }
    file.addEventListener('change', async () => {
      const png = file.files[0];
      if (!png || file.disabled) return;
      file.value = '';
      error.textContent = '';
      reading = true;
      updateUpload();
      let bytes;
      try { bytes = await window.CinnabarCosmeticViewer.readSkin(png); }
      catch (reason) { error.textContent = reason.message; return; }
      finally { reading = false; updateUpload(); }
      if (file.isConnected && !hiding()) await change({ bytes, slim: !!slim.checked });
    });
    updateUpload();
    const fields = h('fieldset', { class: 'choices profile-skin' }, h('legend', {}, 'Skin'),
      skin ? h('div', { class: 'row between' }, h('span', { class: 'small muted' }, skin.source === 'client' ? 'Synced from Cinnabar' : 'Uploaded on website'),
        button('Remove skin', () => change(null))) : null,
      h('label', { class: 'row' }, slim, 'Upload with slim arms (Alex)'),
      h('label', { class: 'field', for: 'profile-skin' }, 'Upload skin PNG', file,
        h('span', { class: 'hint', id: 'skin-hint' }, '64×64, 64×32 or 128×128 PNG, up to 64 KiB. 64×32 skins use classic arms. Also syncs automatically from Cinnabar when Xbox is linked.'),
        notice), error);
    return { fields, updateUpload };
  }

  /** The profile editor, drawn from the API's answer to the last read or write. */
  function editor(mine, draft = structuredClone(mine.profile)) {
    const { options } = mine;
    const preview = h('div'), error = h('p', { class: 'error', role: 'alert' });
    const count = h('span', { class: 'profile-count' });
    const on = section => draft.visible.includes(section);

    /** Editing text should leave the current pose and loaded canvases intact. */
    function updateBio() {
      count.textContent = [...draft.bio].length + ' of ' + options.bio_max + ' characters';
      const text = preview.querySelector('.profile-bio');
      text.hidden = !draft.bio;
      text.textContent = draft.bio;
    }

    /** Redraw the preview from what is on the form, with the server's own facts. */
    function refresh() {
      const live = mine.public || {};
      preview.replaceChildren(profileView({ handle: mine.handle || 'username', bio: draft.bio, banner: draft.banner, color: draft.color,
        ...(on('member_since') ? { member_since: live.member_since } : {}), ...(on('badges') ? { badges: mine.badges } : {}),
        ...(on('character') ? { character: live.character, skin: mine.skin } : {}), ...(on('showcase') ? { showcase: draft.showcase.filter(id => mine.wearable.includes(id)) } : {}) }, cosmetics));
      updateBio();
      if (preview.isConnected) preview.firstChild.paint();
    }
    /** Take down the saved page independently of unsaved or invalid edits. */
    async function save(published) {
      const unpublish = mine.profile.published && !published;
      error.textContent = '';
      const { bio, banner, color, showcase, visible } = unpublish ? mine.profile : draft;
      const result = await write('', { published, bio, banner, color, showcase, visible });
      if (!result) return;
      if (result.status !== 200) { error.textContent = result.body.error; return; }
      announce(unpublish ? 'Your profile is private. Unsaved edits are still in the form.'
        : result.body.public ? 'Your public profile was saved.' : 'Profile saved. It isn’t public.');
      editor(result.body, unpublish ? draft : undefined);
    }
    /** Add or remove one value, keeping the order choices were made in. */
    const toggle = (list, value, wanted) => wanted ? [...list, value] : list.filter(item => item !== value);
    const bio = h('input', { id: 'profile-bio', maxlength: options.bio_max * 2, value: draft.bio, oninput: () => { draft.bio = bio.value; updateBio(); } });
    const wearable = [...new Set([...mine.wearable, ...draft.showcase])];
    const selected = h('span', { class: 'profile-count', 'aria-live': 'polite' });
    const boxes = wearable.map(id => h('label', { class: 'row' }, h('input', { type: 'checkbox', value: id, checked: draft.showcase.includes(id),
      onchange: event => { draft.showcase = toggle(draft.showcase, id, event.target.checked); limit(); refresh(); } }),
      cosmetics.items.get(id)?.display_name || id, mine.wearable.includes(id) ? null : ' (unavailable)'));
    /** Stop at the largest showcase the API takes. */
    function limit() {
      selected.textContent = draft.showcase.length + ' of ' + options.showcase_max;
      for (const box of boxes.map(label => label.querySelector('input'))) box.disabled = !box.checked && (!mine.wearable.includes(box.value) || draft.showcase.length >= options.showcase_max);
    }
    const published = mine.profile.published;
    const hidden = mine.hidden_reason != null;
    const live = !hidden && mine.public;
    const status = h('span', { class: 'tag ' + (hidden ? 'warning' : live ? 'good' : 'muted') },
      hidden ? 'Hidden by staff' : live ? 'Public' : 'Private');
    const state = hidden ? h('p', { class: 'notice' }, h('b', {}, 'Staff hid your profile. '), mine.hidden_reason)
      : live ? h('p', { class: 'muted small' }, 'Public at cinnabar.gg/@' + live.handle)
        : h('p', { class: 'muted' }, published ? 'Your profile is not currently visible to other players.'
          : 'Your profile is private. Nobody else can see it until you publish it.');
    const heading = h('header', { class: 'profile-editor-header' },
      h('div', {}, h('div', { class: 'profile-name-row' }, h('h1', {}, 'Your profile'), status), state),
      live ? h('div', { class: 'profile-actions' }, h('a', { class: 'btn primary', href: '/@' + live.handle }, 'View public profile'),
        copyLink(live.handle)) : null);
    const { fields, updateUpload } = skinFields(mine, draft);
    const form = h('form', { onsubmit: event => { event.preventDefault(); save(published); } },
      h('section', { class: 'profile-section' }, h('h2', {}, 'Appearance'),
        h('label', { class: 'field', for: 'profile-bio' }, h('span', { class: 'row between' }, 'Bio', count), bio),
        choices('Banner', 'banner', options.banners, draft.banner, value => h('canvas', { class: 'choice-banner', 'data-banner': value, 'aria-hidden': 'true' }),
          value => { draft.banner = value; refresh(); }),
        choices('Colour', 'color', options.colors, draft.color, value => h('span', { class: 'swatch ' + themeClass(value), 'aria-hidden': 'true' }),
          value => { draft.color = value; repaint(); refresh(); }),
        fields),
      h('fieldset', { class: 'profile-section' }, h('legend', {}, 'Showcase', selected),
        wearable.length ? h('div', { class: 'choice-list' }, boxes) : h('p', { class: 'muted' }, 'You have no cosmetics to showcase yet.')),
      h('fieldset', { class: 'profile-section' }, h('legend', {}, 'Visibility'), options.sections.filter(section => SECTIONS[section]).map(section =>
        h('label', { class: 'row' }, h('input', { type: 'checkbox', value: section, checked: on(section),
          onchange: event => { draft.visible = toggle(draft.visible, section, event.target.checked); updateUpload(); refresh(); } }),
        h('span', {}, SECTIONS[section][0], SECTIONS[section][1] ? h('small', { class: 'muted' }, SECTIONS[section][1]) : null)))),
      error, h('div', { class: 'review-actions' },
        published ? [h('button', { type: 'submit', class: 'btn primary' }, 'Save changes'), button('Unpublish', () => save(false))]
          : [button('Publish profile', () => save(true), 'btn primary'), h('button', { type: 'submit', class: 'btn' }, 'Save without publishing')]));
    const banners = [...form.querySelectorAll('.choice-banner')];
    /** Show the banner choices in the chosen colour. */
    function repaint() { for (const canvas of banners) { canvas.className = 'choice-banner ' + themeClass(draft.color); paintBanner(canvas, canvas.getAttribute('data-banner')); } }
    const removal = h('div', { class: 'gap' });
    /** Ask for confirmation before erasing the stored profile. */
    const askDelete = () => removal.replaceChildren(h('p', {}, 'Delete your profile? Its text, showcase and outfit are erased. You keep your username and cosmetics.'),
      h('div', { class: 'review-actions' }, button('Delete profile', async () => {
        const result = await write('/delete');
        if (!result) return;
        if (result.status !== 200) return announce(result.body.error, true);
        announce('Your profile was deleted.'); editor(result.body);
      }, 'btn primary'), button('Keep it', () => removal.replaceChildren())));
    refresh(); limit();
    app.replaceChildren(heading, h('div', { class: 'profile-editor' },
      h('div', { class: 'profile-fields' }, handleForm(mine, draft), form,
        mine.saved ? h('div', { class: 'profile-footer' }, button('Delete profile…', askDelete, 'btn report-link'), removal) : null),
      h('section', { class: 'profile-preview', 'aria-label': 'Preview' }, h('h2', {}, 'Live preview'), preview)));
    preview.firstChild.paint(); repaint();
  }

  /** The owner's page: sign in, then edit. */
  async function ownPage() {
    document.title = 'Your profile · Cinnabar';
    const [session] = await Promise.all([loadAccount(), loadCosmetics()]);
    if (session.status !== 200 && session.status !== 401) return mount(notice('Your account could not load', session.body.error, button('Try again', start, 'btn primary')));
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
    if (path === '/profile/' || path === '/profile') return ownPage();
    const handle = /^\/@(\w{3,16})\/?$/.exec(path)?.[1];
    return handle ? publicPage(handle) : missing();
  }

  window.addEventListener('pagehide', () => {
    cosmetics.viewer?.dispose();
    cosmetics = { items: new Map(), viewer: null };
  });
  window.addEventListener('pageshow', event => { if (event.persisted) start(); });
  document.getElementById('preview-note').hidden = backend.backend !== 'mock';
  if (new URLSearchParams(location.search).get('signin_error')) {
    announce('Sign-in could not finish. Please retry.', true);
    window.history.replaceState(null, '', location.pathname);
  }
  start();
})();
