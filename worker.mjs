import { accent, awards, BADGES, profileBio, publicFetch, readLimited, renderCard } from './profile-og.mjs';

const configurations = new WeakMap();

/** Read the rendered deployment settings without evaluating the downloads script. */
async function marketplace(assets, url) {
  if (!configurations.has(assets)) {
    const response = await assets.fetch(new URL('/downloads.js', url));
    if (!response.ok) return;
    const match = /^\s*window\.CINNABAR_DOWNLOADS\s*=\s*(\{.*\});\s*$/s.exec(await response.text());
    if (!match) return;
    const { backend, api_url } = JSON.parse(match[1]).marketplace;
    configurations.set(assets, backend === 'http' && api_url ? api_url.replace(/\/+$/, '') : null);
  }
  return configurations.get(assets);
}

/** Use the same anonymous public lookup for the page and the image, even on HEAD. */
async function lookup(assets, url, handle) {
  try {
    const api = await marketplace(assets, url);
    if (!api) return;
    const response = await publicFetch(api + '/profiles/' + handle, 3000);
    if (response.status !== 200) return;
    const profile = JSON.parse(new TextDecoder().decode(await readLimited(response.body, 64 * 1024)));
    if (typeof profile?.handle === 'string' && /^[A-Za-z0-9_]{3,16}$/.test(profile.handle)) {
      return { profile, apiOrigin: new URL(api).origin };
    }
  } catch {
    // Private, missing and unavailable profiles share the generic response.
  }
}

/** Fingerprint the public fields that can affect the card. */
async function version({ handle, banner, color, member_since, badges, skin, bio }) {
  const input = JSON.stringify([handle, banner, color, member_since, badges, skin?.url, skin?.slim, bio]);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(hash, 0, 6), byte => byte.toString(16).padStart(2, '0')).join('');
}

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => value.replace(/[&<>"']/g, char => entities[char]);

/** Replace only preview fields in the generated head, retaining the site's indexing policy. */
async function personalize(html, origin, profile) {
  const title = '@' + profile.handle + ' · Cinnabar';
  const url = origin + '/@' + profile.handle;
  const image = url + '/og.png?v=' + await version(profile);
  const alt = '@' + profile.handle + '’s Cinnabar profile';
  const bio = profileBio(profile);
  const labels = awards(profile).map(key => BADGES[key]).join(' · ');
  const description = [bio, labels].filter(Boolean).join('\n') || 'A Cinnabar player’s public profile.';
  const fields = {
    description, 'theme-color': accent(profile), 'og:title': title, 'og:description': description,
    'og:url': url, 'og:image': image, 'og:image:type': 'image/png', 'og:image:width': '1200',
    'og:image:height': '630', 'og:image:alt': alt, 'twitter:card': 'summary_large_image',
    'twitter:title': title, 'twitter:description': description, 'twitter:image': image, 'twitter:image:alt': alt,
  };
  const tags = Object.entries(fields).map(([key, value]) =>
    '<meta ' + (key.startsWith('og:') ? 'property' : 'name') + '="' + key + '" content="' + escape(value) + '">');
  return html.replace(/<head>[\s\S]*?<\/head>/i, head => head
    .replace(/\s*<meta (?:name|property)="([^"]+)"[^>]*>/gi, (tag, name) => Object.hasOwn(fields, name) ? '' : tag)
    .replace(/<title>[^<]*<\/title>/i, () => '<title>' + escape(title) + '</title>\n  ' + tags.join('\n  ')));
}

/** Resolve the Assets binding's auto-trailing-slash redirect without redirecting the visitor. */
async function shell(assets, url) {
  const response = await assets.fetch(new URL('/profile/index.html', url));
  if (response.status >= 300 && response.status < 400) return assets.fetch(new URL('/profile/', url));
  return response;
}

/** Match the public page addresses accepted by the browser after decoding. */
function profileHandle(pathname) {
  try {
    return /^\/@([A-Za-z0-9_]{3,16})\/?$/.exec(decodeURIComponent(pathname))?.[1];
  } catch {
    // Malformed addresses fall through to Assets.
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const head = request.method === 'HEAD';
    if (!head && request.method !== 'GET') return env.ASSETS.fetch(request);

    const card = /^\/(?:@|%40)([A-Za-z0-9_]{3,16})\/og\.png$/.exec(url.pathname);
    const handle = card?.[1] ?? profileHandle(url.pathname);
    if (!handle) return env.ASSETS.fetch(request);

    const result = await lookup(env.ASSETS, url, handle);
    if (card) {
      if (!result) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
      return new Response(head ? null : await renderCard(result.profile, result.apiOrigin), { headers: {
        'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      } });
    }

    const page = await shell(env.ASSETS, url);
    if (!result || !page.ok) return head ? new Response(null, page) : page;
    const headers = new Headers(page.headers);
    for (const key of ['etag', 'last-modified', 'content-length', 'content-encoding']) headers.delete(key);
    headers.set('Cache-Control', 'no-store');
    return new Response(head ? null : await personalize(await page.text(), url.origin, result.profile), { headers });
  },
};
