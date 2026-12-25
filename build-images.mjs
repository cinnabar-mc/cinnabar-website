/** Write smaller WebP copies of the logotype, so pages need not download the full PNG to show it, and the
    home screen icon: the client's icon on its own red, because phones round the corners themselves. */
import sharp from 'sharp';
import { join } from 'node:path';

const [logotype, icon, red, output, ...widths] = process.argv.slice(2);
if (!output || !widths.length) throw new Error('Pass the logotype, the icon, its red, an output directory and at least one width.');
for (const width of widths.map(Number)) {
  if (!Number.isInteger(width) || width < 1) throw new Error('Widths must be whole pixels.');
  await sharp(logotype).resize({ width }).webp({ quality: 86, alphaQuality: 100, effort: 6 })
    .toFile(join(output, `title-${width}.webp`));
}
await sharp(icon).resize(180, 180).flatten({ background: red }).png().toFile(join(output, 'apple-touch-icon.png'));
