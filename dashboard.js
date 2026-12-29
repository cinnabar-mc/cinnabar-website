(function () {
  'use strict';
  const { safeStorage, connect, h, button, table, when, canOpenDashboard, showDashboardTab } = window.CinnabarPage;
  const app = document.getElementById('app');
  const feedback = document.getElementById('feedback');
  const navigation = document.getElementById('navigation');
  const storage = safeStorage();
  const backend = connect(storage, announce);
  const DRAFT = 'cinnabar.dashboard.draft';
  let account = null;
  let generation = 0;

  /** Announce action outcomes through one persistent live region. */
  function announce(message, error = false) {
    feedback.textContent = message; feedback.classList.toggle('error', error);
  }

  /** Answer `{status, body}` for every request, including one that never reached the API. */
  async function call(method, path, body) {
    try { return await backend.request(method, path, body); }
    catch (_) { return { status: 0, body: { error: 'Cannot reach Cinnabar. Check your connection and retry.' } }; }
  }

  /** Replace the page's content unless a newer render started, keeping keyboard focus inside it. */
  function mount(token, ...nodes) {
    if (token !== generation) return;
    const hadFocus = app.contains(document.activeElement);
    app.replaceChildren(...nodes);
    if (hadFocus) app.focus();
  }

  /** Show a request that failed with a way to repeat it. */
  function failure(message) {
    return h('section', { class: 'empty', role: 'alert' }, h('h2', {}, 'The dashboard could not load.'),
      h('p', {}, message || 'Please retry.'), button('Try again', render, 'btn primary'));
  }

  /** Read the signed-in account. Returns an error message, or null once `account` is current. */
  async function loadAccount(token) {
    const result = await call('GET', '/me');
    if (token !== generation) return null;
    if (result.status !== 200) return result.body?.error || 'Please retry.';
    account = result.body.account;
    showDashboardTab(storage, account);
    return null;
  }

  /** End the session everywhere on this site and return to the sign-in screen. */
  async function signOut() {
    const result = await call('POST', '/auth/signout');
    if (result.status !== 200 && result.status !== 204) return announce(result.body.error, true);
    await render();
  }

  /** The dashboard's own login. The preview offers its sample accounts in place of Google. */
  async function signInScreen(token) {
    let choices = button('Sign in with Google', () => backend.signIn(), 'btn primary', 'signin');
    if (backend.backend === 'mock') {
      const personas = await call('GET', '/auth/personas');
      choices = h('div', { class: 'personas' }, personas.body.map(persona => button(h('span', {}, persona.username || 'New player',
        h('small', {}, persona.blurb)), async () => { await call('POST', '/auth/preview', { id: persona.id }); await render(); })));
    }
    mount(token, h('section', { class: 'dashboard-entry' },
      h('div', { class: 'sidebox dashboard-login' }, h('h2', {}, 'Staff sign-in'),
        h('p', {}, 'Use the Google account that holds your Cinnabar admin or owner role.'), choices),
      h('div', { class: 'dashboard-guide' }, h('h2', {}, 'What’s inside'), h('dl', {},
        h('div', {}, h('dt', {}, 'Roles'), h('dd', {}, 'Add or remove contributors. Owners also manage admins.')),
        h('div', {}, h('dt', {}, 'History'), h('dd', {}, 'See who changed a role, when and why.')),
        h('div', {}, h('dt', {}, 'Mod reviews'), h('dd', {}, 'Releases, reports and moderators are under ', h('a', { href: '/mods/#/staff/queue' }, 'Review in the marketplace'), '.'))))));
  }

  /** Tell a signed-in player why nothing is here, without naming who does have access. */
  function noAccess(token) {
    mount(token, h('section', { class: 'sidebox dashboard-login' }, h('h2', {}, 'No access'),
      h('p', {}, 'You’re signed in as ', h('strong', {}, account.email), ', which isn’t an admin or owner account.'),
      button('Use another account', signOut, 'btn primary', 'signout')));
  }

  /** The name to show for a person: their gamertag, then their Cinnabar username. */
  const nameOf = person => person.gamertag || person.username || 'Gamertag unavailable';

  /** The one line under a name that says something the name doesn't. */
  function noteOf(person) {
    if (person.username && !person.xuid) return 'Cinnabar account · no Xbox linked';
    if (person.username) return person.username === person.gamertag ? 'Cinnabar account linked' : 'Cinnabar account · ' + person.username;
    return person.gamertag ? null : 'Xbox ID ' + person.xuid;
  }

  /** List everyone with a role beside the form that changes them. */
  async function roles(token) {
    const result = await call('GET', '/staff/roles');
    if (token !== generation) return;
    if (result.status !== 200) return mount(token, failure(result.body.error));
    const rank = person => person.role === 'owner' ? 0 : person.role === 'admin' ? 1 : 2;
    const people = [...result.body].sort((a, b) => rank(a) - rank(b) || nameOf(a).localeCompare(nameOf(b)));
    const panel = h('div');
    const rows = people.map(person => {
      const remove = (role, title) => button('Remove ' + title, () => roleForm(panel, { person, role }),
        'btn quiet', 'remove:' + role + ':' + (person.contributor_id || person.account_id));
      const note = noteOf(person);
      const actions = [person.contributor_id ? remove('contributor', 'Contributor') : null, person.role === 'admin' && account.role === 'owner' ? remove('admin', 'Admin') : null].filter(Boolean);
      return [[h('strong', {}, nameOf(person)), note ? h('div', { class: 'small muted' }, note) : null],
        h('div', { class: 'tags' }, person.role === 'owner' ? h('span', { class: 'tag' }, 'Owner') : person.role === 'admin' ? h('span', { class: 'tag' }, 'Admin') : null,
          person.contributor_id ? h('span', { class: 'tag' }, 'Contributor') : null),
        actions.length ? h('div', { class: 'role-actions' }, actions) : null];
    });
    roleForm(panel);
    mount(token, h('div', { class: 'review-columns' }, table(['Player', 'Roles', 'Actions'], rows, 'role-table'), panel));
  }

  /** What a role change does, in one line. */
  function effect(role, removing) {
    if (role === 'admin') return removing ? 'Takes away their staff powers and the Founder cosmetics.'
      : 'Admins moderate the marketplace and manage contributors here. They get the Founder cosmetics once their Xbox account is linked.';
    return removing ? 'Takes away the Contributor cosmetics. Their other roles and items stay.'
      : 'They get the Contributor cosmetics right away. No website account or linking needed.';
  }

  /** Read back a form that a new sign-in interrupted, once. */
  function takeDraft() {
    try {
      const draft = JSON.parse(window.sessionStorage.getItem(DRAFT));
      window.sessionStorage.removeItem(DRAFT);
      return draft && typeof draft === 'object' ? draft : {};
    } catch (_) { return {}; }
  }

  /** Assign a role, or confirm removing `removal`. Contributors are named by gamertag and admins by Cinnabar username. */
  function roleForm(panel, removal) {
    const draft = removal ? {} : takeDraft();
    const role = h('select', { id: 'role-choice' }, h('option', { value: 'contributor', selected: draft.role !== 'admin' }, 'Contributor'),
      h('option', { value: 'admin', selected: draft.role === 'admin' }, 'Admin'));
    const chosen = () => removal ? removal.role : account.role === 'owner' ? role.value : 'contributor';
    const name = h('input', { id: 'role-name', required: true, maxlength: 20, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', value: draft.name });
    const nameLabel = h('span');
    const reason = h('input', { id: 'role-reason', required: true, maxlength: 500, value: draft.reason });
    const about = h('p', { class: 'small', 'aria-live': 'polite' });
    const error = h('div', { class: 'error', role: 'alert' });
    const save = h('button', { type: 'submit', class: 'btn primary' }, removal ? 'Confirm removal' : 'Add');
    function describe() {
      nameLabel.textContent = chosen() === 'admin' ? 'Cinnabar username' : 'Xbox gamertag';
      about.textContent = effect(chosen(), !!removal);
    }
    /** Role changes need a recent sign-in, so offer one that comes back to this form. */
    function signInAgain() {
      if (!removal) try { window.sessionStorage.setItem(DRAFT, JSON.stringify({ role: chosen(), name: name.value, reason: reason.value })); } catch (_) { /* retype */ }
      backend.signIn();
    }
    async function submit(event) {
      event.preventDefault();
      if (save.disabled) return;
      const admin = chosen() === 'admin';
      const change = admin ? removal ? { role: 'player', account_id: removal.person.account_id } : { role: 'admin', username: name.value.trim() }
        : removal ? { action: 'revoke', id: removal.person.contributor_id } : { action: 'grant', gamertag: name.value.trim() };
      const token = generation;
      save.disabled = true; error.textContent = '';
      const result = await call('POST', admin ? '/staff/people/role' : '/staff/roles', { ...change, reason: reason.value.trim() });
      if (!account) return;
      save.disabled = false;
      // Another tab or removal may have replaced this form while its request ran.
      if (result.status !== 200 && (token !== generation || !form.isConnected)) return announce(result.body.error, true);
      if (result.status !== 200) {
        const again = result.status === 401 && backend.signIn;
        error.replaceChildren(h('p', {}, again ? 'Role changes need a sign-in from the last 10 minutes.' : result.body.error),
          again ? button('Sign in again', signInAgain, 'btn quiet', 'signin') : '');
        return;
      }
      const title = admin ? 'an admin' : 'a contributor';
      const who = removal ? nameOf(removal.person) : result.body.gamertag || result.body.username || name.value.trim();
      await render();
      announce(who + (removal ? ' is no longer ' : ' is now ') + title + '.');
    }
    role.addEventListener('change', describe);
    describe();
    const form = h('form', { class: 'sidebox', onsubmit: submit },
      h('h2', {}, removal ? ['Remove ' + (removal.role === 'admin' ? 'Admin' : 'Contributor') + ' from ', h('span', { class: 'figure' }, nameOf(removal.person)), '?']
        : account.role === 'owner' ? 'Add a role' : 'Add a contributor'),
      removal ? null : [account.role === 'owner' ? h('label', { class: 'field gap', for: 'role-choice' }, 'Role', role) : null,
        h('label', { class: 'field gap', for: 'role-name' }, nameLabel, name)],
      about, h('label', { class: 'field gap', for: 'role-reason' }, 'Reason for the history', reason), error,
      h('div', { class: 'review-actions' }, save, removal ? button('Cancel', () => roleForm(panel), 'btn quiet', 'cancel') : null));
    panel.replaceChildren(form);
    if (removal) reason.focus();
  }

  /** Show who changed which role, when and why. */
  async function history(token) {
    const result = await call('GET', '/staff/roles/audit');
    if (token !== generation) return;
    if (result.status !== 200) return mount(token, failure(result.body.error));
    if (!result.body.length) return mount(token, h('p', { class: 'empty' }, 'No role changes yet.'));
    mount(token, table(['When', 'Who', 'Change', 'Player', 'Reason'], result.body.map(entry => [when(entry.at), entry.actor_name,
      entry.action.charAt(0).toUpperCase() + entry.action.slice(1), entry.target_name || (/^\d+$/.test(entry.target) ? 'Gamertag unavailable' : entry.target), entry.note])));
  }

  /** Draw the account box and tabs for the current account; tabs exist only for someone who can use them. */
  function chrome(tab) {
    document.getElementById('account').replaceChildren(...(account ? [h('div', { class: 'account-details' },
      h('span', { class: 'who small' }, account.username || account.email, h('small', { class: 'role' }, account.role)),
      h('div', { class: 'account-actions' }, button('Sign out', signOut, 'btn quiet', 'account')))] : []));
    navigation.hidden = !canOpenDashboard(account);
    navigation.replaceChildren(...(navigation.hidden ? [] : [['roles', '#/', 'Roles'], ['history', '#/history', 'History']]
      .map(([view, href, label]) => h('a', { href, 'aria-current': tab === view ? 'page' : null }, label))));
  }

  /** Check the account, then draw the one screen it may see. */
  async function render() {
    const token = ++generation;
    const error = await loadAccount(token);
    if (token !== generation) return;
    if (error) { account = null; chrome(); return mount(token, failure(error)); }
    const tab = location.hash === '#/history' ? 'history' : 'roles';
    chrome(tab);
    if (!account) return signInScreen(token);
    if (!canOpenDashboard(account)) return noAccess(token);
    try { await (tab === 'history' ? history(token) : roles(token)); }
    catch (_) { mount(token, failure('The response could not be displayed. Please retry.')); }
  }

  /** On returning to the tab, redraw only if the account changed elsewhere, so a half-filled form survives; the API still checks every write. */
  async function recheck() {
    if (document.hidden) return;
    const identity = () => account && [account.id, account.role, account.suspended].join();
    const before = identity(), token = generation;
    const error = await loadAccount(token);
    if (token === generation && !error && identity() !== before) await render();
  }

  window.addEventListener('hashchange', () => { announce(''); render(); });
  document.addEventListener('visibilitychange', recheck);
  document.getElementById('preview-note').hidden = backend.backend !== 'mock';
  const signInError = new URLSearchParams(location.search).get('signin_error');
  if (signInError) {
    announce(signInError === 'cancelled' ? 'Sign-in was cancelled.' : 'Sign-in could not finish. Please retry.', true);
    window.history.replaceState(null, '', location.pathname + location.hash);
  }
  render();
})();
