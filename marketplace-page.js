(function () {
  'use strict';

  /** Degrade to session-only storage when browser storage is disabled. */
  function safeStorage() {
    try { const storage = window.localStorage; storage.getItem('cinnabar'); return storage; }
    catch (_) { return { getItem: () => null, setItem: () => { throw new Error('Storage unavailable.'); }, removeItem: () => {} }; }
  }

  /** Open the API backend this build was configured with. A configuration failure is neither the preview nor the live one. */
  function connect(storage, announce) {
    const config = (window.CINNABAR_DOWNLOADS || {}).marketplace || {};
    if (config.backend === 'mock') return window.CinnabarMarketMock.createMockApi(storage);
    if (config.backend === 'http' && config.api_url) return window.CinnabarMarketHttp.createHttpApi(config.api_url, window.fetch.bind(window), window.location);
    return { backend: 'unavailable', request: async () => ({ status: 503, body: { error: 'Marketplace configuration could not load. Reload this page to retry.' } }),
      signIn: () => announce('Marketplace configuration could not load. Reload this page before signing in.', true) };
  }

  /** Build DOM with text nodes only, so no value is ever read as markup. */
  function h(tag, attrs, ...children) {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value === null || value === undefined || value === false) continue;
      if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
      else if (['value', 'checked', 'disabled', 'hidden'].includes(key)) element[key] = value;
      else element.setAttribute(key, value === true ? '' : String(value));
    }
    children.flat(Infinity).forEach(child => {
      if (child !== null && child !== undefined && child !== false) element.append(child.nodeType ? child : document.createTextNode(String(child)));
    });
    return element;
  }

  /** Create an explicit non-submitting action with a stable focus identity. */
  function button(label, action, className = 'btn quiet', key = '') {
    return h('button', { type: 'button', class: className, 'data-focus-key': key, onclick: action }, label);
  }

  /**
   * Build a table whose rows become labelled blocks on a phone, so no column runs off the screen. Its roles are written out
   * because a browser drops them from a table that is laid out as blocks.
   */
  function table(labels, rows, className = '') {
    const blank = cell => cell === null || cell === undefined || cell === false || cell === '';
    return h('div', { class: 'table-wrap' }, h('table', { role: 'table', class: className || null },
      h('thead', { role: 'rowgroup' }, h('tr', { role: 'row' }, labels.map(label => h('th', { role: 'columnheader', scope: 'col' }, label)))),
      h('tbody', { role: 'rowgroup' }, rows.map(cells => h('tr', { role: 'row' }, cells.map((cell, at) =>
        h('td', { role: 'cell', 'data-label': labels[at], class: blank(cell) ? 'blank' : null }, cell)))))));
  }

  const clock = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  /** Write a time the one way the site writes them: 20 Dec 2026, 14:05 UTC. */
  function when(at) {
    const date = new Date(at);
    return Number.isNaN(date.getTime()) ? null : h('time', { datetime: date.toISOString() }, clock.format(date) + ' UTC');
  }

  /** Whether an account may open the dashboard. The API checks every request again. */
  function canOpenDashboard(account) {
    return window.CinnabarMarket.atLeast(account, 'admin') && !account.suspended;
  }

  /**
   * Show the header's Dashboard tab to admins and owners, and remember it for this browser so pages that never load a
   * session can show it too. It is only a shortcut: it grants nothing.
   */
  function showDashboardTab(storage, account) {
    const shown = canOpenDashboard(account);
    try { if (shown) storage.setItem('cinnabar.dashboard', '1'); else storage.removeItem('cinnabar.dashboard'); } catch (_) { /* this page only */ }
    const link = document.querySelector('.dashboard-link');
    if (link) link.hidden = !shown;
  }

  window.CinnabarPage = { safeStorage, connect, h, button, table, when, canOpenDashboard, showDashboardTab };
})();
