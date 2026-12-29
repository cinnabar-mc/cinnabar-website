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
    if (config.backend === 'mock') {
      const api = window.CinnabarMarketMock.createMockApi(storage);
      return window.CinnabarProfileMock ? window.CinnabarProfileMock.withProfiles(api, storage) : api;
    }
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

  window.CinnabarPage = { safeStorage, connect, h, button, canOpenDashboard, showDashboardTab };
})();
