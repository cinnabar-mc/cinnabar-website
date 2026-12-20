const assert = require('node:assert/strict');
const test = require('node:test');
const store = require('../store-core.js');

const item = (id, slot, tag) => ({ id: 'cinnabar:' + id, display_name: id, slot, tags: [tag] });
const crown = item('shard_crown', 'head', 'redshift');
const cape = item('rift_cape', 'back', 'redshift');
const cube = item('cinder_cube', 'pet', 'redshift');
const halo = item('lunar_halo', 'head', 'moonwake');
const product = (id, items, price) => ({ id, name: id, description: '', image_url: null, price, original_price: price, currency: 'usd', items });
const products = [
  product('set', [crown, cape, cube], 1199), product('cube', [cube], 499), product('halo', [halo], 499),
  product('cape', [cape], 499), product('crown', [crown], 499), product('mixed', [crown, halo], 799),
];

test('formats amounts in the currency’s smallest unit', () => {
  assert.equal(store.price(499, 'usd', 'en-US'), '$4.99');
  assert.equal(store.price(1199, 'EUR', 'en-US'), '€11.99');
  assert.equal(store.price(500, 'jpy', 'en-US'), '¥500');
});

test('shelves group by collection alphabetically, single items by slot before sets', () => {
  const shelves = store.shelves(products);
  assert.deepEqual(shelves.map(s => [s.title, s.products.map(p => p.id)]), [
    ['Moonwake', ['halo']], ['Redshift', ['crown', 'cape', 'cube', 'set']], ['More cosmetics', ['mixed']],
  ]);
});

test('sets show their saving only against singles of every item', () => {
  assert.equal(store.saving(products[0], products), 1497 - 1199);
  assert.equal(store.saving(products.at(-1), products), 998 - 799);
  assert.equal(store.saving(product('lonely', [crown, item('other', 'face', 'redshift')], 100), products), 0);
  assert.equal(store.saving(products[1], products), 0);
});

test('the offer asks for sign-in, then an Xbox link, then sells what isn’t owned', () => {
  const set = products[0];
  assert.equal(store.offerState(set, { account: null, owned_cosmetics: [] }).kind, 'signin');
  assert.equal(store.offerState(set, { account: { xbox: null }, owned_cosmetics: [] }).kind, 'link');
  assert.deepEqual(store.offerState(set, { account: { xbox: { xuid: '1' } }, owned_cosmetics: [crown.id] }), { kind: 'buy', ownedCount: 1 });
  assert.equal(store.offerState(set, { account: { xbox: { xuid: '1' } }, owned_cosmetics: [crown.id, cape.id, cube.id] }).kind, 'owned');
});

test('reads the checkout return status', () => {
  assert.equal(store.checkoutMessage('?checkout=complete').tone, 'good');
  assert.equal(store.checkoutMessage('?checkout=cancelled').tone, 'muted');
  assert.equal(store.checkoutMessage('?checkout=other'), null);
  assert.equal(store.checkoutMessage(''), null);
});
