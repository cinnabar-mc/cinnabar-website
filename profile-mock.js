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
    let state;
    try { state = JSON.parse(storage.getItem(KEY)); } catch (_) { state = null; }
    state ||= { profiles: { 2535400000000102: { handle: 'BlockSmith42', published: true, bio: 'Building small mods and large castles.', banner: 'crystals',
      color: 'amber', showcase: WEARABLE.slice(1, 5), visible: OPTIONS.sections } }, reports: [], hidden: {} };
    const save = () => { try { storage.setItem(KEY, JSON.stringify(state)); } catch (_) { /* this page only */ } };

    /** What everyone sees, or null. */
    function shown(id) {
      const p = state.profiles[id];
      if (!p?.published || state.hidden[id]) return null;
      const on = section => p.visible.includes(section);
      return { id, handle: p.handle, bio: p.bio, banner: p.banner, color: p.color, ...(on('member_since') ? { member_since: '2026-08-14' } : {}),
        ...(on('badges') ? { badges: badges(id) } : {}), ...(on('character') ? { character: { head: WEARABLE[1], back: WEARABLE[3] } } : {}),
        ...(on('showcase') ? { showcase: p.showcase } : {}) };
    }
    const badges = id => id === '2535400000000102' ? ['verified_creator', 'early_adopter'] : ['early_adopter'];

    async function answer(method, path, body) {
      const read = /^\/profiles\/(\w+)$/.exec(path), report = /^\/profiles\/(\w+)\/reports$/.exec(path);
      const find = handle => Object.keys(state.profiles).map(shown).find(profile => profile?.handle.toLowerCase() === handle.toLowerCase());
      if (read && method === 'GET') { const profile = find(read[1]); return profile ? ok(profile) : NONE; }
      const me = (await api.request('GET', '/me')).body.account;
      if (!me) return fail(401, 'Sign in to Cinnabar first.');
      const mine = () => ok({ handle: me.username, handle_allowed: true, handle_change_at: null, saved: !!state.profiles[me.id],
        profile: state.profiles[me.id] || NEW_PROFILE, public: shown(me.id), hidden_reason: state.hidden[me.id] || null, xbox_linked: !!me.xbox,
        badges: badges(me.id), wearable: WEARABLE, options: OPTIONS });
      if (report) {
        const profile = find(report[1]);
        if (!profile) return NONE;
        if (profile.id === me.id) return fail(409, 'This is your own profile.');
        state.reports.unshift({ id: state.reports.length + 1, account_id: profile.id, handle: profile.handle, bio: profile.bio, reason: body.reason,
          details: body.details || '', reporter_name: me.username || 'Cinnabar player', at: Date.now(), status: 'open', resolution: '' });
        return ok({ received: true });
      }
      if (path === '/me/profile' && method === 'GET') return mine();
      if (path === '/me/profile') {
        if (body.published && !me.username) return fail(409, 'Choose a username before publishing.');
        state.profiles[me.id] = { ...body, handle: me.username };
        return mine();
      }
      if (path === '/me/profile/username') {
        if (me.username) return fail(409, 'The preview can’t change a sample account’s username.');
        const result = await api.request('POST', '/me/username', body);
        if (result.status !== 200) return result;
        me.username = result.body.account.username;
        return mine();
      }
      if (path === '/me/profile/delete') { delete state.profiles[me.id]; return mine(); }
      if (!window.CinnabarMarket.atLeast(me, 'moderator')) return fail(403, 'Staff only.');
      if (path === '/staff/profiles/reports') return ok(state.reports.map(item => ({ ...item, hidden: !!state.hidden[item.account_id] })));
      const resolve = /^\/staff\/profiles\/reports\/(\d+)\/resolve$/.exec(path);
      if (!String(body.note || body.reason || '').trim()) return fail(400, 'Note why, for the audit log.');
      if (resolve) { Object.assign(state.reports.find(item => item.id === Number(resolve[1])), { status: 'resolved', resolution: body.note }); return ok({}); }
      if (path === '/staff/profiles/hide') {
        if (!body.hidden && !window.CinnabarMarket.atLeast(me, 'admin')) return fail(403, 'Only admins can restore a hidden profile.');
        if (body.hidden) state.hidden[body.id] = body.reason; else delete state.hidden[body.id];
        return ok({ hidden: body.hidden });
      }
      return fail(404, 'Not found.');
    }

    return { ...api, request: async (method, path, body) => {
      if (!/^\/(?:me\/profile|profiles|staff\/profiles)(?:\/|$)/.test(path)) return api.request(method, path, body);
      const result = await answer(method, path, body || {});
      save();
      return result;
    } };
  }

  window.CinnabarProfileMock = { withProfiles };
})();
