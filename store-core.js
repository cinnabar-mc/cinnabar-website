(function () {
  "use strict";

  const SLOT_ORDER = ['head', 'face', 'back', 'body', 'pet', 'aura'];
  const SLOT_NAMES = { head: 'Head', face: 'Face', back: 'Back', body: 'Body', pet: 'Pet', aura: 'Aura' };

  /** Formats an amount in the currency's smallest unit, such as 499 USD cents, for display. */
  function price(amount, currency, locale) {
    const code = String(currency || '').toUpperCase();
    try {
      const format = new Intl.NumberFormat(locale, { style: 'currency', currency: code });
      return format.format(amount / 10 ** format.resolvedOptions().maximumFractionDigits);
    } catch (_) {
      return (amount / 100).toFixed(2) + ' ' + code;
    }
  }

  /** The collection tag every item of a product shares, or an empty string. */
  function collection(product) {
    const tags = product.items.map(item => (item.tags && item.tags[0]) || '');
    return tags.every(tag => tag === tags[0]) ? tags[0] : '';
  }

  /** The display name of a slot, such as "Back" for `back`. */
  function slotName(slot) {
    return SLOT_NAMES[slot] || String(slot || '').replace(/^./, c => c.toUpperCase());
  }

  const rank = product => product.items.length > 1 ? SLOT_ORDER.length : Math.max(0, SLOT_ORDER.indexOf(product.items[0].slot));

  /** Groups products by collection, alphabetically with uncollected ones last; single items by slot, then sets. */
  function shelves(products) {
    const groups = new Map();
    for (const product of products) {
      const key = collection(product);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(product);
    }
    return [...groups].sort(([a], [b]) => (a === '') - (b === '') || a.localeCompare(b))
      .map(([key, list]) => ({ key, title: key ? key.charAt(0).toUpperCase() + key.slice(1) : 'More cosmetics',
        products: list.slice().sort((a, b) => rank(a) - rank(b)) }));
  }

  /** How much a multi-item product saves against buying each of its items alone, or 0 when it can't be compared. */
  function saving(product, products) {
    if (product.items.length < 2) return 0;
    let total = 0;
    for (const item of product.items) {
      const single = products.find(p => p.items.length === 1 && p.items[0].id === item.id && p.currency === product.currency);
      if (!single) return 0;
      total += single.price;
    }
    return Math.max(0, total - product.price);
  }

  /** What the viewer can do with a product: own it, sign in, link Xbox, or buy it. */
  function offerState(product, session) {
    const owned = new Set(session.owned_cosmetics || []);
    const ownedCount = product.items.filter(item => owned.has(item.id)).length;
    if (session.account && ownedCount === product.items.length) return { kind: 'owned', ownedCount };
    if (!session.account) return { kind: 'signin', ownedCount };
    if (!session.account.xbox) return { kind: 'link', ownedCount };
    return { kind: 'buy', ownedCount };
  }

  /** The message for the `checkout` query PayNow returns the browser with, or null. */
  function checkoutMessage(search) {
    const status = new URLSearchParams(search).get('checkout');
    if (status === 'complete') return { tone: 'good', text: 'Thanks for your purchase. Your items are on their way and appear in Cinnabar’s wardrobe within a minute.' };
    if (status === 'cancelled') return { tone: 'muted', text: 'Checkout cancelled. You weren’t charged.' };
    return null;
  }

  const api = { price, collection, slotName, shelves, saving, offerState, checkoutMessage };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.CinnabarStore = api;
})();
