(function () {
  'use strict';
  const { clipPage, validClipId, h, button, showDashboardTab, REPORT_REASONS } = window.CinnabarPage;
  const { storage, backend, app, announce, call, copyLink } = clipPage();
  const id = /^\/clip\/([^/]+)\/?$/.exec(location.pathname)?.[1];

  /** Offer sign-in before collecting a report. */
  async function report(panel, trigger) {
    const me = await call('GET', '/me');
    if (me.status !== 200 || !me.body) return announce(me.body?.error || 'Please retry.', true);
    showDashboardTab(storage, me.body.account);
    if (!me.body.account) {
      panel.replaceChildren(h('section', { class: 'sidebox gap' }, h('h2', {}, 'Report this clip'),
        h('p', { class: 'small' }, 'Sign in so staff can tell reports apart. The uploader never sees who reported a clip.'),
        backend.signIn ? button('Sign in with Google', () => backend.signIn(), 'btn primary', 'signin')
          : h('p', { class: 'small' }, h('a', { href: '/clips/' }, 'Choose a sample account'), ', then come back.')));
      panel.querySelector('button, a').focus();
      return;
    }
    if (me.body.account.suspended) return announce('Your account is suspended. You cannot report clips.', true);
    const reason = h('select', { id: 'report-reason' }, REPORT_REASONS.map(([value, label], i) => h('option', { value, selected: i === 0 }, label)));
    const details = h('input', { id: 'report-details', maxlength: 1000 });
    const error = h('p', { class: 'field-error', role: 'alert' });
    const send = h('button', { type: 'submit', class: 'btn primary' }, 'Send report');
    panel.replaceChildren(h('form', { class: 'sidebox gap', onsubmit: async event => {
      event.preventDefault();
      if (send.disabled) return;
      send.disabled = true; error.textContent = '';
      const result = await call('POST', '/clips/' + id + '/reports', { reason: reason.value, details: details.value.trim() });
      send.disabled = false;
      if (result.status === 404) return missingClip();
      if (result.status !== 200 || !result.body?.received) { error.textContent = result.body?.error || 'Please retry.'; return; }
      panel.replaceChildren(); trigger.focus(); announce('Report sent. Staff will review it.');
    } }, h('h2', {}, 'Report this clip'), h('label', { class: 'field gap', for: 'report-reason' }, 'Reason', reason),
    h('label', { class: 'field', for: 'report-details' }, 'Details (optional)', details), error,
    h('div', { class: 'row clip-actions' }, send, button('Cancel', () => { panel.replaceChildren(); trigger.focus(); }, 'btn quiet', 'cancel'))));
    reason.focus();
  }

  /** Stop offering playback or reports for a withdrawn clip. */
  function missingClip() {
    document.getElementById('title').textContent = document.title = 'Clip unavailable';
    document.getElementById('about').textContent = '';
    app.replaceChildren(h('section', { class: 'empty', role: 'alert' }, h('h2', {}, 'This clip isn’t here.'),
      h('p', {}, 'Check the link. The clip may have been deleted or removed.')));
  }

  /** Derive playback only from the pinned HTTPS API and the requested public ID. */
  async function render() {
    if (!validClipId(id)) return missingClip();
    const result = await call('GET', '/clips/' + id);
    if (result.status === 404) return missingClip();
    const clip = result.body;
    const preview = backend.backend === 'mock';
    const base = window.CINNABAR_DOWNLOADS?.marketplace?.api_url;
    if (result.status !== 200 || clip?.id !== id || (!preview && !/^https:\/\/[a-z0-9.-]+(:\d+)?\/v1\/?$/i.test(base))) {
      app.replaceChildren(h('section', { class: 'empty', role: 'alert' }, h('h2', {}, 'The clip could not load.'),
        h('p', {}, clip?.error || 'Please retry.'), button('Try again', render, 'btn primary')));
      return;
    }
    const title = clip.title || 'Untitled clip';
    document.getElementById('title').textContent = title;
    document.getElementById('about').textContent = (clip.owner ? 'By ' + clip.owner + ' · ' : '')
      + new Date(clip.created_at).toLocaleDateString([], { dateStyle: 'medium' });
    document.title = title + ' · Cinnabar';
    const panel = h('div');
    const playbackError = h('p', { class: 'field-error', role: 'alert' });
    const video = preview ? h('p', { class: 'empty' }, 'Video playback is unavailable in this preview.')
      : h('video', { class: 'clip-video', src: base.replace(/\/$/, '') + '/clips/' + id + '/video',
        controls: true, playsinline: true, preload: 'metadata', width: clip.width, height: clip.height, 'aria-label': title,
        onerror: () => { playbackError.textContent = 'Playback failed. The clip may have been removed or your browser may not support it.'; } });
    const trigger = button('Report', async () => {
      announce('');
      trigger.disabled = true;
      await report(panel, trigger);
      trigger.disabled = false;
    }, 'btn quiet', 'report');
    app.replaceChildren(video, playbackError, h('div', { class: 'row gap clip-actions' },
      button('Copy link', () => copyLink(id), 'btn primary', 'copy'), trigger), panel);
  }

  render();
})();
