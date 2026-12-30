/** Benchmark results: reads the API's index, compares clients and renders /benchmarks/, at build time and in the browser. */
(function () {
  "use strict";
  const REPOSITORY = "https://github.com/cinnabar-mc/client-benchmarks";
  /** The commit whose `demo` and `reduce` commands produced the sample. */
  const SAMPLE_COMMIT = "1ecd5c0eaae0c75869df6f27b996cd89cfb24603";
  const CLIENTS = {cinnabar: "Cinnabar", retail: "Retail Bedrock", perlin: "Perlin"};
  /** Each system has one frame-timing tool, and the API rejects a run made with another. */
  const SYSTEMS = {windows: ["Windows", "PresentMon"], macos: ["macOS", "Metal HUD"], linux: ["Linux", "MangoHud"]};
  const CHIPS = {ryzen5_3600: "Ryzen 5 3600", radeon_rx570: "Radeon RX 570", apple_m1: "Apple M1", apple_m2: "Apple M2",
    apple_m3: "Apple M3", apple_m4: "Apple M4", other: "Other"};
  /** What the API requires of every verified run. The index leaves these out because they cannot vary. */
  const PROFILES = {"competitive-1080p-v1": ["1080p", "1920 × 1080"], "competitive-1440p-v1": ["1440p", "2560 × 1440"]};
  const SUITE = {version: "1.26.70", server: "5713269f69409b988ee4284addf908ae8dc11448"};
  /** Every scene in the suite, in suite order: name, render distance in chunks and what it shows. */
  const SCENES = {
    vista_12: ["Valley view", 12, "Looking out over a valley and its skyline."],
    vista_32: ["Valley view, 32 chunks", 32, "The same view with more terrain loaded."],
    vista_96_full: ["Valley view, full detail", 96, "The same view with every distant block drawn."],
    vista_96_lod: ["Valley view, simplified terrain", 96, "The same view with simpler distant terrain allowed."],
    fly_32: ["Chunk flight, 32 chunks", 32, "Flying over terrain that has not loaded yet."],
    fly_64: ["Chunk flight, 64 chunks", 64, "Flying over terrain that has not loaded yet."],
    fly_96: ["Chunk flight, 96 chunks", 96, "Flying over terrain that has not loaded yet."],
    mobs_500: ["500 mobs", 12, "500 armored humanoids swinging within 48 blocks."],
    armor_200: ["200 armored players", 12, "200 skins with armor and name tags, swinging within 48 blocks."],
    items_1024: ["1,024 dropped items", 12, "A field of separate dropped items within 48 blocks."],
    particles_4000: ["4,000 particles", 12, "4,000 particles kept in view."],
    particles_8000: ["8,000 particles", 12, "8,000 particles kept in view."],
    tnt_1024: ["1,024 TNT", 12, "A block of 1,024 TNT going off within 48 blocks."],
    light_redstone: ["Redstone lamps", 12, "256 lamps switching five times a second."],
    overdraw: ["Stained glass", 12, "16 layers of stained glass with water and leaves."],
    hud_ui: ["HUD and inventory", 12, "Sidebar, chat and boss bars, with the inventory opening every five seconds."],
    cold_join: ["First join", 12, "From connecting to the first playable frame, with empty caches."],
    warm_join: ["Rejoin", 12, "From reconnecting to the first playable frame, with caches kept."],
    block_entities: ["Chests, signs and banners", 12, "A walk past a gallery of chests, signs and banners."],
    cave_surface: ["Cave to daylight", 12, "A climb from a lit cave into daylight."],
    forest_water: ["Forest and lake", 12, "Over the canopy and across a clear lake."],
    dense_base: ["Storage base", 12, "A pan across a storage hall and farms."],
  };
  const SPEEDS = [32, 64, 128, 256];
  /** Every measurement: its name, unit and decimals, and whether a lower value is better. */
  const METRICS = {
    fps: {title: "Average FPS", unit: "FPS", digits: 1},
    low: {title: "1% low FPS", unit: "FPS", digits: 1},
    median: {title: "Median frame", unit: "ms", digits: 2, lower: true},
    p99: {title: "p99 frame", unit: "ms", digits: 2, lower: true},
    top: {title: "Top speed", unit: "blocks/s", digits: 0},
    columns: {title: "Chunk columns shown", unit: "per second", digits: 0},
  };
  const direction = key => METRICS[key].lower ? "Lower is better" : "Higher is better";
  const isFlight = id => id.startsWith("fly_");
  const isJoin = id => id.endsWith("_join");
  const isSimplified = id => id === "vista_96_lod";
  /** Scenes whose numbers do not say which client is better. */
  const isUnranked = id => isSimplified(id) || isJoin(id);
  const STATUS = {
    verified: ["Verified", "Passed every check on settings, drawn objects and timing, and its publisher approved it for comparison."],
    sample: ["Sample", "Made-up numbers that show how a result looks."],
    withheld: ["Withheld", "Published, but held back from comparison. The speeds are in the run file."],
    failed: ["Failed", "The run broke a rule, or chunks did not load in time."],
    inconclusive: ["Inconclusive", "The server was too slow to test this speed, or a slower speed did not pass."],
    absent: ["Not run", "Nobody has measured this on this PC."],
  };
  /** Pixel marks on a 10px grid. Each status has its own shape, so it never depends on colour. */
  const MARKS = {
    verified: "M0 4h2v4H0zM2 6h2v4H2zM4 4h2v4H4zM6 2h2v4H6zM8 0h2v4H8z",
    sustained: "M0 4h2v4H0zM2 6h2v4H2zM4 4h2v4H4zM6 2h2v4H6zM8 0h2v4H8z",
    sample: "M0 0h2v2H0zM4 0h2v2H4zM8 0h2v2H8zM0 4h2v2H0zM8 4h2v2H8zM0 8h2v2H0zM4 8h2v2H4zM8 8h2v2H8z",
    withheld: "M2 0h2v10H2zM6 0h2v10H6z",
    failed: "M0 0h2v2H0zM8 0h2v2H8zM2 2h2v2H2zM6 2h2v2H6zM4 4h2v2H4zM2 6h2v2H2zM6 6h2v2H6zM0 8h2v2H0zM8 8h2v2H8z",
    absent: "M0 4h10v2H0z",
    inconclusive: "M2 0h6v2H2zM0 2h2v2H0zM8 2h2v2H8zM6 4h2v2H6zM4 6h2v1H4zM4 8h2v2H4z",
  };

  /* ---------- Reading ---------- */

  /** Stops reading a value that does not match the API's documented shape. */
  function need(condition, what) {
    if (!condition) throw new TypeError("Unreadable benchmark data: " + what);
  }
  function known(table, key, what) {
    need(typeof key === "string" && Object.hasOwn(table, key), what);
    return key;
  }
  function number(value, max, what) {
    need(typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max, what);
    return value;
  }
  function match(value, pattern, what) {
    need(typeof value === "string" && pattern.test(value), what);
    return value;
  }
  function date(value, what) {
    need(typeof value === "string" && Number.isFinite(Date.parse(value)), what);
    return new Date(value).toISOString();
  }
  function list(value, what) {
    need(Array.isArray(value), what);
    return value;
  }
  const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
  /** Lists clients in the page's order, whatever order they ran in. */
  function readClients(value) {
    const clients = list(value, "clients").map(client => known(CLIENTS, client, "client"));
    need(clients.length > 0, "clients");
    return Object.keys(CLIENTS).filter(client => clients.includes(client));
  }
  /** The facts that tie a result to one published run. */
  function readReference(value) {
    return {id: match(value.runId, ID, "runId"), recorded: date(value.recordedAt, "recordedAt"), commit: match(value.commit, /^[0-9a-f]{40}$/, "commit"),
      driver: match(value.driver, /^[0-9][A-Za-z0-9._+-]{0,63}$/, "driver"), digest: match(value.sha256, /^[0-9a-f]{64}$/, "sha256")};
  }
  function readHardware(value) {
    need(value && typeof value === "object", "hardware");
    return {system: known(SYSTEMS, value.os, "os"), cpu: known(CHIPS, value.cpu, "cpu"), gpu: known(CHIPS, value.gpu, "gpu"),
      memory: number(value.ram_gib, 4096, "ram_gib"), refresh: number(value.refresh_hz, 2000, "refresh_hz")};
  }
  function readMetrics(value) {
    need(value && typeof value === "object", "metrics");
    return {fps: number(value.avg_fps, 1e6, "avg_fps"), low: number(value.low_1_fps, 1e6, "low_1_fps"),
      median: number(value.median_ms, 36e5, "median_ms"), p99: number(value.p99_ms, 36e5, "p99_ms")};
  }

  const MIRRORED = {win: "loss", tie: "tie", loss: "win"};
  /** Reads each client's published FPS verdict against each other client, and Cinnabar's speedup over them. */
  function readPairs(pairs) {
    const verdicts = {}, leads = {};
    for (const {left, right, result} of pairs) {
      known(CLIENTS, left, "pair"); known(CLIENTS, right, "pair");
      need(left !== right, "pair");
      const {left_median_fps: a, right_median_fps: b} = result, verdict = known(MIRRORED, result.verdict, "pair");
      need(number(a, 1e6, "left_median_fps") > 0 && number(b, 1e6, "right_median_fps") > 0, "pair");
      for (const [one, other, outcome, ratio] of [[left, right, verdict, a / b], [right, left, MIRRORED[verdict], b / a]]) {
        verdicts[one] = {...verdicts[one], [other]: outcome};
        if (one === "cinnabar") leads[other] = {ratio, verdict: outcome};
      }
    }
    return {verdicts, leads};
  }

  /** Reads one client's chunk-flight speeds and says why each one did not count. */
  function readFlight(ladder) {
    need(ladder, "flight");
    const steps = SPEEDS.map(speed => {
      const step = list(ladder.steps, "steps").find(entry => entry.speed_bps === speed);
      need(step, "flight speed " + speed);
      const loaded = number(step.min_complete_bp, 1e4, "min_complete_bp") / 100, wait = number(step.p99_visible_ms, 2 ** 32, "p99_visible_ms");
      const [status, reason] = step.sustainable === true ? ["sustained", ""]
        : step.server_limited ? ["inconclusive", "The server was too slow to tell."]
        : loaded < 99 || wait > 1000 ? ["failed", `Needs ${[loaded < 99 ? "99% loaded" : "", wait > 1000 ? "≤1,000 ms" : ""].filter(Boolean).join(" and ")}.`]
        : ["inconclusive", "A slower speed did not pass."];
      return {speed, loaded, wait, status, reason};
    });
    const top = ladder.max_sustainable_bps;
    need(top === null || SPEEDS.includes(top), "max_sustainable_bps");
    return {top, steps};
  }

  /** Reads one scene's newest verified result and its history, oldest first. Only the built-in sample has no run behind it. */
  function readSeries(value, sample) {
    const id = known(SCENES, value.scene, "scene"), clients = readClients(value.clients), {latest} = value;
    need(latest && typeof latest === "object", "latest");
    const lod = list(latest.lod, "lod"), summaries = [...list(latest.pooled, "pooled"), ...lod.map(entry => entry.summary)];
    const series = {id, profile: known(PROFILES, value.profile, "profile"), status: sample ? "sample" : "verified", clients,
      run: sample ? null : readReference(latest), results: {}, ...readPairs(list(latest.pairs, "pairs"))};
    for (const client of clients) {
      if (isFlight(id)) {
        series.results[client] = readFlight(list(latest.flights, "flights").find(entry => entry.client === client));
        continue;
      }
      const summary = summaries.find(entry => entry.client === client), simplified = lod.find(entry => entry.summary.client === client);
      need(summary && Boolean(simplified) === isSimplified(id), "summary");
      series.results[client] = {...readMetrics(summary.metrics),
        ...(simplified ? {difference: number(simplified.worst_image_diff_bp, 1e4, "worst_image_diff_bp") / 100} : {})};
    }
    series.history = list(value.history, "history").map(point => ({...readReference(point), values: Object.fromEntries(list(point.samples, "samples").map(entry =>
      [known(CLIENTS, entry.client, "client"), isFlight(id)
        ? {top: entry.max_sustainable_bps === null ? null : number(entry.max_sustainable_bps, 1e4, "max_sustainable_bps"),
          columns: entry.visible_columns_per_sec === null ? null : number(entry.visible_columns_per_sec, 1e9, "visible_columns_per_sec")}
        : {fps: number(entry.avg_fps, 1e6, "avg_fps"), low: number(entry.low_1_fps, 1e6, "low_1_fps"), p99: number(entry.p99_ms, 36e5, "p99_ms")}]))}))
      // The API lists the newest first and breaks ties by descending run ID. This is that order, reversed.
      .sort((a, b) => a.recorded === b.recorded ? (a.id < b.id ? -1 : 1) : a.recorded < b.recorded ? -1 : 1);
    return series;
  }

  /** Reads one publication, which carries no speeds: those are in its file. */
  function readRun(value) {
    need(value && typeof value === "object" && ["verified", "withheld", "failed"].includes(value.status), "status");
    return {...readReference(value), rig: match(value.rigId, ID, "rigId"), hardware: readHardware(value.hardware), status: value.status,
      profile: known(PROFILES, value.profile, "profile"), clients: readClients(value.clients), scenes: list(value.scenes, "scenes").map(id => known(SCENES, id, "scene"))};
  }

  /** Reads `GET /v1/benchmarks`. An entry this page cannot read is counted, never shown or silently dropped. */
  function readIndex(body, {sample = false} = {}) {
    need(body && typeof body === "object", "index");
    const published = list(body.rigs, "rigs").length + list(body.runs, "runs").length > 0;
    // Only an index with nothing in it may lack a time. Results without one cannot say how fresh they are.
    const updated = body.updatedAt === null && (sample || !published) ? null : date(body.updatedAt, "updatedAt"), rigs = new Map(), runs = [];
    let skipped = 0;
    const attempt = read => { try { return read(); } catch (_) { skipped += 1; return null; } };
    const rigOf = (id, hardware) => {
      const key = [id, ...Object.values(hardware)].join(".");
      if (!rigs.has(key)) rigs.set(key, {id, hardware, series: [], runs: []});
      return rigs.get(key);
    };
    for (const value of list(body.rigs, "rigs")) {
      const rig = attempt(() => rigOf(match(value.rigId, ID, "rigId"), readHardware(value.hardware)));
      if (rig) for (const entry of Array.isArray(value.series) ? value.series : [null]) {
        const series = attempt(() => readSeries(entry, sample));
        if (series) rig.series.push(series);
      }
    }
    for (const value of list(body.runs, "runs")) {
      const run = attempt(() => readRun(value));
      if (run) { runs.push(run); rigOf(run.rig, run.hardware).runs.push(run); }
    }
    const found = [...rigs.values()].filter(rig => rig.series.length || rig.runs.length);
    need(found.length || !skipped, "every entry");
    return {sample, updated, skipped, runs, rigs: found};
  }

  /* ---------- Choosing ---------- */

  const newest = rig => [...rig.runs, ...rig.series.flatMap(series => series.run || [])].map(run => run.recorded).sort().at(-1) || "";
  /** Names each PC. PCs with results come first, newest first, and the two reference PCs stay listed until somebody measures them. */
  function listRigs(index) {
    const rigs = [...index.rigs].sort((a, b) => (b.series.length > 0) - (a.series.length > 0) || newest(b).localeCompare(newest(a)))
      .map(rig => ({...rig, name: rig.hardware.gpu === "other" ? "Other GPU" : CHIPS[rig.hardware.gpu], detail: SYSTEMS[rig.hardware.system][0]}));
    for (const rig of rigs) {
      rig.key = rigs.some(other => other !== rig && other.id === rig.id) ? [rig.id, ...Object.values(rig.hardware)].join(".") : rig.id;
      // PCs with the same GPU are told apart by the name their publisher gave them, or by the rest of their hardware if they share that too.
      const {system, cpu, memory, refresh} = rig.hardware;
      rig.tag = !rigs.some(other => other !== rig && other.name === rig.name) ? ""
        : rig.key === rig.id ? rig.id : `${rig.id}, ${SYSTEMS[system][0]}, ${CHIPS[cpu]}, ${memory} GiB, ${refresh} Hz`;
    }
    // A colon cannot appear in a published name, so these never collide with one.
    const placeholder = (key, name, detail) => ({key: "placeholder:" + key, name, detail, hardware: null, series: [], runs: []});
    return [...rigs, ...(rigs.some(rig => rig.hardware.gpu === "radeon_rx570") ? [] : [placeholder("windows", "Radeon RX 570", "Windows")]),
      ...(rigs.some(rig => rig.hardware.system === "macos") ? [] : [placeholder("macos", "Mac mini", "macOS")])];
  }

  /** Resolves a requested PC, resolution, distance and scene to ones that exist together. */
  function select(index, wanted = {}) {
    const rigs = listRigs(index), rig = rigs.find(entry => entry.key === wanted.rig) || rigs[0];
    const profiles = Object.keys(PROFILES).filter(id => [...rig.series, ...rig.runs].some(entry => entry.profile === id));
    const profile = profiles.find(id => PROFILES[id][0] === wanted.resolution) || profiles.find(id => rig.series.some(series => series.profile === id)) || profiles[0] || null;
    const order = Object.keys(SCENES), all = rig.series.filter(series => series.profile === profile).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id) || b.clients.length - a.clients.length);
    for (const series of all) {
      // The same scene can have results for different sets of clients, which never mix.
      const twin = all.find(other => other.id === series.id) !== series;
      Object.assign(series, {key: twin ? `${series.id}.${series.clients.join("-")}` : series.id,
        name: SCENES[series.id][0] + (twin ? ` (${series.clients.map(client => CLIENTS[client]).join(", ")})` : "")});
    }
    /** Scenes with published runs but nothing verified to compare. */
    const attempts = order.filter(id => !all.some(series => series.id === id))
      .flatMap(id => { const run = rig.runs.find(entry => entry.profile === profile && entry.status !== "verified" && entry.scenes.includes(id)); return run ? [{id, run}] : []; });
    const distances = [...new Set([...all, ...attempts].map(entry => SCENES[entry.id][1]))].sort((a, b) => a - b);
    const distance = distances.map(String).includes(String(wanted.distance)) ? String(wanted.distance) : "all";
    const within = entry => distance === "all" || String(SCENES[entry.id][1]) === distance;
    const scenes = all.filter(series => !isFlight(series.id) && within(series)), flights = all.filter(series => isFlight(series.id) && within(series));
    const scene = scenes.find(series => series.key === wanted.scene) || scenes[0] || null;
    // The headline's flight should be of exactly the clients beside it, or else of as many as possible, before a longer distance counts.
    const same = series => scene && series.clients.join() === scene.clients.join() ? 1 : 0, covers = series => scene ? scene.clients.filter(client => series.clients.includes(client)).length : 0;
    const flight = [...flights].sort((a, b) => same(b) - same(a) || covers(b) - covers(a) || SCENES[b.id][1] - SCENES[a.id][1])[0] || null;
    return {index, rigs, rig, profiles, profile, distances, distance, scenes, scene, flight, attempts: attempts.filter(within), flights,
      missing: order.filter(id => rig.hardware && !all.some(series => series.id === id) && !attempts.some(entry => entry.id === id) && within({id}))};
  }

  /** The clients with the best value of one measurement, whoever they are. Equal values share it as they are shown, and average
      FPS follows the published verdicts, which know when a gap is too small to count. An unranked scene has no best. */
  function best(series, key, clients = series.clients, value = client => series.results[client][key]) {
    if (isUnranked(series.id) || clients.length < 2) return [];
    const {digits, lower} = METRICS[key], measured = clients.filter(client => value(client) != null);
    // The figure on screen decides, so nobody is ranked by a digit that readers cannot see.
    const score = client => Number(fixed(value(client), digits, false)) * (lower ? -1 : 1);
    const verdict = (one, other) => key === "fps" && series.verdicts[one] ? series.verdicts[one][other] : undefined;
    const beats = (one, other) => verdict(one, other) ? verdict(one, other) === "win" : score(one) > score(other);
    return measured.filter(client => !measured.some(other => other !== client && beats(other, client)));
  }

  /* ---------- Rendering ---------- */

  const escapes = {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"};
  const esc = value => String(value).replace(/[&<>"']/g, character => escapes[character]);
  /** The one way this page rounds a number, with or without commas between thousands. */
  const fixed = (value, digits, useGrouping = true) => value.toLocaleString("en-US", {minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping});
  /** A share to one decimal, or two where rounding would seem to reach the 99% a flight needs, or all of it. */
  const percent = value => fixed(value, value !== 100 && (Math.abs(value - 99) < .095 || value > 99.9) ? 2 : 1);
  const NONE = '<span class="none" aria-hidden="true">--</span>';
  const external = (href, label) => `<a href="${esc(href)}">${esc(label)}</a>`;

  function pill(status, label) {
    return `<span class="pill" data-status="${status}"><svg viewBox="0 0 10 10" aria-hidden="true"><path fill-rule="evenodd" d="${MARKS[status]}"/></svg>${esc(label || STATUS[status][0])}</span>`;
  }
  /** Says in words how Cinnabar did against one other client. */
  function outcome(client, lead) {
    const name = CLIENTS[client];
    if (lead.verdict === "tie") return `Cinnabar and ${name} tie`;
    return lead.verdict === "win" ? `Cinnabar is ${fixed(lead.ratio, 2)}× as fast as ${name}` : `${name} is ${fixed(1 / lead.ratio, 2)}× as fast as Cinnabar`;
  }
  const SHORT = {win: "Faster", tie: "Tie", loss: "Slower"};
  const WORDS = {win: "Cinnabar faster", tie: "Tie", loss: "Cinnabar slower"};
  const leadsOf = series => Object.keys(CLIENTS).filter(client => series.leads[client]).map(client => [client, series.leads[client]]);
  const format = options => iso => new Intl.DateTimeFormat("en-GB", {...options, timeZone: "UTC"}).format(new Date(iso));
  const day = format({day: "numeric", month: "short", year: "numeric"}), minute = iso => format({hour: "2-digit", minute: "2-digit"})(iso) + " UTC";
  /** The one way this page writes a time, on one line or two. */
  const stamp = iso => `<time datetime="${iso}">${day(iso)}, <span>${minute(iso)}</span></time>`;
  const stacked = iso => `<time datetime="${iso}">${day(iso)}<small>${minute(iso)}</small></time>`;
  const commitLink = commit => external(`https://github.com/cinnabar-mc/cinnabar/commit/${commit}`, commit.slice(0, 10));
  const count = (value, one, many = one + "s") => `${value} ${value === 1 ? one : many}`;

  /** The clients a ranked scene should compare Cinnabar with but has no comparison for. */
  const unpaired = series => isUnranked(series.id) || !series.clients.includes("cinnabar") ? [] : series.clients.filter(client => client !== "cinnabar" && !series.leads[client]);

  /** Explains a scene's result in one line, including why it has no winner. */
  function verdict(series) {
    if (isSimplified(series.id)) {
      const differences = series.clients.map(client => `${CLIENTS[client]} ${fixed(series.results[client].difference, 2)}%`);
      return `Not ranked, because each client simplifies distant terrain in its own way. Image difference from full detail: ${differences.join(", ")}.`;
    }
    if (isJoin(series.id)) return "Not ranked, because joining is timed separately from frame rate.";
    if (!series.clients.includes("cinnabar")) return "No speedup, because Cinnabar did not run.";
    const missing = unpaired(series);
    return [...leadsOf(series).map(([client, lead]) => outcome(client, lead) + "."), ...(missing.length ? [`Comparison data unavailable for ${missing.map(client => CLIENTS[client]).join(" and ")}.`] : [])].join(" ");
  }

  function choices(name, label, options, chosen) {
    return `<div class="choice" role="group" aria-label="${esc(label)}"><p class="choice-label" aria-hidden="true">${esc(label)}</p><div class="keys">`
      + options.map(([value, title, note]) => `<button type="button" id="${name}-${esc(value)}" data-${name}="${esc(value)}" aria-pressed="${String(value) === String(chosen)}">`
        + `<span>${esc(title)}</span>${note ? `<small>${note}</small>` : ""}</button>`).join("") + "</div></div>";
  }
  function renderFilters(view) {
    const unmeasured = {waiting: "Not in the sample", ready: "No runs yet", failed: "Unavailable"}[view.answer];
    const note = rig => !rig.hardware ? unmeasured : `<span class="system">${esc(rig.detail)} · </span>${rig.tag ? `<span class="tag">${esc(rig.tag)}</span> · ` : ""}${view.index.sample ? "Sample" : rig.series.length ? count(rig.runs.length, "recent run") : "Not verified"}`;
    const filters = [choices("rig", "PC", view.rigs.map(rig => [rig.key, rig.name, note(rig)]), view.rig.key)];
    if (view.profiles.length > 1) filters.push(choices("resolution", "Resolution", view.profiles.map(id => [PROFILES[id][0], PROFILES[id][0]]), PROFILES[view.profile][0]));
    if (view.distances.length) filters.push(choices("distance", "Render distance", [["all", "All"], ...view.distances.map(value => [value, String(value)])], view.distance));
    if (view.scene) {
      filters.push(`<div class="choice"><label class="choice-label" for="scene-choice">Scene</label><div class="select"><select id="scene-choice">`
        + view.scenes.map(series => `<option value="${series.key}"${series === view.scene ? " selected" : ""}>${esc(series.name)}</option>`).join("")
        + "</select></div></div>");
    }
    return filters.join("");
  }

  /** Marks a value as the best or as beaten, with words for screen readers. Without a best, nothing is marked. */
  function mark(winners, client) {
    if (!winners.includes(client)) return {attribute: winners.length ? " data-beaten" : "", words: ""};
    return {attribute: " data-best", words: `<span class="visually-hidden">${winners.length > 1 ? ", tied for best" : ", best"}</span>`};
  }
  /** One measured value with a bar on a scale that starts at zero. */
  function measure(value, longest, key) {
    const {digits, unit} = METRICS[key];
    if (value === null || value === undefined) return `${NONE}<span class="visually-hidden">No result</span>`;
    return `<span class="value"><b>${fixed(value, digits)}</b><i>${unit}</i></span><span class="bar" aria-hidden="true"><span style="--share:${longest ? fixed(value / longest * 100, 2) : 0}%"></span></span>`;
  }
  const empty = (title, body, action = "") => `<div class="empty"><h2 id="headline-title" tabindex="-1">${esc(title)}</h2><p>${body}</p>${action}</div>`;
  /** The headline: every client on one scene, with the bars of each column sharing a scale. */
  function renderHeadline(view) {
    const {rig, scene, flight} = view;
    if (!rig.hardware) {
      const mac = rig.detail === "macOS";
      if (view.answer === "failed") return empty(`${mac ? "Mac" : rig.name} results unavailable`, "Live results did not load, so this page cannot tell whether anyone has measured this PC.", '<button type="button" class="box-key" id="benchmark-retry">Try again</button>');
      if (view.answer === "waiting") return empty(`No ${rig.name} numbers in the sample`, "Results from this PC show here once somebody publishes them.");
      return empty(`No ${rig.name} runs yet`, `Nobody has uploaded a run from ${mac ? "a Mac with Apple silicon" : "this PC"}. When somebody does, it shows here. You can <a href="#run">record one yourself</a>.`);
    }
    if (!rig.series.length) {
      return empty("No verified result yet", `This PC has ${count(rig.runs.length, "published run")}, but none was verified, so there is nothing to compare. <a href="#runs-title">See its runs and their files</a>.`);
    }
    if (!scene) {
      return empty("No frame-rate result at this distance", view.flights.length ? 'Only <a href="#flight-title">chunk flight</a> was measured here.' : 'The runs here were not verified. <a href="#scenes-title">See their status</a>.');
    }
    const longest = key => Math.max(0, ...scene.clients.map(client => scene.results[client][key]));
    // A flight can have clients that this table does not show, and those neither win nor set the scale.
    const flyers = flight ? flight.clients.filter(client => scene.clients.includes(client)) : [], top = Math.max(0, ...flyers.map(client => flight.results[client].top || 0));
    const named = clients => clients.map(client => CLIENTS[client]).join(" and ");
    const without = flight ? scene.clients.filter(client => !flight.clients.includes(client)) : [], extra = flight ? flight.clients.filter(client => !scene.clients.includes(client)) : [];
    const source = without.length ? `, from a run without ${named(without)}` : extra.length ? `, from a run that also had ${named(extra)}` : "";
    const measured = ["fps", "low", "median", "p99"];
    const columns = [...measured.map(key => [key, METRICS[key].title, direction(key)]), ["flight", "Chunk flight", flight ? `At ${SCENES[flight.id][1]} chunks${source}` : view.distance === "all" ? "Not measured" : `Not measured at ${view.distance} chunks`], ["speedup", "Speedup", "Median visit FPS"]];
    const winners = {...Object.fromEntries(measured.map(key => [key, best(scene, key)])), speedup: [],
      flight: flight && !isUnranked(scene.id) ? best(flight, "top", flyers) : []};
    const ranked = Object.keys(scene.leads).length > 0, none = `${NONE}<span class="visually-hidden">Not compared</span>`;
    const row = client => {
      const values = scene.results[client], lead = scene.leads[client], flown = flight && flight.results[client];
      if (!values) {
        return `<tr role="row" data-client="${client}" data-absent><th role="rowheader" scope="row">${CLIENTS[client]}</th><td role="cell" colspan="6" class="absent">${pill("absent")} ${view.index.sample ? `The sample has no ${CLIENTS[client]} numbers.` : `This run did not include ${CLIENTS[client]}.`}</td></tr>`;
      }
      const cells = [...measured.map(key => measure(values[key], longest(key), key)), flown && flown.top === null ? '<span class="word">None passed</span>' : measure(flown ? flown.top : null, top, "top"),
        ranked && client === "cinnabar" ? '<span class="word">Baseline</span>'
          : lead ? `<span class="value"><b>${fixed(lead.ratio, 2)}×</b></span><span class="word">${WORDS[lead.verdict]}</span>` : none];
      return `<tr role="row" data-client="${client}"><th role="rowheader" scope="row">${CLIENTS[client]}</th>`
        + cells.map((cell, index) => { const [name, label, note] = columns[index], {attribute, words} = mark(winners[name], client);
          return `<td role="cell" class="cell-${name}" data-label="${label}" data-note="${esc(note)}"${attribute}>${cell}${words}</td>`; }).join("") + "</tr>";
    };
    return `<div class="headline-head"><h2 id="headline-title" tabindex="-1">${esc(scene.name)}</h2>${pill(scene.status)}</div>`
      + `<p class="verdict">${esc(verdict(scene))}</p><p class="about">${esc(SCENES[scene.id][2])} Render distance ${SCENES[scene.id][1]}.</p>`
      + `<table class="scores" role="table" aria-labelledby="headline-title"><thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Client</th>`
      + columns.map(([, label, note]) => `<th role="columnheader" scope="col">${label}<small>${note}</small></th>`).join("")
      + `</tr></thead><tbody role="rowgroup">${Object.keys(CLIENTS).map(row).join("")}</tbody></table>`
      + (Object.values(winners).flat().length ? '<p class="best-key">Best value. Clients that tie share it.</p>' : "");
  }

  /** The top of a chart: the next tested speed for a flight, or a round number that leaves room above the largest value. */
  function ceiling(value, key) {
    if (key === "top") return SPEEDS.find(speed => speed >= Math.max(value, 64)) || value;
    const room = value * 1.08 || 1, power = 10 ** Math.floor(Math.log10(room));
    return [1, 1.2, 1.5, 2, 3, 4, 5, 6, 8, 10].map(step => step * power).find(step => step >= room);
  }
  /** One measurement over time: a line for each client from a zero baseline, a mark for each run and the newest value beside
      its name. Marks shrink from Retail Bedrock to Cinnabar, which is drawn last, so equal values still show every client. */
  function chart(series, key) {
    const {title, unit, digits} = METRICS[key], {history} = series, times = history.map(point => Date.parse(point.recorded)), [first, last] = [times[0], times.at(-1)];
    const value = (point, client) => point.values[client] ? point.values[client][key] : null;
    const top = ceiling(Math.max(...history.flatMap(point => series.clients.map(client => value(point, client) || 0))), key), round = amount => fixed(amount, amount % 1 ? 1 : 0);
    // Runs that share one moment are spread evenly, because time cannot separate them.
    const x = index => last === first ? index / (history.length - 1) * 100 : (times[index] - first) / (last - first) * 100, y = amount => 100 - amount / top * 100;
    const lines = ["retail", "perlin", "cinnabar"].filter(client => series.clients.includes(client)).map(client => {
      const points = history.map((point, index) => [index, value(point, client)]);
      // A run without a value breaks the line instead of drawing a zero.
      const path = points.map(([index, amount], at) => amount === null ? "" : `${at && points[at - 1][1] !== null ? "L" : "M"}${x(index).toFixed(2)} ${y(amount).toFixed(2)}`).join("");
      const dots = points.filter(([, amount]) => amount !== null).map(([index, amount]) => `<i data-client="${client}" title="${CLIENTS[client]}, ${day(history[index].recorded)}, ${minute(history[index].recorded)}: ${fixed(amount, digits)} ${unit}" style="--x:${x(index).toFixed(2)}%;--y:${y(amount).toFixed(2)}%"></i>`).join("");
      return [`<path data-client="${client}" d="${path}"/>`, dots];
    });
    const winners = best(series, key, series.clients, client => value(history.at(-1), client));
    const latest = client => { const amount = value(history.at(-1), client); return amount === null ? "None passed" : `<b>${fixed(amount, digits)}</b> ${unit}`; };
    return `<figure class="chart"><figcaption>${title}<small>${direction(key)}</small></figcaption><ul>${series.clients.map(client => { const {attribute, words} = mark(winners, client); return `<li${attribute}><i data-client="${client}" aria-hidden="true"></i>${CLIENTS[client]} <span>${latest(client)}</span>${words}</li>`; }).join("")}</ul>`
      + `<div class="plot" aria-hidden="true">${[top, top / 2, 0].map(amount => `<span class="scale">${round(amount)}</span>`).join("")}<div class="area"><svg viewBox="0 0 100 100" preserveAspectRatio="none">${lines.map(([line]) => line).join("")}</svg>${lines.map(([, dots]) => dots).join("")}</div>`
      + `<span class="date">${stacked(history[0].recorded)}</span><span class="date">${stacked(history.at(-1).recorded)}</span></div></figure>`;
  }
  /** Charts for a series with at least two verified runs, and the same numbers as a table. */
  function renderHistory(series, charts) {
    if (series.history.length < 2) return `<p class="intro">${count(series.history.length, "verified run")} so far. Charts appear after the second.</p>`;
    const rows = [...series.history].reverse().flatMap(point => series.clients.filter(client => point.values[client]).map(client =>
      `<tr role="row"><th role="rowheader" scope="row">${stacked(point.recorded)}</th><td role="cell" data-label="Client">${CLIENTS[client]}</td>`
      + charts.map(key => [key, METRICS[key]]).map(([key, {title, unit, digits}]) => `<td role="cell" class="number" data-label="${title}">${point.values[client][key] === null ? "None passed" : `<b>${fixed(point.values[client][key], digits)}</b> ${unit}`}</td>`).join("")
      + `<td role="cell" data-label="Commit"><code>${point.commit.slice(0, 10)}</code></td></tr>`));
    return `<div class="charts">${charts.map(key => chart(series, key)).join("")}</div>`
      + `<details class="more"><summary>Show the numbers</summary><table class="rows history" role="table" aria-label="${esc(series.name)} over time"><thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Recorded</th><th role="columnheader" scope="col">Client</th>`
      + charts.map(key => `<th role="columnheader" scope="col" class="number">${METRICS[key].title}</th>`).join("") + `<th role="columnheader" scope="col">Commit</th></tr></thead><tbody role="rowgroup">${rows.join("")}</tbody></table></details>`;
  }
  function renderTrend({index, scene}) {
    if (index.sample || !scene) return "";
    return `<h2 id="trends">Over time</h2><p class="intro">Verified runs of ${esc(scene.name)} on this PC, up to the last 30.</p>`
      + renderHistory(scene, ["fps", "low", "p99"]);
  }

  const heads = (labels) => labels.map(([label, className = ""]) => `<th role="columnheader" scope="col"${className ? ` class="${className}"` : ""}>${label}</th>`).join("");
  /** The scene table. A scene without a verified run still has a row that links to the run's file. */
  function renderScenes(view) {
    const {index, rig, scenes, scene: chosen, attempts, missing} = view;
    if (!scenes.length && !attempts.length) return "";
    const cell = (series, client) => {
      if (!series.results[client]) return {attribute: "", html: `${NONE}<span class="visually-hidden">Not run</span>`};
      const {attribute, words} = mark(best(series, "fps"), client), fps = fixed(series.results[client].fps, METRICS.fps.digits);
      return {attribute, html: words ? `<b>${fps}</b>${words}` : fps};
    };
    const row = (id, head, current, cells, comparison, status, className = "") => `<tr role="row"${className ? ` class="${className}"` : ""}${current ? ' aria-current="true"' : ""}><th role="rowheader" scope="row">${head}</th>`
      + `<td role="cell" class="number distance" data-label="Chunks">${SCENES[id][1]}</td>`
      + Object.keys(CLIENTS).map(client => { const {attribute, html} = cells(client); return `<td role="cell" class="number" data-label="${CLIENTS[client]}"${attribute}>${html}</td>`; }).join("")
      + `<td role="cell" class="compare" data-label="Cinnabar speedup">${comparison}</td><td role="cell" class="status" data-label="Status">${status}</td></tr>`;
    const evidence = run => `<a class="file-link" href="${esc(fileOf(view, run))}">Run file<span class="visually-hidden"> ${esc(run.id)}</span></a>`;
    const rows = [...scenes.map(series => row(series.id, `<button type="button" id="open-${series.key}" data-scene="${series.key}">${esc(series.name)}</button>`, series === chosen, client => cell(series, client),
      leadsOf(series).map(([client, lead]) => `<span class="lead-line"><b>${fixed(lead.ratio, 2)}×</b><span>vs ${CLIENTS[client]}</span><i>${SHORT[lead.verdict]}</i></span>`).join("") + unpaired(series).map(client => `<span class="lead-line"><b>--</b><span>vs ${CLIENTS[client]}</span><i>Unavailable</i></span>`).join("") || (isUnranked(series.id) ? "Not ranked" : "Not compared"), pill(series.status))),
    ...attempts.map(({id, run}) => row(id, `<span class="scene-name">${esc(SCENES[id][0])}</span>`, false, () => ({attribute: "", html: `${NONE}<span class="visually-hidden">Not compared</span>`}), "Not compared",
      `${pill(run.status)}<small>Speeds are in the <a href="${esc(fileOf(view, run))}">run file</a>.</small>`, "attempt"))].join("");
    // With nothing to compare, the table keeps only what there is to say.
    const bare = attempts.map(({id, run}) => `<tr role="row"><th role="rowheader" scope="row"><span class="scene-name">${esc(SCENES[id][0])}</span></th><td role="cell" class="status" data-label="Status">${pill(run.status)}</td>`
      + `<td role="cell" class="evidence-cell" data-label="Evidence">${evidence(run)}<small>Recorded ${stamp(run.recorded)}</small></td></tr>`).join("");
    const table = (className, labels, body) => `<table class="rows ${className}" role="table" aria-labelledby="scenes-title"><thead role="rowgroup"><tr role="row">${heads(labels)}</tr></thead><tbody role="rowgroup">${body}</tbody></table>`;
    return `<h2 id="scenes-title">Scene by scene</h2><p class="intro">${scenes.length ? "Average FPS over every visit, and Cinnabar’s speedup by median visit. A client wins only when each of its visits beats each of the other’s and its median lead is at least 3%. The best average is highlighted, and clients that tie share it." : "None of these runs was verified, so their speeds are not compared here."}</p>`
      + (scenes.length ? table("compared", [["Scene"], ["Chunks", "number"], ...Object.values(CLIENTS).map(name => [name, "number"]), ["Cinnabar speedup", "compare"], ["Status", "status"]], rows)
        : table("unverified", [["Scene"], ["Status", "status"], ["Evidence"]], bare))
      + (missing.length ? `<details class="more"><summary>${count(missing.length, "scene")} not run</summary><ul>${missing.map(id => `<li><b>${esc(SCENES[id][0])}</b><span>${esc(SCENES[id][2])}</span></li>`).join("")}</ul></details>` : "")
      + `<dl class="legend">${Object.entries(STATUS).filter(([key]) => key !== "inconclusive" && (key !== "sample" || index.sample)).map(([key, [, meaning]]) => `<div><dt>${pill(key)}</dt><dd>${esc(meaning)}</dd></div>`).join("")}</dl>`;
  }

  /** The chunk-flight speeds, each with the evidence that decided it. */
  function renderFlights(view) {
    if (!view.flights.length) return "";
    return `<h2 id="flight-title">Chunk flight</h2><p class="intro">How fast you can fly over new terrain before it stops loading in time. A speed counts when at least 99% of the view stays loaded and 99% of chunks appear within 1,000 ms. It is inconclusive when the server was too slow to tell.</p>`
      + view.flights.map(series => {
        const absent = Object.keys(CLIENTS).filter(client => !series.clients.includes(client)).map(client => CLIENTS[client]);
        const winners = best(series, "top");
        const tops = client => series.results[client].top ? `Up to ${series.results[client].top} blocks/s` : "None passed";
        return `<table class="rows ladder" role="table"><caption>Render distance ${SCENES[series.id][1]}${view.index.sample ? pill("sample") : ""}${absent.length ? `<span class="missing">${esc(absent.join(" and "))}: not run</span>` : ""}<span class="tops" aria-hidden="true">${series.clients.map(client => `<span${mark(winners, client).attribute}>${CLIENTS[client]}: <b>${tops(client).toLowerCase()}</b></span>`).join("")}</span></caption><thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Speed</th>`
          + series.clients.map(client => { const {attribute, words} = mark(winners, client); return `<th role="columnheader" scope="col"${attribute}>${CLIENTS[client]}<small>${tops(client)}</small>${words}</th>`; }).join("")
          + `</tr></thead><tbody role="rowgroup">${SPEEDS.map((speed, index) => `<tr role="row"><th role="rowheader" scope="row"><span class="speed"><b>${speed}</b> blocks/s</span></th>`
            + series.clients.map(client => {
              const step = series.results[client].steps[index];
              return `<td role="cell" data-label="${CLIENTS[client]}"><div class="step">${pill(step.status, step.status === "sustained" ? "Sustained" : "")}<span class="evidence"><span><b>${percent(step.loaded)}%</b> loaded</span><span><b>${fixed(step.wait, 0)}</b> ms</span></span>${step.reason ? `<small>${esc(step.reason)}</small>` : ""}</div></td>`;
            }).join("") + "</tr>").join("")}</tbody></table>`
          + (view.index.sample ? "" : renderHistory(series, ["top", "columns"]));
      }).join("");
  }

  /** The start of a file's SHA-256, with a key that copies all of it and reports in the given section. The note's ID adds to the
      front of the key's, because a run's own ID can end in anything. */
  const digest = (run, place) => `<span class="digest"><span class="digest-name">SHA-256</span><code>${run.digest.slice(0, 10)}…</code><button type="button" class="box-key" id="${place}-digest-${run.id}" data-digest="${run.digest}" data-status="${place}-status" aria-label="Copy the SHA-256 of ${esc(run.id)}">Copy</button></span><span class="digest-note" id="note-${place}-digest-${run.id}"></span>`;
  const fileOf = (view, run) => `${view.files}/${run.id}`;

  /** Every recent publication from this PC, whatever its outcome, with what is needed to check it. */
  function renderRuns(view) {
    const {runs} = view.rig, {recent} = view;
    if (!runs.length) return "";
    const row = run => `<tr role="row"><th role="rowheader" scope="row">${stacked(run.recorded)}</th>`
      + `<td role="cell" class="status" data-label="Status">${pill(run.status)}</td>`
      + `<td role="cell" class="scenes" data-label="Scenes">${esc(run.scenes.slice(0, 2).map(id => SCENES[id][0]).join(", "))}${run.scenes.length > 2 ? ` and ${run.scenes.length - 2} more` : ""}<small>${PROFILES[run.profile][0]} · ${run.clients.map(client => CLIENTS[client]).join(", ")}</small></td>`
      + `<td role="cell" class="commit" data-label="Commit">${commitLink(run.commit)}</td><td role="cell" class="driver" data-label="GPU driver"><span class="fact">${esc(run.driver)}</span></td>`
      + `<td role="cell" class="hash" data-label="SHA-256">${digest(run, "runs")}</td>`
      + `<td role="cell" class="file" data-label="File"><a href="${esc(fileOf(view, run))}">Run file<span class="visually-hidden"> ${esc(run.id)}</span></a></td></tr>`;
    const table = (part, label) => `<table class="rows runs" role="table" aria-label="${label}"><thead role="rowgroup"><tr role="row">${heads([["Recorded"], ["Status"], ["Scenes"], ["Commit"], ["GPU driver"], ["SHA-256"], ["File"]])}</tr></thead><tbody role="rowgroup">${part.map(row).join("")}</tbody></table>`;
    return `<h2 id="runs-title">Recent runs</h2><p class="intro">Everything recently published from this PC, including withheld and failed runs. Each file is JSON with every frame time, and you can check your copy against its SHA-256.</p>`
      + table(runs.slice(0, recent), "Recent runs") + (runs.length > recent ? `<details class="more"><summary>${count(runs.length - recent, "older run")}</summary>${table(runs.slice(recent), "Older runs")}</details>` : "")
      + '<p class="visually-hidden" id="runs-status" role="status"></p>';
  }

  /** How the chosen scene was measured. A fact that was not recorded says so. */
  function renderSetup(view) {
    const {rig: {hardware}, index: {sample}} = view, series = view.scene || view.flights[0];
    if (!series) return "";
    const unknown = '<span class="unknown">Not recorded</span>', {run} = series;
    const facts = [
      ["GPU", CHIPS[hardware.gpu]], ["GPU driver", run ? esc(run.driver) : unknown], ["CPU", CHIPS[hardware.cpu]], ["Memory", `${hardware.memory} GiB`],
      ["System", SYSTEMS[hardware.system][0]], ["Display", `${hardware.refresh} Hz`], ["Resolution", PROFILES[series.profile][1]], ["Field of view", "70°"],
      ["MSAA", "Off"], ["VSync", "Off"], ["Frame cap", "None"], ["Measured with", SYSTEMS[hardware.system][1]],
      ["Minecraft", SUITE.version], ["Server commit", external(`https://github.com/cinnabar-mc/axolotl-stack/commit/${SUITE.server}`, SUITE.server.slice(0, 10))],
      ["Cinnabar commit", run ? commitLink(run.commit) : unknown],
      ["Recorded", run ? stamp(run.recorded) : unknown],
    ];
    const source = sample
      ? `No game ran for the sample, so it has no driver, build or date. It comes from ${external(`${REPOSITORY}/blob/${SAMPLE_COMMIT}/examples/windows-rx570.synthetic.html`, "the example report")} in the benchmark’s repository.`
      : `The newest verified run of ${esc(series.name)}. Every client ran on the same PC with these settings, and an outside tool timed the frames.`;
    // Recent runs stop at 100, so an older result needs its own way to its file.
    const proof = run ? `<div class="proof"><a href="${esc(fileOf(view, run))}">Run file<span class="visually-hidden"> ${esc(run.id)}</span></a>${digest(run, "setup")}</div><p class="visually-hidden" id="setup-status" role="status"></p>` : "";
    return `<h2 id="setup-title">Test setup</h2><p class="intro">${source}</p>${proof}<dl class="facts">${facts.map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join("")}</dl>`;
  }

  /** The commands that install the tool and plan exactly what is on screen, with the same clients. */
  function command({scene, flights, attempts, profile}) {
    const series = scene || flights[0], {id, clients} = series || (attempts[0] ? {id: attempts[0].id, clients: attempts[0].run.clients} : {id: "vista_12", clients: Object.keys(CLIENTS)});
    return `cargo install --locked --git ${REPOSITORY} bench-cli\nclient-benchmarks plan --scenes ${id} --clients ${clients.join(",")}`
      + (profile && profile !== Object.keys(PROFILES)[0] ? ` --profile ${profile}` : "") + " --out input";
  }

  /** Renders every part of the page that depends on the results. `files` is the address run files are under, `recent` how many
      runs show before the drawer, and `answer` whether the API has yet to answer ("waiting"), did ("ready") or could not ("failed"). */
  function render(index, wanted, {files = "", recent = 5, answer = "waiting"} = {}) {
    const view = {...select(index, wanted), files, recent, answer};
    const parts = {filters: renderFilters(view), headline: renderHeadline(view), scenes: renderScenes(view), trend: renderTrend(view), flights: renderFlights(view),
      runs: renderRuns(view), setup: renderSetup(view)};
    const charted = view.scene && view.scene.history.length > 1;
    const jumps = [["headline", "Summary"], ["scenes", "Scenes"], ["trend", "Over time"], ["flights", "Flight"], ["runs", "Runs"], ["setup", "Setup"]].filter(([name]) => parts[name] && (name !== "trend" || charted));
    return {view, ...parts, jump: jumps.length < 2 ? "" : jumps.map(([name, label]) => `<a href="#${name === "trend" ? "trends" : `benchmark-${name}`}">${label}</a>`).join(""), command: esc(command(view))};
  }

  const api = {CLIENTS, SCENES, STATUS, SUITE, PROFILES, readIndex, listRigs, select, best, render, command};
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }

  /* ---------- In the browser ---------- */

  const element = id => document.getElementById(id);
  const sample = JSON.parse(element("benchmark-sample").textContent);
  const url = window.CINNABAR_DOWNLOADS && window.CINNABAR_DOWNLOADS.benchmarks_url;
  const query = new URLSearchParams(location.search);
  let wanted = Object.fromEntries(["rig", "resolution", "distance", "scene"].map(key => [key, query.get(key)]));
  const phone = window.matchMedia ? window.matchMedia("(max-width: 600px)") : {matches: false, addEventListener() {}};
  let live = null, answer = "waiting", busy = false, asking = false, tried = null;

  /** Renders an index without touching the page, so a result that cannot be shown never replaces one that can. */
  const prepare = (index, state) => render(index, wanted, {files: url + "/runs", recent: phone.matches ? 3 : 5, answer: state});
  const painted = {};
  let shown = null;
  /** Puts prepared parts on the page and gives focus back to the control that asked for them. */
  function paint(parts) {
    const focused = document.activeElement && document.activeElement.id;
    for (const name of ["filters", "headline", "jump", "scenes", "trend", "flights", "runs", "setup"]) {
      if (painted[name] === parts[name]) continue;
      painted[name] = parts[name];
      const region = element("benchmark-" + name);
      region.innerHTML = parts[name];
      region.hidden = !parts[name];
    }
    element("benchmark-command").innerHTML = parts.command;
    copied(null);
    if (focused && element(focused) && document.activeElement !== element(focused)) element(focused).focus({preventScroll: true});
    shown = parts.view;
    return shown;
  }
  const draw = () => paint(prepare(live || sample, answer));
  const reveal = () => { delete document.documentElement.dataset.choosing; };
  /** Keeps the choices in the address so it can be shared. The sample is not a PC anybody can link to. */
  function address(view) {
    const next = new URLSearchParams();
    wanted = {rig: view.index.sample && view.rig.hardware ? null : view.rig.key, resolution: view.profiles.length > 1 ? PROFILES[view.profile][0] : null, distance: view.distance, scene: view.scene && view.scene.key};
    for (const [key, value] of Object.entries(wanted)) if (value && value !== "all") next.set(key, value);
    history.replaceState(null, "", location.pathname + (String(next) && "?" + next) + location.hash);
  }
  /** Applies a choice and reads the new headline out. */
  function choose(change) {
    wanted = {...wanted, ...change};
    const view = draw();
    address(view);
    report(view);
    element("benchmark-announcement").textContent = !view.scene ? element("headline-title").textContent
      : `${view.scene.name}. ` + view.scene.clients.map(client => `${CLIENTS[client]} ${fixed(view.scene.results[client].fps, 1)} FPS`).join(", ");
  }
  /** Says where the numbers on screen come from and how fresh they are. Without numbers it does not mention the sample. */
  function report(view) {
    const numbers = Boolean(view.rig.hardware), waiting = "choosing" in document.documentElement.dataset, part = text => `<span>${text}</span>`, sampled = "Showing made-up sample data.";
    const cross = `<svg viewBox="0 0 10 10" aria-hidden="true"><path d="${MARKS.failed}"/></svg>`, failed = tried && tried.failed, parts = [];
    if (failed && live) parts.push(`<b>${cross}Refresh failed ${stamp(tried.at)}.</b>`, part(`Still showing results updated ${stamp(live.updated)}.`));
    else if (live) {
      parts.push(`<b>Updated ${stamp(live.updated)}.</b>`, part(`${count(live.runs.length, "recent run")} across ${count(live.rigs.length, "PC")}, ${live.runs.filter(run => run.status === "verified").length} verified.`));
      if (live.skipped) parts.push(part(`${count(live.skipped, "entry", "entries")} could not be read.`));
    } else if (failed) parts.push(`<b>${cross}Live results did not load.</b>`, ...(numbers ? [part(sampled)] : []), part(`Last tried ${stamp(tried.at)}.`));
    else if (tried) parts.push(part(numbers ? "No live runs yet — showing made-up sample data." : "No live runs yet."), part(`Checked ${stamp(tried.at)}.`));
    else if (numbers && !waiting) parts.push(part(sampled));
    // What is already known stays on screen while the page asks again.
    if (asking || !parts.length) parts.push(part("Checking for live results…"));
    element("benchmark-notice").dataset.state = failed ? "failed" : live ? "live" : tried ? "empty" : "sample";
    element("benchmark-freshness").innerHTML = parts.join(" ");
    element("benchmark-badge").hidden = Boolean(live) || !numbers || waiting;
  }
  async function load() {
    if (busy || !url) return;
    busy = true;
    const button = element("benchmark-refresh");
    button.setAttribute("aria-busy", "true");
    // A quick answer never flashes this line.
    const slow = setTimeout(() => { asking = true; report(shown); }, 300);
    let failed = false;
    try {
      // The API answers 304 when nothing changed since the browser's own copy.
      const response = await fetch(url, {cache: "no-cache", credentials: "omit", signal: AbortSignal.timeout(5000)});
      if (!response.ok) throw new Error("HTTP " + response.status);
      const index = readIndex(await response.json()), next = index.rigs.length ? index : null, parts = prepare(next || sample, "ready");
      // Everything above can fail. From here the new results are known to be readable and drawable.
      live = next;
      answer = "ready";
      paint(parts);
      if (live && location.search) address(parts.view);
    } catch (_) {
      failed = true;
      if (!live) { answer = "failed"; draw(); }
    }
    clearTimeout(slow);
    busy = asking = false;
    tried = {at: new Date().toISOString(), failed};
    reveal();
    report(shown);
    button.textContent = failed ? "Try again" : "Refresh";
    button.removeAttribute("aria-busy");
    button.hidden = false;
  }
  /** Marks one copy button as done and puts every other back. */
  function copied(button) {
    for (const other of document.querySelectorAll("[data-digest], #copy-command")) other.textContent = other === button ? "Copied" : "Copy";
    if (!button) for (const note of document.querySelectorAll("#copy-status, #runs-status, #setup-status, .digest-note")) note.textContent = "";
  }
  /** Copies text and says so on the button and to screen readers. When copying is blocked, `fallback` explains what to do instead. */
  async function copy(button, text, id, done, fallback) {
    // An earlier "Copied" no longer describes the clipboard once another copy is tried.
    copied(null);
    try {
      await navigator.clipboard.writeText(text);
      copied(button);
      element(id).textContent = done;
    } catch (_) {
      const message = element(id).textContent = fallback(), note = element("note-" + button.id);
      if (note) note.textContent = message;
    }
  }

  document.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    const {rig, resolution, distance, scene, digest} = button.dataset;
    if (rig) choose({rig});
    else if (resolution) choose({resolution});
    else if (distance) choose({distance});
    else if (scene) {
      choose({scene});
      element("benchmark-headline").scrollIntoView({block: "start"});
      element("headline-title").focus({preventScroll: true});
    } else if (digest) copy(button, digest, button.dataset.status, "SHA-256 copied.", () => `Copying is blocked here. The SHA-256 is ${digest}.`);
    else if (button.id === "benchmark-refresh" || button.id === "benchmark-retry") load();
    else if (button.id === "copy-command") {
      copy(button, element("benchmark-command").textContent, "copy-status", "Commands copied.", () => {
        getSelection().selectAllChildren(element("benchmark-command"));
        return "Copying is blocked here. The command is selected, so copy it with your keyboard.";
      });
    }
  });
  phone.addEventListener("change", draw);
  document.addEventListener("change", event => { if (event.target.id === "scene-choice") choose({scene: event.target.value}); });
  shown = select(sample, wanted);
  if (location.search) {
    draw();
    // A link to a PC the sample does not have waits for the answer instead of showing somebody else's numbers.
    if (!wanted.rig || shown.rig.key === wanted.rig) reveal();
  }
  report(shown);
  load();
})();
