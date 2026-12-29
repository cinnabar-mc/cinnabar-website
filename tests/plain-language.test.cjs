/** Checks words and colours in the built site that a browser cannot judge. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const M = require('../marketplace-core.js');
const C = require('../marketplace-content.js');
const root = path.resolve(__dirname, '..');

test('every permission is described in words a player knows', () => {
  const jargon = /\b(bounded|retained|authori[sz]ed|authority|host|instance|component|sandboxed|procedural|resolved|snapshots?|per-frame|current-frame|poses?|rigs|primitives|post pass|passes|key edges|bindings|packets?|WASI|runtime|session's|observations?|opaque|endpoint|elevated)\b/i;
  const wrong = M.CAPABILITIES.filter(cap => jargon.test(cap.description) || !/[.]$/.test(cap.description) || cap.description.length > 220).map(cap => `${cap.name}: ${cap.description}`);
  assert.deepEqual(wrong, []);
});

test('a permission says everything it allows, alone and beside another', () => {
  const says = name => M.capability(name).description, attack = M.capability('interaction').label, terrain = M.capability('terrain').label;
  // gameplay.break-blocks takes both permissions and skips mining time, reach and anything in the way.
  assert.doesNotMatch(says('terrain'), /can’t change/);
  assert.ok(says('terrain').includes(attack) && /break blocks/.test(says('terrain')), says('terrain'));
  assert.ok(says('interaction').includes(terrain) && /break blocks/.test(says('interaction')), says('interaction'));
  // gameplay.pulse-attack repeats only a held attack, and set-block-mining keeps mining without a press.
  assert.match(says('interaction'), /repeat attacks while you hold the attack button and keep mining the block you’re pointing at/);
  assert.doesNotMatch(says('interaction'), /press or hold attack/);
  // item-use.pulse-use works only while the button is held, and item cooldowns still apply.
  assert.match(says('item_use'), /while you hold/);
  assert.match(says('item_use'), /recharge/);
  // gameplay.read-relayed-position comes with this permission.
  assert.match(says('packet_delay'), /where the server last saw you/);
});

test('pages never speak of what the service does behind them', () => {
  const files = ['marketplace.js', 'marketplace-content.js', 'marketplace-core.js', 'dashboard.js', 'mods.html.in', 'dashboard.html.in', 'index.html.in', 'mod.html.in'];
  const jargon = /queued delivery|library selection|\bpayload\b|\bbackend\b(?!\s*[.=!?),;:])|\bendpoint\b/i;
  const spoken = file => fs.readFileSync(path.join(root, file), 'utf8').split('\n').filter(line => !/^\s*(\/\/|\/?\*)/.test(line)).flatMap(line => line.match(/'(?:[^'\\]|\\.)*'|>[^<>{}]+</g) || []);
  assert.deepEqual(files.flatMap(file => spoken(file).filter(text => / /.test(text) && jargon.test(text)).map(text => file + ': ' + text)), []);
});

test('a requested change looks different from a release that is waiting', () => {
  const waiting = C.releaseState({status: 'submitted'}), changes = C.releaseState({status: 'changes'}), failed = C.releaseState({status: 'rejected'});
  assert.equal(new Set([waiting.tone, changes.tone, failed.tone]).size, 3);
});

test('a project without a name asks for one', () => {
  const errors = M.validateListing({name: ' ', summary: 'A valid project summary.', version: '1.0.0'});
  assert.equal(errors.name, 'Enter a project name.');
  assert.doesNotMatch(errors.slug, /this name cannot/);
  assert.match(M.validateListing({name: 'x'.repeat(65), summary: 'A valid project summary.', version: '1.0.0'}).name, /64 characters or fewer/);
});

test('no width depends on which font has loaded', () => {
  // A `ch` is the width of a zero in the font on screen, so a box measured in it changes size when the real font arrives, and its text wraps again.
  const files = ['site-header.css', 'arcade.css', 'marketplace.css', 'benchmarks.css', 'docs-theme/cinnabar.css', 'index.html.in', 'mod.html.in', '404.html.in'];
  assert.deepEqual(files.flatMap(file => (fs.readFileSync(path.join(root, file), 'utf8').match(/[\w-]+:[^;{}]*\d(?:ch|ex)\b[^;{}]*/g) || []).map(rule => file + ': ' + rule)), []);
});

test('every colour comes from a token', () => {
  const files = ['site-header.css', 'arcade.css', 'marketplace.css', 'benchmarks.css', 'docs-theme/cinnabar.css', 'index.html.in', 'mod.html.in', '404.html.in', 'mods.html.in', 'dashboard.html.in'], raw = [];
  for (const file of files) {
    const text = fs.readFileSync(path.join(root, file), 'utf8'), styles = file.endsWith('.css') ? text : (text.match(/<style>[\s\S]*?<\/style>/g) || []).join('\n');
    // A token is declared once as `--name: #hex`, drawings carry their colours inside a URL, and a mask only uses opacity.
    for (const line of styles.split('\n')) for (const {0: hex} of line.replace(/url\("data:[^"]*"\)/g, '').replace(/--[\w-]+:[^;]*;/g, '').replace(/mask:[^;]*;/g, '').matchAll(/#[0-9a-f]{3,8}\b/gi)) raw.push(`${file}: ${hex} in ${line.trim().slice(0, 60)}`);
  }
  assert.deepEqual(raw, []);
});
