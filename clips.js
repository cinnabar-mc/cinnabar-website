(function () {
  'use strict';
  const { clipPage, validClipId, h, button, showDashboardTab, REPORT_REASONS } = window.CinnabarPage;
  const { storage, backend, app, announce, call, copyLink } = clipPage();
  let generation = 0;

  /** Replace the page's content unless a newer render started, keeping keyboard focus inside it. */
  function mount(token, ...nodes) {
    if (token !== generation) return;
    const hadFocus = app.contains(document.activeElement);
    app.replaceChildren(...nodes);
    if (hadFocus) app.focus();
  }

  /** Show the API's binary upload limit in the same units as its error messages. */
  const megabytes = bytes => bytes / 1048576 + ' MiB';

  /** Offer sign-in. The preview offers its sample accounts in place of Google. */
  async function signInScreen(token) {
    showDashboardTab(storage, null);
    document.getElementById('account').replaceChildren();
    let choices = button('Sign in with Google', () => backend.signIn(), 'btn primary', 'signin');
    if (backend.backend === 'mock') {
      const personas = await call('GET', '/auth/personas');
      choices = h('div', { class: 'personas' }, personas.body.map(persona => button(h('span', {}, persona.username || 'New player',
        h('small', {}, persona.blurb)), async () => { await call('POST', '/auth/preview', { id: persona.id }); await render(); })));
    }
    mount(token, h('section', { class: 'sidebox' }, h('h2', {}, 'Sign in to publish'),
      h('p', { class: 'small' }, 'Your clips stay on your computer until you publish one here. You can delete it at any time.'), choices));
  }

  /** The form that publishes one file. Nothing is sent before the player confirms that the clip becomes public. */
  function publishForm(limits, account) {
    if (account.suspended) return h('p', { class: 'notice' }, 'Your account is suspended. You can still delete your clips.');
    if (limits.clips.length >= limits.limit) return h('p', { class: 'notice' }, 'Delete a clip before publishing another.');
    const title = h('input', { id: 'clip-title', maxlength: 80, autocomplete: 'off' });
    const named = h('input', { id: 'clip-named', type: 'checkbox', disabled: !account.username });
    const confirmed = h('input', { id: 'clip-confirmed', type: 'checkbox', required: true });
    const error = h('p', { class: 'field-error', role: 'alert' });
    const publish = h('button', { type: 'submit', class: 'btn primary' }, 'Publish clip');
    const file = h('input', { id: 'clip-file', type: 'file', accept: 'video/mp4', required: true,
      onchange: () => {
        named.checked = confirmed.checked = false;
        if (!publish.disabled) error.textContent = '';
      } });
    /** Send the selected file once and leave refused uploads available for correction. */
    async function submit(event) {
      event.preventDefault();
      if (publish.disabled) return;
      const video = file.files && file.files[0];
      const problem = !video?.size ? 'Choose a non-empty video first.'
        : video.type && video.type !== 'video/mp4' ? 'Choose an MP4 video.'
        : video.size > limits.max_bytes ? 'Choose a video of at most ' + megabytes(limits.max_bytes) + '.'
        : !confirmed.checked ? 'Confirm that the clip will be public.' : '';
      error.textContent = problem;
      if (problem) return;
      const token = generation;
      publish.disabled = true; publish.textContent = 'Publishing…'; announce('Publishing. Keep this page open.');
      let result;
      try { result = await backend.publishClip(video, { title: title.value.trim(), named: !named.disabled && !!named.checked }); }
      catch (_) { result = { status: 0 }; }
      if (token !== generation) return;
      if (result.status !== 200 || !validClipId(result.body?.id)) {
        announce('');
        error.textContent = result.body?.error || 'Upload not confirmed. Check your clips before retrying.';
        publish.disabled = result.status === 503 && result.body?.error === "Clip uploads aren't open yet.";
        publish.textContent = publish.disabled ? 'Uploads closed' : 'Publish clip';
        if (result.status === 401) return signInScreen(++generation);
        return;
      }
      await copyLink(result.body.id);
      await render();
    }
    return h('form', { class: 'sidebox', onsubmit: submit }, h('h2', {}, 'Publish a clip'),
      h('label', { class: 'field gap', for: 'clip-file' }, 'Video', file, h('span', { class: 'hint' },
        'An MP4 from “Vertical” or “Landscape” in Cinnabar’s replays, up to ' + limits.max_seconds + ' seconds and ' + megabytes(limits.max_bytes) + '.')),
      h('label', { class: 'field', for: 'clip-title' }, 'Title (optional)', title),
      h('label', { class: 'row', for: 'clip-named' }, named, account.username ? 'Show my username, ' + account.username : 'Show my username (choose one in the marketplace first)'),
      h('label', { class: 'row', for: 'clip-confirmed' }, confirmed, 'Make this clip public. Anyone with the link can watch and save it, and I checked that it shows nothing private.'),
      error, publish);
  }

  /** Update the library in place so deleting a clip leaves a pending upload and its result intact. */
  function library(clips, limit, token) {
    const heading = h('h2', { tabindex: -1 });
    const list = h('ul', { class: 'clip-list' }, clips.map(clip => clipRow(clip, deleted)));
    const empty = h('p', { class: 'empty' }, 'Nothing published yet.');
    /** Refresh after freeing a full slot or superseding a read that may still include the deleted clip. */
    function deleted(row) {
      if (clips.length >= limit || token !== generation) return render();
      row.remove();
      update();
      heading.focus();
    }
    /** Count the remaining links after concurrent deletions. */
    function update() {
      const count = list.children.length;
      heading.textContent = 'Your clips (' + count + ' of ' + limit + ')';
      list.hidden = !count;
      empty.hidden = !!count;
    }
    update();
    return h('section', { class: 'gap' }, heading, list, empty);
  }

  /** One of the player's clips with its link and a delete that asks once more. */
  function clipRow(clip, deleted) {
    const actions = h('div', { class: 'row clip-actions' });
    const copy = button('Copy link', () => copyLink(clip.id), 'btn quiet', 'copy:' + clip.id);
    const remove = button('Delete', asked, 'btn quiet', 'delete:' + clip.id);
    /** Make withdrawal explicit and keep focus on the active choice. */
    function asked() {
      const keep = button('Keep', () => { actions.replaceChildren(copy, remove); remove.focus(); }, 'btn quiet', 'keep:' + clip.id);
      const confirm = button('Delete for good', async () => {
        if (confirm.disabled) return;
        confirm.disabled = keep.disabled = true;
        const result = await call('POST', '/clips/' + clip.id + '/delete');
        if (result.status === 401) return signInScreen(++generation);
        if (result.status !== 404 && (result.status !== 200 || !result.body?.deleted)) {
          confirm.disabled = keep.disabled = false;
          return announce(result.body?.error || 'Please retry.', true);
        }
        await deleted(actions.closest('li'));
        announce(result.status === 404 ? 'This clip is no longer available.' : 'Clip deleted. Its link no longer works.');
      }, 'btn primary', 'confirm:' + clip.id);
      actions.replaceChildren(confirm, keep);
      confirm.focus();
    }
    actions.replaceChildren(copy, remove);
    return h('li', { class: 'clip-row' }, h('div', {}, h('a', { href: '/clip/' + clip.id }, clip.title || 'Untitled clip'),
      h('div', { class: 'small muted' }, new Date(clip.created_at).toLocaleDateString([], { dateStyle: 'medium' }) + ' · '
        + Math.round(clip.seconds) + ' seconds · ' + (clip.owner ? 'shows ' + clip.owner : 'no name shown'))), actions);
  }

  /** Keep the private staff note distinct from the optional message for the uploader. */
  function reportRow(report) {
    const note = h('input', { minlength: 5, maxlength: 500, required: true });
    const message = h('input', { maxlength: 500 });
    const remove = h('button', { type: 'submit', class: 'btn quiet' }, 'Remove clip');
    const reason = REPORT_REASONS.find(([key]) => key === report.reason)?.[1] || report.reason;
    return h('li', { class: 'clip-row' }, h('div', {}, h('a', { href: '/clip/' + report.clip_id }, report.title || 'Untitled clip'),
      h('div', { class: 'small muted' }, 'By ' + report.uploader + ' · ' + reason),
      report.details ? h('p', { class: 'small' }, report.details) : null),
    h('form', { class: 'clip-removal', onsubmit: async event => {
      event.preventDefault();
      if (remove.disabled) return;
      const body = { reason: note.value.trim() };
      if (message.value.trim()) body.player_reason = message.value.trim();
      remove.disabled = true;
      const result = await call('POST', '/clips/' + report.clip_id + '/remove', body);
      remove.disabled = false;
      if (result.status !== 404 && (result.status !== 200 || !result.body?.removed)) return announce(result.body?.error || 'Please retry.', true);
      await render();
      announce(result.status === 404 ? 'This clip is no longer available.' : 'Clip removed.');
    } }, h('label', { class: 'field' }, 'Private staff note', note),
    h('label', { class: 'field' }, 'Message to player (optional)', message), remove));
  }

  /** Append older reports without disturbing notes on the current page. */
  function reports() {
    const list = h('ul', { class: 'clip-list' });
    const status = h('p', { role: 'status' });
    const more = button('Load more reports', load);
    let after;
    /** Retry the same page on failure, advancing only on a successful response. */
    async function load() {
      if (more.disabled) return;
      more.disabled = true;
      status.textContent = 'Loading reports…';
      const result = await call('GET', '/clips/reports' + (after ? '?after=' + after : ''));
      more.disabled = false;
      if (result.status !== 200 || !Array.isArray(result.body?.reports)) {
        status.textContent = result.body?.error || 'Reports could not load.';
        more.textContent = 'Retry reports';
        return;
      }
      const rows = result.body.reports.filter(row => validClipId(row?.clip_id)).map(reportRow);
      list.append(...rows);
      if (after) rows[0]?.querySelector('a').focus();
      after = result.next;
      more.hidden = !after;
      more.textContent = 'Load more reports';
      status.textContent = list.children.length ? '' : 'No reports.';
    }
    load();
    return h('section', { class: 'gap' }, h('h2', {}, 'Reported clips'), list, status, more);
  }

  /** Clear the current browser session. */
  async function signOut() {
    const result = await call('POST', '/auth/signout');
    if (![200, 204, 401].includes(result.status)) return announce(result.body?.error || 'Please retry.', true);
    announce('');
    await render();
  }

  /** Draw the page for whoever is signed in. */
  async function render() {
    const token = ++generation;
    const me = await call('GET', '/me');
    if (token !== generation) return;
    const account = me.status === 200 ? me.body?.account : null;
    if (me.status === 200 && account === null) return signInScreen(token);
    showDashboardTab(storage, account);
    document.getElementById('account').replaceChildren(...(account ? [h('div', { class: 'account-details' },
      h('span', { class: 'who small' }, account.username || account.email), h('div', { class: 'account-actions' }, button('Sign out', signOut, 'btn quiet', 'account')))] : []));
    const failed = message => mount(token, h('section', { class: 'empty', role: 'alert' }, h('h2', {}, 'Your clips could not load.'),
      h('p', {}, message || 'Please retry.'), button('Try again', render, 'btn primary')));
    if (!account) return failed(me.body?.error);
    const mine = await call('GET', '/clips/mine');
    if (token !== generation) return;
    if (mine.status === 401) return signInScreen(token);
    const limits = mine.body;
    if (mine.status !== 200 || !Array.isArray(limits?.clips) ||
        ![limits.limit, limits.max_bytes, limits.max_seconds].every(n => Number.isSafeInteger(n) && n > 0)) return failed(limits?.error);
    const staff = window.CinnabarMarket.atLeast(account, 'moderator') && !account.suspended ? reports() : null;
    const clips = limits.clips.filter(clip => validClipId(clip?.id));
    const notices = Array.isArray(limits.removals) ? limits.removals.filter(row => validClipId(row?.clip_id)) : [];
    const section = library(clips, limits.limit, token);
    section.append(...notices.map(row => h('p', { class: 'notice' },
      'Clip ' + row.clip_id + ' removed on ' + new Date(row.at).toLocaleDateString() + '. ' + row.reason)));
    mount(token, publishForm(limits, account), section, staff || '');
  }

  render();
})();
