/* Cinnabar book: the phone drawer behaves like a drawer and makes way for search, and a table or code block that scrolls sideways can be reached and scrolled from the keyboard. Chapter text is never changed. */
(() => {
  'use strict';
  const anchor = document.getElementById('mdbook-sidebar-toggle-anchor');
  const wrapper = document.getElementById('mdbook-page-wrapper');
  const drawer = matchMedia('(max-width: 1079px)');

  /** Closes the sidebar through mdBook's own checkbox, so its saved state and ARIA stay in step. */
  function closeDrawer() {
    anchor.checked = false;
    anchor.dispatchEvent(new Event('change'));
  }
  const sidebar = document.getElementById('mdbook-sidebar');
  const searchKey = document.getElementById('mdbook-search-toggle');
  if (anchor && wrapper && sidebar) {
    // Everything the open drawer covers or dims. The search key stays live, because it closes the drawer itself.
    const under = document.querySelectorAll('.skip-to-content, .site-header, #mdbook-search-wrapper, #mdbook-content');
    const open = () => drawer.matches && anchor.checked;
    /** Links to the site's other pages, for screens whose header has no room for them. */
    const site = document.createElement('div');
    site.className = 'site-links';
    for (const name of ['marketplace', 'benchmarks']) {
      const link = document.querySelector(`.site-header .${name}-link`);
      if (!link) continue;
      const copy = document.createElement('a');
      copy.href = link.getAttribute('href');
      copy.textContent = link.querySelector('.nav-long').textContent;
      site.append(copy);
    }
    (sidebar.querySelector('mdbook-sidebar-scrollbox') || sidebar).prepend(site);

    /** Keeps the page under an open drawer out of reach, and the links in a closed one. */
    function sync() {
      under.forEach(part => { part.inert = open(); });
      site.querySelectorAll('a').forEach(link => { link.tabIndex = anchor.checked ? 0 : -1; });
      // mdBook only brings its drawer back for a tap on the label, not for the Space key on the checkbox.
      if (anchor.checked) sidebar.style.display = '';
    }
    /** Closes the drawer and hands focus back to the control that opened it. */
    function dismiss() {
      closeDrawer();
      anchor.focus();
    }
    const searching = () => searchKey?.getAttribute('aria-expanded') === 'true';
    /** Leaves the drawer for the search field that is open under it. */
    function resume() {
      closeDrawer();
      document.getElementById('mdbook-searchbar').focus();
    }
    anchor.addEventListener('change', sync);
    drawer.addEventListener('change', sync);
    sync();
    // What is under the drawer is inert, so a tap beside the drawer lands on the wrapper or on nothing in particular.
    document.addEventListener('click', event => {
      if (!open() || !event.isTrusted) return;
      if (sidebar.contains(event.target)) { if (event.target.closest('a')) closeDrawer(); return; }
      if (!event.target.closest('#mdbook-menu-bar') && event.target !== anchor) dismiss();
    });
    document.addEventListener('keydown', event => {
      if (!open()) return;
      if (event.key === 'Escape') { event.stopImmediatePropagation(); dismiss(); return; }
      // These keys open mdBook's search, except while its own checkbox has focus, as it does here. So the search key is pressed for them.
      if (searchKey && (event.key === '/' || event.key === 's') && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault(); event.stopImmediatePropagation(); if (searching()) resume(); else searchKey.click(); return;
      }
      if (event.key !== 'Tab') return;
      const links = [...sidebar.querySelectorAll('a')].filter(link => link.getClientRects().length), last = links[links.length - 1];
      if (!links.length) return;
      const leaving = event.shiftKey ? document.activeElement === anchor : document.activeElement === last;
      const lost = document.activeElement !== anchor && !sidebar.contains(document.activeElement);
      if (!leaving && !lost) return;
      event.preventDefault();
      (event.shiftKey ? last : leaving ? anchor : links[0]).focus();
    }, true);
    // The drawer has to be gone before mdBook opens its search, or the field it reaches for is still inert.
    // A search that is already open under the drawer comes back as it was, instead of closing with it.
    searchKey?.addEventListener('click', event => {
      if (!open()) return;
      if (searching()) { event.preventDefault(); event.stopImmediatePropagation(); resume(); } else closeDrawer();
    }, true);
    // mdBook only selects the field's text, which not every browser treats as focusing it.
    if (searchKey) new MutationObserver(() => {
      if (searchKey.getAttribute('aria-expanded') === 'true') document.getElementById('mdbook-searchbar').focus();
    }).observe(searchKey, { attributes: true, attributeFilter: ['aria-expanded'] });
  }

  // mdBook writes the drawer's state on the label, where ARIA does not allow it. The checkbox the label controls takes it.
  const toggle = document.getElementById('mdbook-sidebar-toggle');
  if (anchor && toggle) {
    const move = () => {
      if (!toggle.hasAttribute('aria-expanded')) return;
      anchor.setAttribute('aria-expanded', toggle.getAttribute('aria-expanded'));
      toggle.removeAttribute('aria-expanded');
    };
    new MutationObserver(move).observe(toggle, { attributes: true, attributeFilter: ['aria-expanded'] });
    move();
  }

  /** Names a table or code block after the heading above it. */
  function nameOf(box) {
    const code = box.matches('code'), kind = code ? 'Code' : 'Table';
    for (let node = (code ? box.parentElement : box).previousElementSibling; node; node = node.previousElementSibling) {
      if (/^H[1-6]$/.test(node.tagName)) return `${kind}: ${node.textContent.trim()}`;
    }
    return kind;
  }
  /** Makes a box focusable only while it scrolls sideways, so it never adds an empty Tab stop. */
  function reach(box) {
    if (box.scrollWidth > box.clientWidth + 1) {
      box.tabIndex = 0;
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', nameOf(box));
    } else {
      box.removeAttribute('tabindex');
      box.removeAttribute('role');
      box.removeAttribute('aria-label');
    }
  }
  const boxes = Array.from(document.querySelectorAll('.table-wrapper, .content pre > code'));
  boxes.forEach(reach);
  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(entries => entries.forEach(entry => reach(entry.target)));
    boxes.forEach(box => observer.observe(box));
  }
})();
