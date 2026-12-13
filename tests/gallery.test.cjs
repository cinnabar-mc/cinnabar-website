const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {pathToFileURL} = require('node:url');
const {parseHTML} = require('linkedom');
const sharp = require('sharp');

const output = process.env.CINNABAR_SITE_OUTPUT || path.resolve(__dirname, '../dist');
const html = fs.readFileSync(path.join(output, 'index.html'), 'utf8');

test('the gallery reserves the correct aspect ratios before images load', async () => {
  const {document} = parseHTML(html);
  const captures = document.querySelectorAll('.gallery img');
  assert.ok(captures.length);
  for (const image of captures) {
    const {width, height} = await sharp(path.join(output, image.src)).metadata();
    assert.deepEqual([+image.getAttribute('width'), +image.getAttribute('height')], [width, height], image.src);
  }
});

test('desktop and mobile frames preserve the full capture', t => {
  const chrome = process.env.CHROME_BIN || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));

  const {document} = parseHTML(html);
  const gallery = document.querySelector('.gallery');
  for (const image of gallery.querySelectorAll('img')) {
    image.src = pathToFileURL(path.join(output, image.src)).href;
    image.removeAttribute('loading');
  }
  // Render the real gallery and CSS without starting the site's network requests.
  const fixture = path.join(dir, 'gallery.html');
  fs.writeFileSync(fixture, `<!doctype html>
    ${document.querySelector('style').outerHTML}
    ${gallery.outerHTML}
    <script>
      onload = () => {
        for (const image of document.images) {
          const {width, height} = image.getBoundingClientRect();
          const expected = width * image.naturalHeight / image.naturalWidth;
          if (width > 0 && Math.abs(expected - height) < 0.1) image.dataset.uncropped = '';
        }
      };
    </script>`);
  for (const width of [390, 901, 1500]) {
    const run = spawnSync(chrome, ['--headless', '--no-first-run', '--disable-background-networking',
      '--user-data-dir=' + dir, '--window-size=' + width + ',1000', '--dump-dom', pathToFileURL(fixture).href],
      {encoding: 'utf8', timeout: 15000});
    if (run.error?.code === 'ENOENT') return t.skip('Chrome unavailable for gallery layout');
    assert.equal(run.status, 0, run.error?.message || run.stderr);
    const images = parseHTML(run.stdout).document.querySelectorAll('.gallery img');
    assert.ok(images.length);
    for (const image of images) assert.ok(image.hasAttribute('data-uncropped'), width + 'px ' + image.src);
  }
});
