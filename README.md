# Cinnabar website

The official Cinnabar landing page, deployed as a Cloudflare static-assets Worker.
Client releases and downloads remain in [cinnabar-mc/cinnabar](https://github.com/cinnabar-mc/cinnabar).
The site was extracted from that repository at
[`e33610ed`](https://github.com/cinnabar-mc/cinnabar/tree/e33610ed1b24d9a219d7e4a93936bd9c72a3b1fd/website)
and retains its [PolyForm Noncommercial license](LICENSE).

## Build and test

Requires Python 3.11+, Node.js 22+, npm, Git, and the pinned mdBook binary. No Rust or
 game assets are needed.

```sh
npm ci
python3 mdbook.py
python3 source.py fetch
python3 render.py
node --test tests/*.test.cjs
python3 -m unittest discover -s tests -p 'test_*.py' -v
```

Two JavaScript test files check layout in Chrome: the gallery, and `tests/benchmarks-browser.test.cjs`, which runs
axe and measures targets, overflow, layout shift, focus and the first phone screen in every state of `/benchmarks/`.
They use `google-chrome` or the browser named by `CHROME_BIN`, and are skipped without one.

`dist/` contains generated files. `source.json` pins a full client commit and
names the release manifest, API contract, branding and modding book used by the renderer.
`source.py fetch` materializes only those files and directories in the ignored `.source/` checkout.
To render against another local client checkout, use `python3 render.py --source PATH`.

`mdbook.py` downloads mdBook 0.5.4 from its release archives, verifies the pinned
SHA-256 for the current platform, and installs it in the ignored `.tools/` directory.
Both build workflows use the same installer. It supports Linux and macOS on
x86-64 and ARM64. The renderer builds the book at `dist/docs/modding/`, applying
the website's `docs-theme/` overrides to a temporary copy of the book.

The renderer also writes 720 and 1440 px WebP copies of the client's logotype and the
180 px home screen icon (`build-images.mjs`, using the pinned `sharp` package). Pages pick
a logotype through `srcset`, and `title.png` stays published as the fallback. Every direct download link gets its Beta
address at build time, and the home page's download key is a link to those platform links,
so downloads work before `app.js` runs; the script then adds platform detection and the
Nightly addresses.

The landing page and book share `site-header.html.in` and `site-header.css`.
The home and mod pages also share `arcade.css` (the scene, the effects switch, the
warning panel and the Nightly line), and the warning's text lives once, as `WARNING`
in `render.py`.
The book places its sidebar and search controls in that header row, marks Docs
as the current page, and uses a dark theme without theme or print controls.
Sidebar chapter numbers are disabled; upstream chapter titles are preserved.
`docs-theme/head.hbs` declares `exports`, `module` and `define` before the book's
bundled scripts, because a chapter heading with one of those ids would otherwise
break search and code copying on that chapter. `docs-theme/cinnabar.js` closes the
phone drawer on a tap outside it or Escape, lets long names in tables break, and makes
a sideways-scrolling table focusable. After the build the renderer adds a skip link
and the affiliation line to every chapter.

The hourly Update client inputs workflow checks the client's `dev` branch. It
opens a tested PR changing the pin only when one of the declared inputs changes;
unrelated client commits leave the pin alone. One input-update PR stays open at a
time. After the Website workflow verifies the exact branch head, the Merge client
inputs workflow squash-merges same-repository automation PRs targeting `main` that
modify only `source.json`. It dispatches Website on `main` to deploy the merged
pin, then deletes the automation branch. Human PRs keep their usual review path.
To check manually:

```sh
python3 mdbook.py
python3 source.py update
python3 render.py
```

## Shared setups

The client shares `/setup/<id>` links. The website also accepts `/s/<id>` and copies the full client link.
The renderer writes both routes alongside the player profile rules in `_redirects`.
The page reads the 12-character ID from the path alone and calls `GET /v1/setups/<id>` without
credentials. It shows the publisher’s gamertag and the parts they shared. **More from** requests
`GET /v1/setups?owner=<owner>` using the opaque publisher ID. Deleted and hidden setups return 404.

**Use this setup** opens `cinnabar://setup/<id>` for preview and confirmation. If the browser
cannot open Cinnabar, use **Copy link** and paste it under Settings → Setups. Packs and mods are
references only. Nothing is installed by the page.

For a labelled sample, build with `--marketplace-backend mock` and visit
`/setup/PreviewSetup` on the preview Worker. The sample uses no API calls or client links.
Shared setups stay out of search, the sitemap and `llms.txt` in both builds.

## Search and link previews

`metadata.py` adds each page's canonical address, Open Graph and X card tags and JSON-LD from
that page's own `<title>` and description, then writes `robots.txt`, `sitemap.xml` and `llms.txt`
from the same list of pages. A new entry in `PAGES` needs only a title and a description.
Chapters keep their upstream titles; their descriptions are the first unbroken run of prose in the chapter.

- Canonical addresses are the ones Cloudflare serves without a redirect: no `.html` or `index.html`.
  `/marketplace/` and the book's `introduction` page repeat other pages and name those as canonical.
- Error pages, the dashboard, the clip player and every page of a `--marketplace-backend mock` build, which includes
  `dev.cinnabar.gg`, are `noindex` and carry no canonical address.
- The JSON-LD has no version, date or rating, because the pinned inputs do not supply them.
- `assets/og-image.jpg` is the 1200×630 image shown by link previews: a crop of `gameplay/sunset.webp`
  with drawn lettering. It appears on no page. Keep it under 600 KB, the limit for WhatsApp previews.
- Cloudflare serves its own placeholder `robots.txt` for a domain without one; the published file replaces it.

## Deploy

The Website workflow tests every PR and validates the pinned Wrangler version
with a dry run. Pushes to `main` deploy after verification; manual dispatch deploys
only when run on `main`. The workflow follows redirects and byte-compares every
published file with the build. Both deploy checks skip `_redirects`, which Cloudflare consumes as routing rules.

The `Review record` check stays red until a maintainer reviews your latest commit. That is expected,
and you don't need to do anything about it.

Every commit to a pull request from this repository also deploys a preview to
<https://dev.cinnabar.gg/>, served by the separate `cinnabar-dev` Worker (`wrangler deploy --env dev`).
The newest commit wins, across all open PRs, and fork PRs never deploy. The preview's marketplace
uses the labelled mock backend, because the marketplace API only accepts the production origin.
The Worker claims `dev.cinnabar.gg` as a custom domain on the Cloudflare zone, so it needs no Caddy route.

The `website` GitHub environment supplies the `CLOUDFLARE_API_TOKEN` secret and
`CLOUDFLARE_ACCOUNT_ID` variable. `wrangler.jsonc` identifies the existing Worker
and account, serves `dist/` without a Worker script, and disables request logs.
The input-update workflow needs Actions permission to create pull requests and
dispatch the Website workflow, because token-created PRs do not trigger CI.

The `RestartFU/configurations` repository owns the custom domain's Caddy proxy.
It forwards requests to the Worker over HTTPS while preserving the public domain,
path and query string. Moving this repository does not require a hosting or DNS
change. The workflow's `WEBSITE_URL` selects the post-deploy verification target.

Static assets use `auto-trailing-slash`: `/docs/modding/` serves the book's
`index.html`, and nested chapter paths serve their matching HTML files. Requests
for `.html` pages redirect to the clean URL. With `404-page`, missing book paths
return the book's generated `404.html` with status 404; other missing paths return
the site's own `404.html` (from `404.html.in`: the shared header and links to the home
page, the mod and the book), also with status 404. No route falls back to the landing page.

## Official Mod

`/mod/` introduces the official HUD and module pack: its module list, settings,
HUD Layout, profiles and import steps. The download button uses the shared API origin
and the anonymous `/v1/mod/download` endpoint. The home page, mod page and book
share the same navigation, with the current destination marked on each page. Every
page also links to the marketplace and the benchmarks; the book hides those links below 1080 px and
1200 px, where they would run into the sidebar and search controls. Below 880 px the header uses short labels
("Market", "Bench", "Mod"), below 660 px it drops the wordmark, below 560 px the GitHub icon and below 390 px the Discord icon.

`assets/mod/` holds three in-game screenshots of the released mod in a
local world, taken at 1920×1080 and saved as WebP: the Mods menu (`mods.webp`), Keystrokes settings
(`settings.webp`), both cropped to 16:9 around the menu, and HUD Layout
(`layout.webp`). Retake them, and update the module
list in `mod.html.in`, when the mod's catalog or menu changes.

## Clips

`/clips/` lets signed-in players publish an MP4 exported from Cinnabar's replays, copy its link and delete it.
Staff also see reports there. Nothing is sent until the player confirms that the clip becomes public, and their username is
shown only if they tick it. The form reads limits from the API, which checks the exported MP4 and its duration.
Until the API enables uploads with `CLIP_UPLOADS=on`, an upload attempt shows that publishing is closed.
Suspended players can still delete clips. Deletion immediately stops new playback requests.

Staff can load older reports and remove clips after a recent sign-in. The removal request sends the private note as
`reason` and the optional message as `player_reason`. The uploader sees only the API’s removal notice.

`/clip/<id>` plays one public clip. The generated `_redirects` rule serves `clip.html` at each clip address.
Link previews describe the page and the player stays out of search. In a mock build, choose BlockSmith42
to see sample clips or PixelWarden to review reports. The preview stores metadata locally without video playback.

## Gameplay captures

`assets/gameplay/` holds in-game screenshots from the
[client README](https://github.com/cinnabar-mc/cinnabar#readme), published at
`/assets/gameplay/`. They are cropped to remove window title bars, `pvp.webp` also to
remove player chat and a debug overlay. The server scoreboard in
`forest.webp` was removed with AI inpainting to preserve the full frame. Other players'
names are retouched out of `pvp.webp`, and the crosshair out of
`sunset.webp` because it opens the home page. Self-hosted fonts (Archivo, Silkscreen and
JetBrains Mono, all OFL) live in `assets/fonts/` beside their licenses and publish at `/assets/fonts/`.
The pixel scenes on the home and mod pages are drawn at runtime by `arcade-scene.js`; no
raster ships for them. `arcade-ui.js` runs the score line and effects switch, and
`arcade-chart.js` redraws the player chart on a pixel grid from `history.js`'s output.

## Benchmarks

`/benchmarks/` compares Cinnabar, Retail Bedrock and Perlin on one PC, using runs from
[client-benchmarks](https://github.com/cinnabar-mc/client-benchmarks). `benchmarks.js` renders the results both at build
time (`build-benchmarks.mjs`) and in the browser, so the page is complete before any script or request runs.

Until a live run exists the page shows `assets/benchmarks/windows-rx570.synthetic.json`, labelled as sample data. Its
numbers are fictional and must never be presented as measured. It is the unmodified output of these commands at the
commit named by `SAMPLE_COMMIT` in `benchmarks.js`:

```sh
client-benchmarks demo --out demo.cbench.zip
client-benchmarks reduce demo.cbench.zip
```

`build-benchmarks.mjs` arranges that output like the API's index, so the page reads one format.

The page requests [`GET /v1/benchmarks`](https://github.com/cinnabar-mc/cinnabar-api/blob/main/docs/benchmarks.md) from the
shared API origin once per visit and again on Refresh, with a five-second timeout. The browser revalidates its copy, so an
unchanged index costs a 304.

- `rigs[].series[]` is one scene, profile and set of clients. `latest` fills the headline, scene table, chunk-flight table
  and test setup; `history` fills the charts once it has two runs. Scenes on one PC can come from different runs.
- `runs[]` lists recent publications with their status, commit, driver and SHA-256, and links to
  `GET /v1/benchmarks/runs/:runId`. Withheld and failed runs carry no speeds in the index, so a scene that has only those
  keeps a row with its status and a link to the run's file.
- `updatedAt` is the "Updated" time. An index with no runs or rigs reads "No live runs yet" and keeps the sample. Any failed
  request says so beside the results and offers a retry.
- A new answer is read and rendered in full before it replaces anything, so a bad one leaves the last results and their time
  in place. An entry with a missing, unknown or impossible value is counted as unreadable instead of shown, and an index that
  has results but no `updatedAt` is refused, because the page could not say how fresh they are.
- History is sorted by capture time and then run ID, the reverse of the API's order, so its last point is always `latest`.
- The headline's flight comes from the chosen render distance. It has the scene's exact clients if it can, and says so when it does not.
- `best` in `benchmarks.js` picks the highlighted value of every column, for any client. Values that read the same tie. Average FPS
  follows the published verdicts, so two clients the API calls a tie are both highlighted. Join scenes and simplified terrain have no best.
- Test setup links the chosen result's own file and SHA-256, which outlast the 100 recent runs.
- The Radeon RX 570 and Mac mini stay listed until somebody measures them, under keys such as `placeholder:macos` that no
  published rig ID can match.
- The index leaves out what the API fixes for every verified run: field of view, MSAA, VSync, frame cap, and the Minecraft
  and server versions. `PROFILES`, `SUITE` and `renderSetup` in `benchmarks.js` hold those. Update them, and `SCENES`, with the suite.
- The chosen PC, resolution, render distance and scene are kept in the address. A link to a PC the sample does not have shows
  nothing but "Checking for live results…" until the API answers.

`tests/fixtures/benchmarks-index.synthetic.json` is the index that the API's own validator and store produced from ten
fictional runs at cinnabar-api `e13f6b2`. Its numbers are only for tests.

## Player presence

The activity section also shows unique Cinnabar users since tracking began, from
`GET /v1/users/count` (`{"unique":0}`). This counts verified accounts once across
reconnects and devices, including accounts with presence visibility off. The API
retains salted account digests and publishes only the total. Tracking starts at
API deployment with no historical backfill; existing sessions count on their next
successful login. Deploy that endpoint before the website to enable this count.
It polls independently every ten minutes with the same timeout, failure and
attention handling as the online count; a missing endpoint leaves just this count empty.

The player activity section shows unique connected, visible Cinnabar accounts
from `GET /v1/presence/count`. The API origin comes from the shared bridge contract.
It refreshes once per minute while the page is attended, bypassing the browser cache,
with a five-second request timeout. Failed or invalid responses clear the count.
Deploy the API endpoint before the website to enable the count.

Every API poll invokes the `cinnabar-api` Worker, even when its edge cache answers,
and counts toward the account's daily Workers request limit. `activity.js` therefore
pauses all polling, clearing the live counts, in hidden tabs and in visible tabs
without pointer, keyboard, scroll or focus input for ten minutes. The next input or
return to the tab refreshes everything at once, cancelling any request still in
flight so its late failure cannot delay the fresh count. An attended page makes about 1.4
requests per minute; an unattended one makes none.

The player chart reads `GET /v1/presence/history?range=24h|7d|30d` from the same
origin. The API collects one anonymous count per minute independently of website
visits. The 7-day and 30-day views show ten-minute and hourly averages, with peaks
and averages calculated from observed minutes only. Missing buckets appear as
gaps; recorded zeroes sit on the baseline. History starts when the API collector
is deployed, without backfilled estimates.

The chart refreshes every five minutes while attended and bypasses the browser cache
on each request. The API's shared cache still limits upstream reads to once per
minute. Range changes cancel older requests; empty history and errors have
explicit messages. Hover or touch the plot to inspect a sample, or focus it and
use the arrow, Home and End keys.

## Player profiles

`/@handle` shows a player's public profile and `/profile/` is the signed-in player's editor. Both are the page built from
`profile.html.in`: `REWRITES` in `render.py` writes the `_redirects` rules that serve it at every handle. That file configures
Cloudflare and is never served, so the deploy checks skip it. The page is `noindex` and link previews are generic, because the
static build knows no handles.

- `profile.js` runs the page, `profile-view.js` draws a profile and its original pixel banners, and `cosmetic-viewer.js`
  draws catalog cosmetics on a plain figure. Cinnabar stores no skins, so none is shown.
- The API's `GET /v1/me/profile` supplies the editor's choices and limits. A new banner, colour or badge also needs artwork or a
  label in `profile-view.js`; until then a banner or colour falls back to the first one and a badge is left out.
- Bios and names are only ever added as text nodes.
- Moderators handle profile reports in the marketplace's staff workspace, under Profile reports.

The editor uses the API’s public view to show who can see the page. Unpublish hides the saved page and keeps pending edits
in the form. A staff note stays private. Only the optional player message appears on a hidden profile’s editor.

For a local preview, build with `--marketplace-backend mock` and visit `/@BlockSmith42` or choose a sample account at
`/profile/`. The preview uses the public cosmetics catalog. Without WebGL, item names replace the 3D view.

## Mod marketplace

Open `/mods/` for category/search discovery, descriptions and galleries, an
account-specific library and creator draft, component checks, and staff review,
reports, role and audit screens. `/marketplace/` serves the same hash application
for existing preview links. Both pages share the download site's header.

The normal build selects `marketplace.backend = "http"` and uses the API origin
from the pinned bridge contract. Deploy/configure the marketplace API before
merging this website rollout. Failed requests show recovery controls and never
fall back to fictional data. For a labelled local preview, run
`python3 render.py --marketplace-backend mock`; sample accounts appear only there.

The HTTP adapter uses Cinnabar accounts with Google sign-in, credentials, CSRF and
multipart component uploads. Descriptions, category, license and release notes
are versioned by the API. The component can embed its listing icon as a bounded
PNG; existing listing galleries still display. Drafts stay local,
keyed by Cinnabar account ID, and do not retain component bytes:
reselect the file after reloading. Link Xbox from the account controls to send mods
to your game; enter the website link code in Cinnabar under Settings → Account →
Link website account.

Your projects and the review workspace refresh server review/publication states every
ten seconds while visible. Staff notes survive refreshes and failed requests.
No automated scan runs: staff download each release and review it by hand on their own
devices. The server authorizes every action and publishes a release once its approvals are complete.
Moderators, admins and owners can remove another creator's mod from its page or from a report,
with a reason for the audit log; admins restore removed mods from Audit history.
Library removal works for public and unavailable selections, matching the exact
saved hash and send timestamp. Installed mods are managed in Cinnabar.
See [docs/marketplace.md](docs/marketplace.md)
for integration, local verification and rollout requirements.

Permission labels/types come from the pinned client's `grants.rs` through
`source.json`. Command diffs include exact added/removed values; unsupported
new field types fail the build. A disposable worker uses pinned Jco/Wasmtime
component parsing to validate structure/types and nested guest bytecode without
instantiating uploaded code. A timeout or parser failure blocks submission.
These are browser preflight checks, not a server authorization or malware verdict.
The API must independently validate uploaded bytes. The validator is bundled by
`render.py` into ignored `dist/validator/` and lazily fetched during file checks.
Its license is retained; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

### Staff dashboard

Admins and owners sign in at `/dashboard/` with the same Google account and session as the marketplace. Anyone else
sees only the sign-in or a no-access message. The header's Dashboard tab ships hidden on every page; signing in as an
admin or owner remembers it in that browser and losing the role clears it. It is a shortcut and grants nothing: the API
checks every request. The page is kept out of search and the sitemap.

- **Contributor** belongs to an Xbox account. Add one by gamertag; no website account or link is needed, and the
  Contributor collection applies at once. Admins and owners manage contributors.
- **Admin** belongs to a Cinnabar account, chosen by username. Only owners manage admins. Admins and owners get the
  Founder collection on their linked Xbox account.

Removing one role keeps the other and any separate item grants. Each change needs a reason, kept under History, and a
sign-in from the last ten minutes. Moderators are still assigned in the marketplace under Review.

## Release downloads

The line below the download button reads `GET /v1/downloads/count`
(`{"downloads":0}`) from the shared API origin and links to the client release page.
It counts installer and automatic update packages across published versioned
releases and the current nightly, including repeat downloads. Update manifests,
checksums and support files are excluded. Deleted or replaced assets cannot be
counted, so this is neither a lifetime total nor a unique-user count.

The website refreshes every fifteen minutes while attended, matching the API's
GitHub snapshot, with a five-second timeout.
Unavailable or invalid totals leave the line empty without affecting downloads or
player activity. The API shares a fifteen-minute GitHub snapshot plus a five-minute
edge cache. Deploy the API endpoint before the website to enable the count.
