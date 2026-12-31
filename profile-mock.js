(function () {
  'use strict';
  const KEY = 'cinnabar.profiles.preview.v1';
  /** The API's editor options, for the preview only; the live editor reads them from the API. */
  const OPTIONS = { banners: ['ridge', 'crystals', 'stars', 'waves'], colors: ['cinnabar', 'amber', 'moss', 'tide', 'dusk', 'slate'],
    sections: ['character', 'showcase', 'badges', 'member_since', 'players_list'], bio_max: 160, showcase_max: 6 };
  const WEARABLE = ['cinnabar:bunny_ears', 'cinnabar:crown', 'cinnabar:devil_horns', 'cinnabar:dragon_wings', 'cinnabar:fox_tail',
    'cinnabar:pixel_shades', 'cinnabar:knit_scarf', 'cinnabar:halo'];
  const NEW_PROFILE = { published: false, bio: '', banner: 'ridge', color: 'cinnabar', showcase: [], visible: OPTIONS.sections };
  const ok = body => ({ status: 200, body: structuredClone(body) });
  const fail = (status, error) => ({ status, body: { error } });
  const NONE = fail(404, 'No public profile with that name.');

  /** Adds profile routes to the preview's marketplace API, with the same visibility rules as the real one. */
  function withProfiles(api, storage) {
    const { previewAccount, now } = api;
    let state;
    try { state = JSON.parse(storage.getItem(KEY)); } catch (_) { state = null; }
    /** A fresh sample profile for the seeded marketplace creator. */
    const seed = () => ({ profiles: { 2535400000000102: { published: true, bio: 'Building small mods and large castles.',
      banner: 'crystals', color: 'amber', showcase: WEARABLE.slice(1, 5), visible: OPTIONS.sections } }, reports: [], hidden: {} });
    if (!state?.profiles || !state.hidden || !Array.isArray(state.reports)) state = seed();
    const save = () => { try { storage.setItem(KEY, JSON.stringify(state)); } catch (_) { /* this page only */ } };

    /** JSON storage keeps byte arrays. Only the editor receives the source. */
    function skin(id) {
      const saved = state.skins?.[id];
      return saved ? { bytes: Uint8Array.from(saved.bytes), slim: saved.slim } : null;
    }

    /** What everyone sees, or null. */
    function shown(id) {
      const p = state.profiles[id];
      const account = previewAccount(id);
      if (!p?.published || !account?.username || account.suspended || state.hidden[id]) return null;
      const on = section => p.visible.includes(section);
      return { id, handle: account.username, bio: p.bio, banner: p.banner, color: p.color, ...(on('member_since') ? { member_since: '2026-08-14' } : {}),
        ...(on('badges') ? { badges: badges(id) } : {}), ...(on('character') ? { character: account.xbox ? { head: WEARABLE[1], back: WEARABLE[3] } : {} } : {}),
        ...(on('character') && state.skins?.[id] ? { skin: skin(id) } : {}), ...(on('showcase') ? { showcase: p.showcase } : {}) };
    }
    /** Sample badges use the current role and the seeded creator's identity. */
    const badges = id => [...(window.CinnabarMarket.atLeast(previewAccount(id), 'admin') ? ['developer'] : []),
      ...(id === '2535400000000102' ? ['verified_creator'] : []), 'early_adopter'];

    /** Return reports in the same open-first order and redact self-reports. */
    function reports(me, after) {
      const cursor = after && /^(open|resolved)\.(\d+)\.(\d+)\.(\d+)$/.exec(after);
      if (after !== null && !cursor) return fail(400, 'Start again from the first page.');
      const since = cursor ? Number(cursor[4]) : now();
      const rows = state.reports.filter(r => {
        if (!cursor) return true;
        if (r.resolved_at >= since) return false;
        if (r.status !== cursor[1]) return r.status > cursor[1];
        return r.at < +cursor[2] || (r.at === +cursor[2] && r.id < +cursor[3]);
      })
        .sort((a, b) => a.status.localeCompare(b.status) || b.at - a.at || b.id - a.id);
      const page = rows.slice(0, 200), last = page.at(-1);
      const result = ok(page.map(({ erase, resolved_at, ...r }) => ({ ...r, hidden: !!state.hidden[r.account_id],
        current_handle: previewAccount(r.account_id)?.username ?? null,
        reporter_name: previewAccount(r.reporter)?.username || 'Cinnabar player',
        ...(r.account_id === me.id ? { reporter: null, reporter_name: null, resolution: '' } : {}) })));
      if (rows.length > page.length) result.next = [last.status, last.at, last.id, since].join('.');
      return result;
    }

    /** Handle profile reads and writes against the shared preview account. */
    async function answer(method, path, body) {
      const read = /^\/profiles\/(\w+)$/.exec(path), report = /^\/profiles\/(\w+)\/reports$/.exec(path);
      const find = handle => Object.keys(state.profiles).map(shown).find(profile => profile?.handle.toLowerCase() === handle.toLowerCase());
      if (read && method === 'GET') { const profile = find(read[1]); return profile ? ok(profile) : NONE; }
      let me = (await api.request('GET', '/me')).body.account;
      if (!me) return fail(401, 'Sign in to Cinnabar first.');
      const mine = () => ok({ handle: me.username, handle_allowed: !!me.username, saved: !!state.profiles[me.id],
        skin: state.skins?.[me.id] ? { ...skin(me.id), source: 'upload' } : null,
        handle_change_at: me.changeAt > now() ? new Date(me.changeAt).toISOString() : null,
        profile: state.profiles[me.id] || NEW_PROFILE, public: shown(me.id), xbox_linked: !!me.xbox,
        hidden_reason: state.hidden[me.id] ? state.hidden[me.id].message || 'Contact staff if you think this is a mistake.' : null,
        badges: badges(me.id), wearable: WEARABLE, options: OPTIONS });
      if (path === '/me/profile' && method === 'GET') return mine();
      if (me.suspended && !(path === '/me/profile/delete' || path === '/me/profile/skin/delete' || (path === '/me/profile' && body.published === false))) return fail(403, 'Your account is suspended.');
      if (method === 'GET' && path.split('?')[0] === '/staff/profiles/reports') {
        if (!window.CinnabarMarket.atLeast(me, 'moderator')) return fail(403, 'Staff only.');
        return reports(me, new URLSearchParams(path.split('?')[1]).get('after'));
      }
      if (method !== 'POST') return NONE;
      if (path === '/me/profile/skin') {
        try { window.CinnabarCosmeticViewer.validateSkin(body.bytes); }
        catch (error) { return fail(400, error.message); }
        state.skins ||= {};
        state.skins[me.id] = { bytes: Array.from(body.bytes), slim: body.slim === true };
        return mine();
      }
      if (path === '/me/profile/skin/delete') {
        delete state.skins?.[me.id];
        return mine();
      }
      if (report) {
        const profile = find(report[1]);
        if (!profile) return NONE;
        if (profile.id === me.id) return fail(409, 'This is your own profile.');
        if (!['impersonation', 'abusive', 'spam', 'other'].includes(body.reason)) return fail(400, 'Choose a reason.');
        if (typeof body.details === 'string' && !body.details.isWellFormed()) return fail(400, 'Invalid text.');
        const details = [...(body.details || '').trim()].slice(0, 1000).join('');
        if (state.reports.some(r => r.reporter === me.id && r.account_id === profile.id && !r.erase && r.status === 'open' &&
          r.handle === profile.handle && r.bio === profile.bio && r.reason === body.reason && r.details === details)) return ok({ received: true });
        if (state.reports.filter(r => r.reporter === me.id && r.at > now() - 86400000).length >= 10) return fail(429, 'Try again tomorrow.');
        state.sequence = (state.sequence ?? state.reports.length) + 1;
        state.reports.unshift({ id: state.sequence, account_id: profile.id, handle: profile.handle, bio: profile.bio, reason: body.reason,
          details, reporter: me.id, at: now(), status: 'open', resolution: '' });
        return ok({ received: true });
      }
      if (path === '/me/profile' || path === '/me/profile/delete') {
        const edits = state.edits ||= {};
        edits[me.id] = (edits[me.id] || []).filter(at => at > now() - 600000);
        if (edits[me.id].length >= 20) return fail(429, 'Too many changes. Try again in ten minutes.');
        edits[me.id].push(now());
      }
      if (path === '/me/profile') {
        if (body.published && !me.username) return fail(409, 'Choose a username before publishing.');
        const { published, banner, color, visible, showcase } = body, bio = typeof body.bio === 'string' ? body.bio.trim() : null;
        const unsafe = /[\p{Cc}\p{Zl}\p{Zp}\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]|[\u{e0000}-\u{e007f}]|\p{M}{5,}/u;
        const ink = /[^\p{Cc}\p{Cf}\p{Z}\p{M}\p{Default_Ignorable_Code_Point}\u2800]/u;
        if (bio === null || !bio.isWellFormed() || unsafe.test(bio) || (bio && !ink.test(bio))) return fail(400, 'Keep your bio to one line of ordinary text.');
        if ([...bio].length > OPTIONS.bio_max) return fail(400, 'Keep your bio to ' + OPTIONS.bio_max + ' characters.');
        if (typeof published !== 'boolean' || !OPTIONS.banners.includes(banner) || !OPTIONS.colors.includes(color) ||
          Object.keys(body).length !== 6 || !Array.isArray(visible) || new Set(visible).size !== visible.length || !visible.every(s => OPTIONS.sections.includes(s)) || !Array.isArray(showcase) ||
          new Set(showcase).size !== showcase.length || showcase.length > OPTIONS.showcase_max || !showcase.every(id => WEARABLE.includes(id))) return fail(400, 'Check your profile choices.');
        state.profiles[me.id] = { published, bio, banner, color, visible, showcase };
        return mine();
      }
      if (path === '/me/profile/username') {
        const result = await api.request('POST', path, body);
        if (result.status !== 200) return result;
        me = result.body.account;
        return mine();
      }
      if (path === '/me/profile/delete') {
        delete state.profiles[me.id];
        delete state.skins?.[me.id];
        if (!me.suspended) {
          state.reports = state.reports.filter(r => r.account_id !== me.id || r.status === 'open');
          for (const r of state.reports) if (r.account_id === me.id) r.erase = true;
        }
        return mine();
      }
      if (!window.CinnabarMarket.atLeast(me, 'moderator')) return fail(403, 'Staff only.');
      const resolve = /^\/staff\/profiles\/reports\/(\d{1,12})\/resolve$/.exec(path);
      if (!resolve && path !== '/staff/profiles/hide') return fail(404, 'Not found.');
      if (!resolve && !api.recentSignIn()) return fail(401, 'For safety, sign out and sign in again before hiding or restoring profiles.');
      const raw = resolve ? body.note : body.reason;
      const note = typeof raw === 'string' ? [...raw.trim()].slice(0, 500).join('') : '';
      if (!note) return fail(400, resolve ? 'Write what you found.' : 'Note why, for the audit log.');
      if (!note.isWellFormed() || (body.player_reason && !body.player_reason.isWellFormed())) return fail(422, 'Invalid text.');
      if (resolve) {
        const r = state.reports.find(item => item.id === Number(resolve[1]));
        if (!r) return fail(404, 'No such report.');
        if (r.account_id === me.id) return fail(403, 'You can’t resolve reports about yourself.');
        if (r.status !== 'open') return fail(409, 'This report is already resolved.');
        Object.assign(r, { status: 'resolved', resolution: note, resolved_at: now() });
        api.logProfile('resolved profile report', r.account_id, note);
        if (r.erase) state.reports = state.reports.filter(item => item !== r);
        return ok({ id: r.id, status: r.status });
      }
      const target = previewAccount(body.id);
      if (!target) return fail(404, 'No such player.');
      if (me.id === body.id || (window.CinnabarMarket.atLeast(target, 'admin') && me.role !== 'owner')) return fail(403, 'You can’t moderate this profile.');
      if (typeof body.hidden !== 'boolean') return fail(422, 'Supply hidden as true or false.');
      if (!body.hidden && !window.CinnabarMarket.atLeast(me, 'admin')) return fail(403, 'Only admins can restore a hidden profile.');
      if (body.hidden) state.hidden[body.id] = { message: [...(body.player_reason || '').trim()].slice(0, 500).join('') };
      else delete state.hidden[body.id];
      api.logProfile(body.hidden ? 'hid profile' : 'restored profile', body.id, note);
      return ok({ hidden: body.hidden });
    }

    return { ...api, reset() { api.reset(); state = seed(); save(); }, request: async (method, path, body) => {
      if (!/^\/(?:me\/profile|profiles|staff\/profiles)(?:\/|$)/.test(path)) return api.request(method, path, body);
      const result = await answer(method, path, body || {});
      if (method === 'POST') save();
      return result;
    } };
  }

  window.CinnabarProfileMock = { withProfiles };
})();
