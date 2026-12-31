(function () {
  "use strict";

  const core = typeof module !== "undefined" ? require("./marketplace-core.js") : window.CinnabarMarket;
  // Original pixel artwork for fictional preview listings.
  const SAMPLE_ICONS = {"time-changer": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAIUlEQVR4nGNQtIv+D8M/D4aCMbIYA+UKYIK4MGEFtHckAO2rk40Vjt/fAAAAAElFTkSuQmCC", "coords-hud": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAIUlEQVR4nGPQsDf4D8M77y0DY2QxBsoVwARxYcIKaO9IAPNVk6lELZvTAAAAAElFTkSuQmCC"};
  const STORAGE_KEY = "cinnabar.marketplace.preview.v4";
  const HOUR = 3600000;
  const DAY = 24 * HOUR;
  const CLIP_LIMITS = { limit: 20, max_bytes: 50 * 1024 * 1024, max_seconds: 120 };

  /** Fold handle spellings the profile service reserves together. */
  function skeleton(name) {
    const letters = { 0: 'o', 1: 'i', l: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b' };
    return name.toLowerCase().replaceAll('_', '').replace(/[01l34578]/g, c => letters[c]);
  }
  const RESERVED = new Set(('admin administrator moderator mod staff official support system root owner developer dev contributor founder team help security null undefined anonymous ' +
    'mojang minecraft microsoft xbox about account api app clip clips dashboard docs download downloads legal login logout marketplace me mods news privacy profile profiles report reports ' +
    'search servers settings setup setups shop signin signout signup status store terms www').split(' ').map(skeleton));

  /** Sample Xbox players with no Cinnabar account, for the preview's dashboard. */
  const SAMPLE_PLAYERS = [{ xuid: "xbox-501", gamertag: "Copper Fern" }, { xuid: "xbox-502", gamertag: "NetherNova" }];

  /** Sample accounts for the preview's sign-in step. None of these are real players. */
  const PERSONAS = [
    { id: "2535400000000101", gamertag: "MossyCobble", role: "player", blurb: "Player" },
    { id: "2535400000000102", gamertag: "BlockSmith42", role: "player", blurb: "Player who has published mods" },
    { id: "2535400000000201", gamertag: "PixelWarden", role: "moderator", blurb: "Moderator" },
    { id: "2535400000000301", gamertag: "RedstoneRook", role: "admin", blurb: "Admin" },
    { id: "2535400000000401", gamertag: "OreKeeper", role: "owner", blurb: "Owner" },
    { id: "google-only", gamertag: "GoogleBuilder", role: "player", blurb: "Google account · Xbox not linked" },
  ].map(function (a) {
    return { ...a, username: a.id === 'google-only' ? null : a.gamertag, email: a.gamertag.toLowerCase() + '@example.test' };
  });

  /** Builds the sample marketplace relative to `now`, so ages read naturally on any day. */
  function seed(now) {
    const accounts = {};
    PERSONAS.concat([
      { id: "2535400000000103", gamertag: "LumenLeaf", role: "player" },
      { id: "2535400000000104", gamertag: "GridWalker", role: "player" },
      { id: "2535400000000105", gamertag: "QuartzQueue", role: "player" },
      { id: "2535400000000106", gamertag: "GhastlyGus", role: "player" },
      { id: "2535400000000107", gamertag: "TideTurner", role: "player" },
    ]).forEach(function (a) { accounts[a.id] = { id: a.id, username: a.id === 'google-only' ? null : a.gamertag, gamertag: a.gamertag,
      email: a.gamertag.toLowerCase() + '@example.test', role: a.role, suspended: false,
      xbox: a.id === 'google-only' ? null : { xuid: 'xbox-' + a.id, gamertag: a.gamertag } }; });
    const by = function (tag) { return Object.values(accounts).find(function (a) { return a.gamertag === tag; }).id; };
    const listings = {};
    const versions = [];
    let n = 0;
    /** Adds a listing with its versions; each version is `[version, grants, status, age, approvers]`. */
    function mod(slug, name, creator, summary, description, source, rows) {
      listings[slug] = { slug: slug, name: name, creator: by(creator), summary: summary, description: description,
        source: source, icon: SAMPLE_ICONS[slug] || null, hidden: false };
      rows.forEach(function (row) {
        const at = now - row[3];
        n += 1;
        versions.push({ id: "v" + n, slug: slug, version: row[0], grants: row[1], reach: core.reachOf(row[1]),
          status: row[2], approvals: (row[4] || []).map(function (tag) {
            const id = by(tag);
            return { id: id, admin: core.atLeast(accounts[id], "admin"), at: at + HOUR };
          }),
          creator: by(creator), sha256: hash(slug + row[0]), bytes: 90000 + (slug.length * 7919 + n * 3301) % 400000,
          submitted_at: at, decided_at: row[2] === "submitted" ? null : at + 2 * HOUR,
          note: row[5] || "", pulled: row[2] === "pulled" });
      });
    }
    mod("time-changer", "Time Changer", "BlockSmith42", "Cycle your sky between day, sunset, night and midnight with F8.",
      "Changes only what you see: the server's clock and daylight cycle keep running, and no packets are sent.",
      "https://github.com/blocksmith42/time-changer", [["1.2.0", { environment: true }, "approved", 9 * DAY, ["PixelWarden"]]]);
    mod("clear-skies", "Clear Skies", "LumenLeaf", "Softer fog and a cleaner horizon on long render distances.",
      "A post pass that thins distance fog and evens out the horizon colour.", "",
      [["0.4.1", { render: true, render_post: true }, "approved", 4 * DAY, ["PixelWarden"]]]);
    mod("coords-hud", "Coords HUD", "BlockSmith42", "Your coordinates, facing and biome in one tidy corner card.",
      "A small HUD card that reads your position and status. Version 2.1 adds a nearby-mob counter.", "https://github.com/blocksmith42/coords-hud",
      [["2.0.0", { hud: true, player_state: true }, "approved", 6 * DAY, ["PixelWarden"]],
        ["2.1.0", { hud: true, player_state: true, entities: true }, "submitted", 3 * HOUR]]);
    mod("chunk-borders", "Chunk Borders", "GridWalker", "Outlines the chunk you're standing in, for builders and farmers.",
      "Draws the current chunk's edges as thin world lines. Toggle with F9.", "https://github.com/gridwalker/chunk-borders",
      [["1.0.3", { world_draw: true, terrain: true }, "approved", 12 * DAY, ["RedstoneRook"]]]);
    mod("nametags-plus", "Nametags Plus", "LumenLeaf", "Readable nametags with distance, shown only for players you can already see.",
      "Draws a cleaner tag above authorized players, with their distance.", "https://github.com/lumenleaf/nametags-plus",
      [["0.7.0", { players: true, entity_highlight: true }, "approved", 15 * DAY, ["RedstoneRook"]]]);
    mod("keystrokes", "Keystrokes", "QuartzQueue", "Shows your WASD, jump and click inputs on screen for recordings.",
      "Reads your local key presses and draws them as a HUD card. Nothing is sent.", "https://github.com/quartzqueue/keystrokes",
      [["1.1.0", { hud: true, controls: true }, "approved", 2 * DAY, ["RedstoneRook"]]]);
    mod("freelook", "Freelook", "TideTurner", "Hold Alt to look around without turning your body.",
      "Rotates the camera within bounds while held, then snaps back.", "https://github.com/tideturner/freelook",
      [["0.9.0", { camera: true, controls: true, settings: true }, "approved", 20 * DAY, ["RedstoneRook"]]]);
    mod("party-sync", "Party Sync", "QuartzQueue", "Shares waypoints with friends in your party over the session.",
      "Adds waypoint messages to your session so party members see the same markers.", "https://github.com/quartzqueue/party-sync",
      [["0.3.0", { packets: true, wasi: true }, "approved", 8 * DAY, ["PixelWarden", "RedstoneRook"]],
        ["0.4.0", { packets: true, wasi: true, packet_delay: true }, "submitted", 5 * HOUR, ["PixelWarden"]]]);
    mod("ore-glow", "Ore Glow", "GhastlyGus", "Makes ores glow so you can find them faster.",
      "Highlights ore blocks, including ones behind other blocks.", "",
      [["0.1.0", { block_highlights: true, render_through_walls: true }, "submitted", 26 * HOUR]]);
    mod("chat-tweaks", "Chat Tweaks", "TideTurner", "Timestamps, compact joins and a quick-reply key for chat.",
      "Adds a chat overlay and one reply key.", "https://github.com/tideturner/chat-tweaks",
      [["0.9.0", { screen: true, keys: true }, "submitted", 40 * 60000]]);
    mod("sky-tint", "Sky Tint", "BlockSmith42", "Tint the sky to match your texture pack.",
      "A colour picker for sky and fog.", "",
      [["0.1.0", { environment: true, render_post: true }, "changes", 2 * DAY, [], "The settings panel opens over chat and can't be closed with Escape. Please fix and resubmit."]]);
    const reports = [
      { id: "r1", slug: "keystrokes", version: "1.1.0", reporter: by("MossyCobble"), reason: "broken",
        details: "The card covers the hotbar on Android at GUI scale 3.", at: now - 7 * HOUR, status: "open" },
      { id: "r2", slug: "nametags-plus", version: "0.7.0", reporter: by("GridWalker"), reason: "advantage",
        details: "Does this show people through walls?", at: now - 30 * HOUR, status: "resolved",
        resolution: "Checked: it only tags players the session already shows. No change.", resolved_by: by("PixelWarden") },
    ];
    const audit = [
      { at: now - 2 * DAY, actor: by("RedstoneRook"), action: "approved", target: "keystrokes 1.1.0", note: "" },
      { at: now - 4 * DAY, actor: by("PixelWarden"), action: "approved", target: "clear-skies 0.4.1", note: "" },
      { at: now - 2 * DAY + HOUR, actor: by("PixelWarden"), action: "requested changes", target: "sky-tint 0.1.0", note: "Escape doesn't close the panel." },
      { at: now - 30 * HOUR + HOUR, actor: by("PixelWarden"), action: "resolved report", target: "nametags-plus 0.7.0", note: "No change." },
      { at: now - 5 * HOUR + HOUR, actor: by("PixelWarden"), action: "approved (1 of 2)", target: "party-sync 0.4.0", note: "" },
    ].sort(function (a, b) { return b.at - a.at; });
    return { accounts: accounts, listings: listings, versions: versions, reports: reports, audit: audit,
      library: {}, session: null, counter: n };
  }

  /** A stable, obviously synthetic hex digest for sample files. */
  function hash(text) {
    let out = "";
    let h = 2166136261;
    for (let round = 0; round < 8; round++) {
      for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i) ^ round, 16777619) >>> 0;
      out += ("00000000" + h.toString(16)).slice(-8);
    }
    return out;
  }

  /**
   * An in-browser stand-in for the marketplace API. It enforces the same rules the API must
   * (sessions, roles, review policy) and keeps its state in `storage` so the preview survives reloads.
   */
  function createMockApi(storage, clock) {
    const validation = typeof module !== "undefined" ? require("./marketplace-validation.js") : window.CinnabarValidation;
    const now = clock || function () { return Date.now(); };
    let state;
    try { state = JSON.parse(storage.getItem(STORAGE_KEY)); } catch (e) { state = null; }
    if (!state || !state.listings) state = seed(now());
    if (!state.members) { state.members = [{ id: 1, ...SAMPLE_PLAYERS[0] }]; state.memberSequence = 1; }
    const save = function () { try { storage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* private mode */ } };
    const ok = function (body) { return { status: 200, body: body }; };
    const fail = function (status, error) { return { status: status, body: { error: error } }; };
    const me = function () { return state.session ? state.accounts[state.session] : null; };
    const name = function (id) { return state.accounts[id]?.username || 'Cinnabar player'; };
    /** Return the same account envelope from GET /me and successful username writes. */
    const sessionBody = function () {
      const account = me();
      return { account, library: account ? state.library[account.id] || [] : [], csrf: 'preview-csrf', game_online: Boolean(account?.xbox) };
    };
    state.clips ??= [
      { id: 'RiverRace012', account: PERSONAS[1].id, owner: PERSONAS[1].username, title: 'River sprint finish', seconds: 18,
        width: 1920, height: 1080, bytes: 12582912, created_at: new Date(now() - HOUR).toISOString(), reports: [] },
      { id: 'LastJump0042', account: PERSONAS[1].id, owner: null, title: 'One block to spare', seconds: 9,
        width: 1080, height: 1920, bytes: 5242880, created_at: new Date(now() - DAY).toISOString(),
        reports: [{ by: PERSONAS[0].id, reason: 'private', details: 'Chat visible at the end.', at: new Date(now() - HOUR).toISOString() }] },
    ];
    /** Return only public fields, following username changes for attributed clips. */
    function clipView({ id, title, owner, account, seconds, width, height, bytes, created_at }) {
      return { id, title, owner: owner ? state.accounts[account].username : null, seconds, width, height, bytes, created_at };
    }
    const log = function (action, target, note) {
      state.audit.unshift({ at: now(), actor: state.session, action: action, target: target, note: note || "" });
    };

    /** The newest public version of a listing: approved and not pulled. */
    function liveVersion(slug) {
      return state.versions.filter(function (v) { return v.slug === slug && v.status === "approved" && !v.pulled; })
        .sort(function (a, b) { return b.decided_at - a.decided_at; })[0];
    }

    /** The listing as the public catalogue shows it, or null when nothing about it is public. */
    function publicListing(listing) {
      const live = liveVersion(listing.slug);
      if (!live || listing.hidden) return null;
      const published = live.listing || listing;
      return { slug: listing.slug, name: published.name, summary: published.summary, description: published.description,
        icon: published.icon || null, category: published.category, license: published.license, gallery: published.gallery || [], grants: live.grants,
        source: published.source, creator: listing.creator, creator_name: name(listing.creator),
        version: live.version, version_id: live.id, reach: live.reach,
        capabilities: core.requestedCapabilities(live.grants), sha256: live.sha256, bytes: live.bytes,
        updated_at: live.decided_at, reviewed_by: live.approvals.map(function (a) { return name(a.id); }).join(", ") };
    }

    /** Adds display fields a staff or creator view needs to a version. */
    function versionView(v) {
      const listing = state.listings[v.slug];
      const previous = state.versions.filter(function (p) { return p.slug === v.slug && p.status === "approved" && p.submitted_at < v.submitted_at; })
        .sort(function (a, b) { return b.submitted_at - a.submitted_at; })[0];
      const submitted = v.listing || listing;
      return Object.assign({}, v, { name: submitted.name, creator_name: name(v.creator), source: submitted.source,
        icon: submitted.icon || null, category: submitted.category, summary: submitted.summary, capabilities: core.requestedCapabilities(v.grants),
        approvals: v.approvals.map(function (a) { return Object.assign({ username: name(a.id) }, a); }),
        previous: previous ? { version: previous.version, grants: previous.grants, diff: core.grantDiff(previous.grants, v.grants) } : null });
    }

    const adminOnly = function () { return core.atLeast(me(), "admin") && !me().suspended ? null : fail(me() ? 403 : 401, "Admins and owners only."); };
    const staffOnly = function () { return core.atLeast(me(), "moderator") ? null : fail(me() ? 403 : 401, "Staff only."); };

    const routes = [
      ["GET", /^\/me$/, function () {
        return ok(sessionBody());
      }],
      ["POST", /^\/me\/(profile\/)?username$/, function (body, profile) {
        if (!me()) return fail(401, 'Sign in first.');
        if (me().suspended) return fail(403, 'This account is suspended.');
        const old = me().username;
        if (old && !profile) return fail(409, 'Your username is already set.');
        if (old && old === body.username) return ok(sessionBody());
        if (me().changeAt > now()) return fail(409, 'You can change your username again on ' + new Date(me().changeAt).toISOString().slice(0, 10) + '.');
        const attempts = (state.username_attempts ||= {});
        attempts[state.session] = (attempts[state.session] || []).filter(at => at > now() - 600000);
        if (attempts[state.session].length >= 5) return fail(429, 'Too many username attempts. Try again in ten minutes.');
        attempts[state.session].push(now());
        if (typeof body.username !== 'string' || body.username.length < 3 || body.username.length > 16 || /[^A-Za-z0-9_]/.test(body.username)) {
          return fail(400, 'Use 3–16 letters, digits or underscores.');
        }
        const lower = body.username.toLowerCase();
        if (RESERVED.has(skeleton(lower)) || skeleton(lower).includes(skeleton('cinnabar'))) {
          return fail(400, 'That username is reserved. Choose another.');
        }
        const holds = state.username_holds ||= {};
        if (holds[lower] > now() || Object.values(state.accounts).some(account => account.id !== state.session && account.username?.toLowerCase() === lower)) {
          return fail(409, 'That username is taken. Choose another.');
        }
        if (old) {
          me().changeAt = now() + 30 * DAY;
          if (old.toLowerCase() !== lower) holds[old.toLowerCase()] = me().changeAt;
        }
        me().username = body.username;
        return ok(sessionBody());
      }],
      ["GET", /^\/auth\/personas$/, function () { return ok(PERSONAS.map(p => ({ ...p, username: state.accounts[p.id].username }))); }],
      ["GET", /^\/clips\/mine$/, function () {
        if (!me()) return fail(401, 'Sign in first.');
        return ok({ ...CLIP_LIMITS, clips: state.clips.filter(clip => clip.account === state.session).map(clipView),
          removals: state.removals?.[state.session] });
      }],
      ["GET", /^\/clips\/reports$/, function () {
        if (staffOnly() || me().suspended) return fail(me() ? 403 : 401, 'Staff only.');
        return ok({ reports: state.clips.filter(clip => clip.account !== state.session)
          .flatMap(clip => clip.reports.map(({ reason, details, at }) =>
            ({ reason, details, at, clip_id: clip.id, title: clip.title, uploader: name(clip.account) })))
          .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)) });
      }],
      ["GET", /^\/clips\/([A-Za-z0-9]{12})$/, function (_, id) {
        const clip = state.clips.find(item => item.id === id);
        return clip && !state.accounts[clip.account].suspended ? ok(clipView(clip)) : fail(404, "This clip doesn't exist or was deleted.");
      }],
      ["POST", /^\/clips\/([A-Za-z0-9]{12})\/(delete|remove|reports)$/, function (body, id, action) {
        const clip = state.clips.find(item => item.id === id);
        if (!me()) return fail(401, 'Sign in first.');
        if (action !== 'delete' && me().suspended) return fail(403, 'Your account is suspended.');
        if (!clip || (action === 'delete' && clip.account !== state.session)) return fail(404, "This clip doesn't exist or was deleted.");
        if (action === 'reports') {
          if (clip.account === state.session) return fail(409, 'This is your own clip.');
          clip.reports = clip.reports.filter(report => report.by !== state.session)
            .concat({ by: state.session, reason: body.reason, details: body.details, at: new Date(now()).toISOString() });
          return ok({ received: true });
        }
        if (action === 'remove') {
          if (staffOnly() || clip.account === state.session || (core.atLeast(state.accounts[clip.account], 'admin') && me().role !== 'owner'))
            return fail(403, 'You cannot remove this clip.');
          if ([...(body.reason || '').trim()].length < 5) return fail(400, 'Give a staff reason of at least five characters.');
          state.removals ??= {};
          const notices = state.removals[clip.account] ??= [];
          notices.unshift({ clip_id: id, at: now(), reason: body.player_reason?.trim() || 'Contact staff if you think this is a mistake.' });
          notices.splice(CLIP_LIMITS.limit);
        }
        state.clips = state.clips.filter(item => item !== clip);
        return ok(action === 'delete' ? { deleted: true } : { removed: true });
      }],
      ["POST", /^\/auth\/preview$/, function (body) {
        const persona = PERSONAS.find(function (p) { return p.id === body.id; });
        if (!persona) return fail(400, "Unknown sample account.");
        state.session = persona.id;
        state.signedInAt = now();
        return ok({ account: state.accounts[persona.id] });
      }],
      ["POST", /^\/auth\/signout$/, function () { state.session = null; return ok({}); }],
      ["POST", /^\/me\/xbox\/link-code$/, function () {
        if (!me()) return fail(401, "Sign in first.");
        state.link_code = { account: state.session, expires_at: now() + 300000 };
        return ok({ code: "DEMO-1234", expires_in: 300 });
      }],
      ["POST", /^\/me\/xbox\/unlink$/, function () {
        if (!me()) return fail(401, "Sign in first.");
        me().xbox = null; state.link_code = null;
        return { status: 204, body: null };
      }],
      ["POST", /^\/auth\/preview\/xbox-link$/, function () {
        if (!me() || state.link_code?.account !== state.session || state.link_code.expires_at <= now()) return fail(400, "Get a current preview link code first.");
        me().xbox = { xuid: 'xbox-' + me().id, gamertag: me().gamertag };
        state.link_code = null;
        return ok({});
      }],
      ["GET", /^\/mods$/, function () {
        return ok(Object.values(state.listings).map(publicListing).filter(Boolean)
          .sort(function (a, b) { return a.reach - b.reach || b.updated_at - a.updated_at; }));
      }],
      ["GET", /^\/mods\/([a-z0-9-]+)$/, function (body, slug) {
        const listing = state.listings[slug];
        const view = listing && publicListing(listing);
        if (!view) return fail(404, "No public mod with that name.");
        view.history = state.versions.filter(function (v) { return v.slug === slug && v.status === "approved"; })
          .sort(function (a, b) { return b.decided_at - a.decided_at; })
          .map(function (v) { return { version: v.version, notes: v.notes || "", at: v.decided_at, pulled: v.pulled, reach: v.reach,
            reviewers: v.approvals.map(function (a) { return name(a.id); }) }; });
        return ok(view);
      }],
      ["POST", /^\/mods\/([a-z0-9-]+)\/send$/, function (body, slug) {
        const check = core.can(me(), "send");
        if (!check.ok) return fail(401, check.reason);
        if (!me().xbox) return fail(409, "Link your Xbox account in Cinnabar first.");
        const listing = state.listings[slug];
        const view = listing && publicListing(listing);
        if (!view) return fail(404, "No public mod with that name.");
        const previous = (state.library[state.session] || []).find(entry => entry.slug === slug);
        const sentAt = Math.max(now(), (state.library_clock?.[state.session] || 0) + 1,
          previous ? new Date(previous.sent_at).getTime() + 1 : 0);
        (state.library_clock ||= {})[state.session] = sentAt;
        const library = state.library[state.session] = (state.library[state.session] || []).filter(function (e) { return e.slug !== slug; });
        library.push({ slug: slug, version: view.version, sha256: view.sha256, sent_at: new Date(sentAt).toISOString() });
        return ok({ queued: true, game_online: true });
      }],
      ["POST", /^\/mods\/([a-z0-9-]+)\/remove$/, function (body, slug) {
        if (!me()) return fail(401, "Sign in first.");
        const library = state.library[state.session] || [];
        if (!library.some(entry => entry.slug === slug && entry.sha256 === body.sha256 && entry.sent_at === body.sent_at)) {
          return fail(409, "Your library changed. Review the current selection and try again.");
        }
        state.library[state.session] = library.filter(entry => entry.slug !== slug);
        return ok({ removed: true });
      }],
      ["POST", /^\/mods\/([a-z0-9-]+)\/reports$/, function (body, slug) {
        const check = core.can(me(), "report");
        if (!check.ok) return fail(401, check.reason);
        const view = state.listings[slug] && publicListing(state.listings[slug]);
        if (!view) return fail(404, "No public mod with that name.");
        if (!core.REPORT_REASONS.includes(body.reason)) return fail(400, "Choose a reason.");
        const details = String(body.details || "").trim();
        if (details.length < 10) return fail(400, "Describe what happened in a sentence or two.");
        state.reports.unshift({ id: "r" + (state.reports.length + 1), slug: slug, version: view.version, reporter: state.session,
          reason: body.reason, details: details.slice(0, 1000), at: now(), status: "open" });
        return ok({ received: true });
      }],
      ["GET", /^\/me\/mods$/, function () {
        if (!me()) return fail(401, "Sign in with Google first.");
        return ok(state.versions.filter(function (v) { return v.creator === state.session; }).map(versionView)
          .sort(function (a, b) { return b.submitted_at - a.submitted_at; }));
      }],
      ["POST", /^\/submissions$/, function (body) {
        const check = core.can(me(), "submit");
        if (!check.ok) return fail(401, check.reason);
        if (!me().username) return fail(409, 'Choose a username before publishing.');
        let reach;
        try { reach = core.reachOf(body.grants); } catch (e) { return fail(400, e.message); }
        const errors = core.validateListing(Object.assign({}, body, { reach: reach }));
        if (Object.keys(errors).length) return { status: 422, body: { error: "Check the highlighted fields.", fields: errors } };
        body = Object.assign({}, body, { slug: core.listingSlug(body) });
        const existing = state.listings[body.slug];
        if (existing && existing.creator !== state.session) return { status: 409, body: { error: "That name is taken.", fields: { slug: "Another creator owns this name." } } };
        if (state.versions.some(function (v) { return v.slug === body.slug && v.version === body.version; })) {
          return { status: 409, body: { error: "That version exists.", fields: { version: "Bump the version to submit again." } } };
        }
        if (!/^[0-9a-f]{64}$/.test(String(body.sha256 || ""))) return fail(400, "Upload the component file.");
        const metadata = { name: body.name, summary: body.summary, description: String(body.description || '').slice(0, 40000),
          source: body.source || '', category: body.category || '', license: String(body.license || '').slice(0, 128),
          icon: typeof body.icon === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(body.icon) && body.icon.length <= 360000 ? body.icon : null };
        if (!existing) state.listings[body.slug] = Object.assign({ created_at: now(), hidden: false, creator: state.session, slug: body.slug }, metadata);
        state.counter += 1;
        const version = { listing: metadata, notes: String(body.notes || "").slice(0, 4000), id: "v" + state.counter, slug: body.slug, version: body.version, grants: body.grants || {}, reach: reach,
          status: "submitted", approvals: [], creator: state.session, sha256: body.sha256, bytes: body.bytes,
          submitted_at: now(), decided_at: null, note: "", pulled: false };
        state.versions.push(version);
        return ok(versionView(version));
      }],
      ["GET", /^\/staff\/queue$/, function () {
        return staffOnly() || ok(state.versions.filter(function (v) { return v.status === "submitted"; }).map(versionView)
          .sort(function (a, b) { return b.reach - a.reach || a.submitted_at - b.submitted_at; }));
      }],
      ["GET", /^\/staff\/versions\/(v\d+)$/, function (body, id) {
        const denied = staffOnly();
        if (denied) return denied;
        const v = state.versions.find(function (item) { return item.id === id; });
        return v ? ok(versionView(v)) : fail(404, "No such version.");
      }],
      ["POST", /^\/staff\/versions\/(v\d+)\/decision$/, function (body, id) {
        const denied = staffOnly();
        if (denied) return denied;
        if (!me().username) return fail(409, 'Choose a username before reviewing.');
        const index = state.versions.findIndex(function (item) { return item.id === id; });
        if (index < 0) return fail(404, "No such version.");
        let next;
        try { next = core.decide(state.versions[index], me(), body.decision, body.note, now()); } catch (e) { return fail(403, e.message); }
        state.versions[index] = next;
        const target = next.slug + " " + next.version;
        const rule = core.approvalRule(next.reach);
        log(body.decision === "approve" ? (next.status === "approved" ? "approved" : "approved (" + next.approvals.length + " of " + rule.count + ")")
          : body.decision === "reject" ? "rejected" : "requested changes", target, body.note);
        return ok(versionView(next));
      }],
      ["POST", /^\/staff\/versions\/(v\d+)\/pull$/, function (body, id) {
        const check = core.can(me(), "pull");
        if (!check.ok) return fail(403, check.reason);
        const v = state.versions.find(function (item) { return item.id === id; });
        if (!v || v.status !== "approved") return fail(404, "Only approved versions can be pulled.");
        if (!String(body.reason || "").trim()) return fail(400, "Say why it's being pulled.");
        v.pulled = true;
        log("pulled", v.slug + " " + v.version, body.reason);
        return ok(versionView(v));
      }],
      ["POST", /^\/staff\/mods\/([a-z0-9-]+)\/hide$/, function (body, slug) {
        const denied = staffOnly();
        if (denied) return denied;
        const listing = state.listings[slug];
        if (!listing) return fail(404, "No such mod.");
        // Mirrors the API: never your own listing, a reason for the audit log, and only admins restore.
        if (listing.creator === state.session) return fail(403, "You can't hide or restore your own mod.");
        const reason = String(body.reason || "").trim();
        if (!reason) return fail(400, "Note why, for the audit log.");
        if (typeof body.hidden !== "boolean") return fail(422, "Supply hidden as true or false.");
        if (!body.hidden && !core.atLeast(me(), "admin")) return fail(403, "Only admins can restore a hidden listing.");
        listing.hidden = body.hidden;
        log(listing.hidden ? "hid listing" : "restored listing", slug, reason);
        return ok({ hidden: listing.hidden });
      }],
      ["GET", /^\/staff\/reports$/, function () {
        return staffOnly() || ok(state.reports.map(function (r) {
          const v = state.versions.find(function (item) { return item.slug === r.slug && item.version === r.version; });
          return Object.assign({ reporter_name: name(r.reporter), name: state.listings[r.slug].name,
            resolved_by_name: r.resolved_by ? name(r.resolved_by) : "", version_id: v && v.id, pulled: Boolean(v && v.pulled) }, r);
        }));
      }],
      ["POST", /^\/staff\/reports\/(r\d+)\/resolve$/, function (body, id) {
        const check = core.can(me(), "resolve-report");
        if (!check.ok) return fail(403, check.reason);
        const report = state.reports.find(function (r) { return r.id === id; });
        if (!report) return fail(404, "No such report.");
        if (!String(body.note || "").trim()) return fail(400, "Write what you found.");
        Object.assign(report, { status: "resolved", resolution: body.note, resolved_by: state.session });
        log("resolved report", report.slug + " " + report.version, body.note);
        return ok(report);
      }],
      ["GET", /^\/staff\/roles$/, function () {
        const denied = adminOnly();
        if (denied) return denied;
        const people = Object.values(state.accounts).map(a => ({ account_id: a.id, username: a.username, role: a.role,
          xuid: a.xbox?.xuid ?? null, gamertag: a.xbox?.gamertag ?? null, contributor_id: state.members.find(m => m.xuid === a.xbox?.xuid)?.id ?? null }));
        const linked = new Set(people.map(p => p.xuid));
        return ok(people.filter(p => p.contributor_id || core.atLeast(p, 'admin')).concat(state.members.filter(m => !linked.has(m.xuid))
          .map(m => ({ account_id: null, username: null, role: null, xuid: m.xuid, gamertag: m.gamertag, contributor_id: m.id }))));
      }],
      ["GET", /^\/staff\/roles\/audit$/, function () {
        return adminOnly() || ok(state.audit.filter(entry => /^changed role|contributor$/.test(entry.action))
          .map(entry => ({ actor_name: name(entry.actor), target_name: null, ...entry })));
      }],
      ["POST", /^\/staff\/roles$/, function (body) {
        const denied = adminOnly();
        if (denied) return denied;
        if (!String(body.reason || '').trim()) return fail(400, 'Note why, for the audit log.');
        if (body.action === 'grant') {
          const key = String(body.gamertag || '').replaceAll(' ', '').toLowerCase();
          const player = SAMPLE_PLAYERS.concat(Object.values(state.accounts).map(a => a.xbox).filter(Boolean))
            .find(p => p.gamertag.replaceAll(' ', '').toLowerCase() === key);
          if (!player) return fail(404, "Couldn't find that gamertag. Check the spelling, or try again while they're playing Cinnabar.");
          if (state.members.some(m => m.xuid === player.xuid)) return fail(409, player.gamertag + ' is already a contributor.');
          state.members.push({ id: ++state.memberSequence, xuid: player.xuid, gamertag: player.gamertag });
          log('added contributor', player.gamertag, body.reason);
        } else {
          const member = state.members.find(m => m.id === body.id);
          if (body.action !== 'revoke' || !member) return fail(404, 'Contributor no longer assigned.');
          state.members = state.members.filter(m => m !== member);
          log('removed contributor', member.gamertag, body.reason);
        }
        state.audit[0].restricted = true;
        return ok(body.action === 'grant' ? { gamertag: state.members.at(-1).gamertag } : {});
      }],
      ["GET", /^\/staff\/people$/, function () {
        return staffOnly() || ok(Object.values(state.accounts).filter(function (a) { return a.role !== "player"; })
          .sort(function (a, b) { return core.atLeast(b, a.role) - core.atLeast(a, b.role) || a.gamertag.localeCompare(b.gamertag); }));
      }],
      ["POST", /^\/staff\/people\/role$/, function (body) {
        const target = Object.values(state.accounts).find(function (a) { return body.account_id ? a.id === body.account_id : a.username && a.username.toLowerCase() === String(body.username || '').trim().toLowerCase(); });
        if (!target) return fail(404, "No Cinnabar account with that username has signed in yet.");
        const check = core.can(me(), "set-role", { target: target, role: body.role });
        if (!check.ok) return fail(403, check.reason);
        if (!String(body.reason || "").trim()) return fail(400, "Note why, for the audit log.");
        const before = target.role;
        target.role = body.role;
        log("changed role to " + body.role, target.username || target.gamertag, body.reason);
        state.audit[0].restricted = before === 'admin' || target.role === 'admin';
        return ok(target);
      }],
      ["GET", /^\/staff\/audit$/, function () {
        return staffOnly() || ok(state.audit.filter(row => !row.restricted || core.atLeast(me(), 'admin')).slice(0, 200).map(entry => ({
          ...entry, actor_name: name(entry.actor),
          ...(entry.action.includes('profile') ? { target_name: name(entry.target), note: entry.target === me().id ? '' : entry.note } : {}),
        })));
      }],
    ];

    return {
      backend: "mock",
      /** Resolve sample identities by stable ID, including after a rename or unlink. */
      previewAccount: id => Object.hasOwn(state.accounts, id) ? state.accounts[id] : null,
      /** Share the preview session and staff history with profile moderation. */
      recentSignIn: () => state.signedInAt + 600000 > now(),
      logProfile(action, id, note) { log(action, id, note); save(); },
      now,
      /** Answers one request as the API would, persisting any change. */
      request: function (method, path, body) {
        for (const route of routes) {
          const match = route[0] === method && route[1].exec(path);
          if (match) {
            const result = route[2].apply(null, [body || {}].concat(match.slice(1)));
            save();
            return Promise.resolve(JSON.parse(JSON.stringify(result)));
          }
        }
        return Promise.resolve(fail(404, "Not found."));
      },
      /** Record a published clip without keeping its video. */
      publishClip: async function (file, options) {
        if (!me()) return fail(401, 'Sign in first.');
        if (me().suspended) return fail(403, 'Your account is suspended.');
        if (!file.size || file.size > CLIP_LIMITS.max_bytes) return fail(413, 'Choose a non-empty MP4 up to 50 MiB.');
        if (state.clips.filter(clip => clip.account === state.session).length >= CLIP_LIMITS.limit) return fail(409, 'Delete a clip first.');
        if (options.named && !me().username) return fail(409, 'Choose a username first.');
        const id = Array.from({ length: 12 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
        const clip = { id, account: state.session, title: options.title, owner: options.named ? me().username : null, seconds: 30,
          width: 1080, height: 1920, bytes: file.size, created_at: new Date(now()).toISOString(), reports: [] };
        state.clips.unshift(clip); save();
        return ok(clipView(clip));
      },
      /** Read the uploaded component for preview metadata just as the service reads live uploads. */
      submit: async function (fields, file) {
        const owner = state.session;
        const bytes = await file.arrayBuffer();
        const parsed = core.readComponent(bytes);
        const icon = await validation.iconUrl(parsed.icon);
        const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(byte => byte.toString(16).padStart(2, '0')).join('');
        if (owner !== state.session) return fail(409, 'Your account changed. Select the file and retry.');
        const listing = { ...fields }; delete listing.gallery; delete listing.images;
        return this.request('POST', '/submissions', { ...listing, icon, grants: parsed.grants || {}, sha256, bytes: file.size });
      },
      /** Restores the sample data. */
      reset: function () { state = seed(now()); save(); },
    };
  }

  const exported = { createMockApi: createMockApi, PERSONAS: PERSONAS, STORAGE_KEY: STORAGE_KEY };
  if (typeof module !== "undefined") module.exports = exported;
  if (typeof window !== "undefined") window.CinnabarMarketMock = exported;
})();
