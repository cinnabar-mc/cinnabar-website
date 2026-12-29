/** Benchmark results: reads runs, compares clients and renders /benchmarks/, both at build time and in the browser. */
(function () {
  "use strict";
  const REPOSITORY = "https://github.com/cinnabar-mc/client-benchmarks";
  /** The commit whose `demo` and `reduce` commands produced the sample. */
  const SAMPLE_COMMIT = "1ecd5c0eaae0c75869df6f27b996cd89cfb24603";
  const CLIENTS = {cinnabar: "Cinnabar", retail: "Retail Bedrock", perlin: "Perlin"};
  const SYSTEMS = {windows: "Windows", macos: "macOS", linux: "Linux"};
  const COLLECTORS = {presentmon: "PresentMon", mangohud: "MangoHud", metal_hud: "Metal HUD"};
  const CHIPS = {ryzen5_3600: "Ryzen 5 3600", radeon_rx570: "Radeon RX 570", apple_m1: "Apple M1", apple_m2: "Apple M2",
    apple_m3: "Apple M3", apple_m4: "Apple M4", other: "Other"};
  const PROFILES = ["competitive-1080p-v1", "competitive-1440p-v1"];
  const OUTCOMES = ["valid", "unmatched", "invalid"];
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
  const isFlight = id => id.startsWith("fly_");
  const isJoin = id => id.endsWith("_join");
  const isSimplified = id => id === "vista_96_lod";
  /** What each failed check means to a reader. An unknown check still withholds its scene. */
  const ISSUES = {
    missing_trace: "no frame capture", missing_clock: "no measured duration", wall_time: "frame times do not add up to the capture",
    window_length: "the capture was not 60 seconds", flatline: "every frame time was identical", duplicate: "the capture was repeated",
    missing_settings: "settings not recorded", missing_census: "drawn objects not counted", resolution: "wrong resolution",
    fov: "wrong field of view", render_scale: "wrong render scale", distance: "wrong render distance",
    entity_cap: "too few mobs drawn", msaa: "wrong MSAA", vsync: "VSync was on", frame_cap: "frame rate was capped",
    frame_generation: "frame generation was on", shaders: "shaders were on", join_time: "join time not recorded",
    detail: "distant blocks were simplified", far_terrain: "simplified terrain was on", memory_guard: "memory saving was on",
    nametags: "too few name tags drawn", items: "too few items drawn", particles: "too few particles drawn",
    image_diff: "no image comparison", flight_evidence: "chunk loading not recorded", generated_frames: "generated frames found",
    unfocused: "the game lost focus", missing_frame_flags: "frame checks not recorded", sync_interval: "VSync was forced on",
  };
  const STATUS = {
    verified: ["Verified", "Passed every check and was independently confirmed."],
    reported: ["Self-reported", "Passed every check on the uploader’s own PC. Nobody else has confirmed it."],
    sample: ["Sample", "Made-up numbers that show how a result looks."],
    withheld: ["Withheld", "Settings or drawn objects did not match, so the speeds are shown but not compared."],
    failed: ["Failed", "The capture could not be trusted, or chunks did not load in time."],
    absent: ["Not run", "Nobody has measured this scene on this PC."],
  };
  /** Pixel marks on a 10px grid. Each status has its own shape, so it never depends on colour. */
  const MARKS = {
    verified: "M8 2h2v2H8zM6 4h2v2H6zM4 6h2v2H4zM2 4h2v2H2zM0 2h2v2H0z",
    sustained: "M8 2h2v2H8zM6 4h2v2H6zM4 6h2v2H4zM2 4h2v2H2zM0 2h2v2H0z",
    reported: "M0 0h10v10H0zM2 2v6h6V2z",
    sample: "M0 0h2v2H0zM4 0h2v2H4zM8 0h2v2H8zM0 4h2v2H0zM8 4h2v2H8zM0 8h2v2H0zM4 8h2v2H4zM8 8h2v2H8z",
    withheld: "M2 0h2v10H2zM6 0h2v10H6z",
    failed: "M0 0h2v2H0zM8 0h2v2H8zM2 2h2v2H2zM6 2h2v2H6zM4 4h2v2H4zM2 6h2v2H2zM6 6h2v2H6zM0 8h2v2H0zM8 8h2v2H8z",
    absent: "M0 4h10v2H0z",
  };

  /* ---------- Reading ---------- */

  /** Stops reading a run that does not have the documented shape. */
  function need(condition, what) {
    if (!condition) throw new TypeError("Unreadable benchmark run: " + what);
  }
  function known(table, key, what) {
    need(typeof key === "string" && Object.hasOwn(table, key), what);
    return key;
  }
  function number(value, max, what) {
    need(typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max, what);
    return value;
  }
  function median(values) {
    const sorted = [...values].sort((a, b) => a - b), middle = sorted.length >> 1;
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }
  function metrics(value) {
    need(value && typeof value === "object", "metrics");
    return {fps: number(value.avg_fps, 1e5, "avg_fps"), low: number(value.low_1_fps, 1e5, "low_1_fps"),
      median: number(value.median_ms, 36e5, "median_ms"), p99: number(value.p99_ms, 36e5, "p99_ms")};
  }
  /** Returns optional text only when it is short and plain; anything else counts as not recorded. */
  function text(value, pattern) {
    return typeof value === "string" && pattern.test(value) ? value : null;
  }

  /** Reads one frame-rate scene: pooled numbers when every visit passed, or each visit's own numbers when one did not. */
  function readScene(id, results, clients, passed) {
    const visits = results.visits.filter(visit => visit.slot.scene === id);
    need(visits.length, "visits of " + id);
    const outcomes = visits.map(visit => visit.gate.outcome);
    const status = outcomes.includes("invalid") ? "failed" : outcomes.includes("unmatched") ? "withheld" : passed;
    const pooled = [...results.pooled, ...results.lod.map(entry => entry.summary)];
    const scene = {id, status, clients: {}, leads: {}, reasons: []};
    for (const client of clients) {
      const own = visits.filter(visit => visit.slot.client === client);
      const summary = pooled.find(entry => entry.scene === id && entry.client === client);
      const measured = own.filter(visit => visit.metrics).map(visit => metrics(visit.metrics));
      if (status === passed) need(summary, "summary of " + id);
      const values = summary ? metrics(summary.metrics) : measured.length
        ? Object.fromEntries(Object.keys(measured[0]).map(key => [key, median(measured.map(value => value[key]))])) : null;
      if (values && isJoin(id)) {
        const joins = own.map(visit => visit.observation && visit.observation.join_ms).filter(value => typeof value === "number");
        values.join = joins.length ? number(median(joins), 36e5, "join_ms") : null;
      }
      if (values && isSimplified(id)) {
        const entry = results.lod.find(value => value.summary.client === client);
        values.difference = entry ? number(entry.worst_image_diff_bp, 1e4, "worst_image_diff_bp") / 100 : null;
      }
      scene.clients[client] = values;
      const issues = new Set(own.flatMap(visit => visit.gate.issues));
      if (issues.size) scene.reasons.push([client, [...issues].map(issue => Object.hasOwn(ISSUES, issue) ? ISSUES[issue] : "a check did not pass")]);
    }
    for (const pair of results.pairs.filter(entry => entry.scene === id)) {
      if (pair.left !== "cinnabar" && pair.right !== "cinnabar") continue;
      const mirrored = pair.right === "cinnabar", other = known(CLIENTS, mirrored ? pair.left : pair.right, "pair");
      const {left_median_fps: left, right_median_fps: right, verdict} = pair.result;
      need(["win", "tie", "loss"].includes(verdict) && number(left, 1e5, "left_median_fps") > 0
        && number(right, 1e5, "right_median_fps") > 0, "pair of " + id);
      scene.leads[other] = {ratio: mirrored ? right / left : left / right,
        verdict: !mirrored || verdict === "tie" ? verdict : verdict === "win" ? "loss" : "win"};
    }
    return scene;
  }

  /** Reads one client's chunk-flight speeds and says why each one did not count. */
  function readFlight(ladder) {
    const steps = SPEEDS.map(speed => {
      const step = ladder.steps.find(entry => entry.speed_bps === speed);
      need(step, "flight speed " + speed);
      const loaded = step.min_complete_bp === null ? null : number(step.min_complete_bp, 1e4, "min_complete_bp") / 100;
      const wait = step.p99_visible_ms === null ? null : number(step.p99_visible_ms, 36e5, "p99_visible_ms");
      const [status, reason] = step.sustainable === true ? ["sustained", ""]
        : !step.frames || loaded === null || wait === null ? ["withheld", "The evidence did not match."]
        : step.server_limited ? ["withheld", "The server was too slow to tell."]
        : loaded < 99 || wait > 1000 ? ["failed", loaded < 99 ? "Needs 99% loaded." : "Needs chunks within 1,000 ms."]
        : ["withheld", "A slower speed did not pass."];
      return {speed, loaded, wait, status, reason};
    });
    const top = ladder.max_sustainable_bps;
    need(top === null || SPEEDS.includes(top), "max_sustainable_bps");
    return {top, steps};
  }

  /** Turns one run in the `client-benchmarks reduce` format into what the page shows, or throws. */
  function readRun(run, sample = false) {
    need(run && typeof run === "object" && run.plan && run.hardware && run.results, "sections");
    // Made-up runs never pass as live results.
    need(run.synthetic === sample, "synthetic");
    const {plan, hardware, results} = run;
    need(["visits", "pooled", "pairs", "flights", "lod"].every(key => Array.isArray(results[key])), "results");
    need(Array.isArray(plan.clients) && Array.isArray(plan.scenes) && plan.scenes.length > 0, "plan");
    plan.clients.forEach(client => known(CLIENTS, client, "client"));
    plan.scenes.forEach(scene => known(SCENES, scene, "scene"));
    need(PROFILES.includes(plan.profile), "profile");
    need(["verified_lab", "community_verified", "custom"].includes(run.provenance), "provenance");
    results.visits.forEach(visit => need(visit && visit.slot && visit.gate && OUTCOMES.includes(visit.gate.outcome)
      && Array.isArray(visit.gate.issues), "visit"));
    const passed = sample ? "sample" : run.provenance === "custom" ? "reported" : "verified";
    const order = Object.keys(SCENES).filter(id => plan.scenes.includes(id));
    const setting = results.visits.map(visit => visit.observation && visit.observation.settings).find(Boolean) || null;
    const recorded = typeof run.recorded_at === "string" && Number.isFinite(Date.parse(run.recorded_at)) ? new Date(run.recorded_at).toISOString() : null;
    const builds = run.builds && typeof run.builds === "object" ? run.builds : {};
    return {
      sample, recorded, profile: plan.profile,
      system: known(SYSTEMS, hardware.os, "os"), gpu: known(CHIPS, hardware.gpu, "gpu"), cpu: known(CHIPS, hardware.cpu, "cpu"),
      memory: number(hardware.ram_gib, 4096, "ram_gib"), refresh: number(hardware.refresh_hz, 2000, "refresh_hz"),
      collector: known(COLLECTORS, plan.collector, "collector"),
      version: text(plan.suite && plan.suite.bedrock_version, /^[\d.]{1,20}$/),
      server: text(plan.suite && plan.suite.server_revision, /^[0-9a-f]{7,40}$/),
      driver: text(run.gpu_driver, /^[\w .()+-]{1,60}$/), systemVersion: text(run.os_version, /^[\w .()+-]{1,60}$/),
      commit: text(builds.cinnabar, /^[0-9a-f]{7,40}$/),
      builds: {retail: text(builds.retail, /^[\w.+-]{1,40}$/), perlin: text(builds.perlin, /^[\w.+-]{1,40}$/)},
      settings: setting && {width: number(setting.width, 16384, "width"), height: number(setting.height, 16384, "height"),
        fov: number(setting.vertical_fov, 180, "vertical_fov"), msaa: number(setting.msaa_samples, 64, "msaa_samples"),
        cap: number(setting.fps_cap, 1e5, "fps_cap"), vsync: setting.vsync === true},
      clients: Object.keys(CLIENTS).filter(client => plan.clients.includes(client)),
      scenes: order.filter(id => !isFlight(id)).map(id => readScene(id, results, plan.clients, passed)),
      flights: order.filter(isFlight).map(id => ({id, clients: Object.fromEntries(plan.clients.map(client => {
        const ladder = results.flights.find(entry => entry.scene === id && entry.client === client);
        need(ladder && Array.isArray(ladder.steps), "flight of " + client);
        return [client, readFlight(ladder)];
      }))})),
      missing: Object.keys(SCENES).filter(id => !plan.scenes.includes(id)),
    };
  }

  /** Reads the API's `{"runs": [...]}`. Unreadable runs are counted, not hidden. */
  function readRuns(body) {
    if (!body || !Array.isArray(body.runs)) throw new TypeError("Unreadable benchmark response");
    const runs = [];
    let skipped = 0;
    for (const run of body.runs) {
      try { runs.push(readRun(run)); } catch (_) { skipped += 1; }
    }
    if (skipped && !runs.length) throw new TypeError("No readable benchmark runs");
    return {runs, skipped};
  }

  /** Groups runs by PC, newest first, and keeps the two reference PCs listed until somebody measures them. */
  function rigs(runs) {
    const found = new Map();
    for (const run of [...runs].sort((a, b) => (b.recorded || "").localeCompare(a.recorded || ""))) {
      const key = [run.system, run.gpu, run.cpu, run.memory, run.refresh].join("-");
      if (!found.has(key)) {
        found.set(key, {key, system: run.system, name: run.gpu === "other" ? "Other GPU" : CHIPS[run.gpu],
          detail: SYSTEMS[run.system], run, count: 0});
      }
      found.get(key).count += 1;
    }
    const list = [...found.values()];
    // Two PCs with the same GPU are told apart by the rest of their hardware.
    for (const rig of list.filter(one => list.some(other => other !== one && other.name === one.name && other.system === one.system))) {
      rig.detail += `, ${CHIPS[rig.run.cpu]}, ${rig.run.memory} GiB, ${rig.run.refresh} Hz`;
    }
    if (!list.some(rig => rig.run.gpu === "radeon_rx570")) list.push({key: "windows", system: "windows", name: "Radeon RX 570", detail: "Windows", run: null, count: 0});
    if (!list.some(rig => rig.system === "macos")) list.push({key: "macos", system: "macos", name: "Mac mini", detail: "macOS", run: null, count: 0});
    return list;
  }

  /** Resolves a requested rig, distance and scene to ones that exist together. */
  function select(runs, wanted = {}) {
    const list = rigs(runs), rig = list.find(entry => entry.key === wanted.rig) || list[0], run = rig.run;
    if (!run) return {list, rig, run, distances: [], distance: "all", scenes: [], scene: null, flights: []};
    const distances = [...new Set([...run.scenes, ...run.flights].map(scene => SCENES[scene.id][1]))].sort((a, b) => a - b);
    const distance = distances.map(String).includes(String(wanted.distance)) ? String(wanted.distance) : "all";
    const within = scene => distance === "all" || String(SCENES[scene.id][1]) === distance;
    const scenes = run.scenes.filter(within);
    return {list, rig, run, distances, distance, scenes, scene: scenes.find(entry => entry.id === wanted.scene) || scenes[0] || null,
      flights: run.flights.filter(within)};
  }

  /* ---------- Rendering ---------- */

  const escapes = {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"};
  const esc = value => String(value).replace(/[&<>"']/g, character => escapes[character]);
  const fixed = (value, digits) => value.toLocaleString("en-US", {minimumFractionDigits: digits, maximumFractionDigits: digits});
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
  const reasons = scene => scene.reasons.map(([client, list]) => `${CLIENTS[client]}: ${list.join(", ")}.`).join(" ");

  /** Explains a scene's result in one line, including why it has no winner. */
  function verdict(run, scene) {
    if (scene.status === "withheld" || scene.status === "failed") return `Not compared. ${reasons(scene)}`;
    if (isSimplified(scene.id)) return "Not ranked, because each client simplifies distant terrain in its own way.";
    if (isJoin(scene.id)) return "Not ranked. Joining is timed separately from frame rate.";
    const leads = Object.keys(CLIENTS).filter(client => scene.leads[client]).map(client => outcome(client, scene.leads[client]) + ".");
    return leads.join(" ") || "There is no second client to compare.";
  }

  function choices(name, label, options, chosen) {
    return `<div class="choice" role="group" aria-label="${esc(label)}"><p class="choice-label" aria-hidden="true">${esc(label)}</p><div class="keys">`
      + options.map(([value, title, note]) => `<button type="button" id="${name}-${esc(value)}" data-${name}="${esc(value)}" aria-pressed="${String(value) === String(chosen)}">`
        + `<span>${esc(title)}</span>${note ? `<small>${esc(note)}</small>` : ""}</button>`).join("") + "</div></div>";
  }
  function renderFilters(view) {
    const rigNote = rig => !rig.run ? "No runs yet" : `${rig.detail} · ${rig.run.sample ? "Sample" : rig.count === 1 ? "1 run" : `${rig.count} runs`}`;
    const filters = [choices("rig", "PC", view.list.map(rig => [rig.key, rig.name, rigNote(rig)]), view.rig.key)];
    if (view.run) {
      filters.push(choices("distance", "Render distance", [["all", "All"], ...view.distances.map(value => [value, String(value)])], view.distance));
      if (view.scene) {
        filters.push(`<div class="choice"><label class="choice-label" for="scene-choice">Scene</label><div class="select"><select id="scene-choice">`
          + view.scenes.map(scene => `<option value="${scene.id}"${scene === view.scene ? " selected" : ""}>${esc(SCENES[scene.id][0])}</option>`).join("")
          + "</select></div></div>");
      }
    }
    return filters.join("");
  }

  /** One measured value with a bar on a scale that starts at zero. */
  function measure(value, longest, digits, unit) {
    if (value === null || value === undefined) return `${NONE}<span class="visually-hidden">No result</span>`;
    return `<span class="value"><b>${fixed(value, digits)}</b><i>${unit}</i></span><span class="bar" aria-hidden="true"><span style="--share:${longest ? fixed(value / longest * 100, 2) : 0}%"></span></span>`;
  }
  /** The headline: every client on one scene, with the bars of each column sharing a scale. */
  function renderHeadline(view) {
    const {run, scene, rig} = view;
    if (!run) {
      return `<div class="empty"><h2>No ${esc(rig.name)} runs yet</h2><p>Nobody has uploaded a run from ${rig.system === "macos" ? "a Mac with Apple silicon" : "this PC"}. When somebody does, it shows here. You can <a href="#run">record one yourself</a>.</p></div>`;
    }
    if (!scene) return `<div class="empty"><h2>No frame-rate scene at this distance</h2><p>Only <a href="#flight-title">chunk flight</a> was measured here.</p></div>`;
    const flight = run.flights[run.flights.length - 1];
    const longest = key => Math.max(0, ...run.clients.map(client => scene.clients[client] ? scene.clients[client][key] : 0));
    const top = flight ? Math.max(0, ...run.clients.map(client => flight.clients[client].top || 0)) : 0;
    const columns = [["fps", "Average FPS", "Higher is better"], ["low", "1% low FPS", "Higher is better"], ["median", "Median frame", "Lower is better"],
      ["p99", "p99 frame", "Lower is better"], ["flight", "Chunk flight", flight ? `At ${SCENES[flight.id][1]} chunks` : "Not measured"], ["speedup", "Speedup", "Cinnabar’s average"]];
    const row = client => {
      const values = scene.clients[client] || null, present = run.clients.includes(client);
      if (!present) {
        return `<tr role="row" data-client="${client}" data-absent><th role="rowheader" scope="row">${CLIENTS[client]}</th><td role="cell" colspan="6" class="absent">${pill("absent")} ${run.sample ? `The sample has no ${CLIENTS[client]} numbers.` : `This run did not include ${CLIENTS[client]}.`}</td></tr>`;
      }
      const lead = scene.leads[client];
      const cells = [measure(values && values.fps, longest("fps"), 1, "FPS"), measure(values && values.low, longest("low"), 1, "FPS"),
        measure(values && values.median, longest("median"), 2, "ms"), measure(values && values.p99, longest("p99"), 2, "ms"),
        flight ? measure(flight.clients[client].top, top, 0, "blocks/s") : measure(null),
        client === "cinnabar" ? '<span class="word">Baseline</span>'
          : lead ? `<span class="value"><b>${fixed(lead.ratio, 2)}×</b></span><span class="word">${WORDS[lead.verdict]}</span>` : `${NONE}<span class="visually-hidden">Not compared</span>`];
      return `<tr role="row" data-client="${client}"><th role="rowheader" scope="row">${CLIENTS[client]}</th>`
        + cells.map((cell, index) => `<td role="cell" class="cell-${columns[index][0]}" data-label="${columns[index][1]}">${cell}</td>`).join("") + "</tr>";
    };
    const differences = isSimplified(scene.id) ? ` Image difference from full detail: ${run.clients.filter(client => scene.clients[client] && scene.clients[client].difference !== null)
      .map(client => `${CLIENTS[client]} ${fixed(scene.clients[client].difference, 2)}%`).join(", ")}.` : "";
    const joins = isJoin(scene.id) ? ` Time to join: ${run.clients.filter(client => scene.clients[client] && scene.clients[client].join)
      .map(client => `${CLIENTS[client]} ${fixed(scene.clients[client].join / 1000, 2)} s`).join(", ")}.` : "";
    return `<div class="headline-head"><h2 id="headline-title">${esc(SCENES[scene.id][0])}</h2>${pill(scene.status)}</div>`
      + `<p class="verdict"><b>${esc(verdict(run, scene) + differences + joins)}</b> ${esc(SCENES[scene.id][2])} Render distance ${SCENES[scene.id][1]}.</p>`
      + `<table class="scores" role="table" aria-labelledby="headline-title"><thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Client</th>`
      + columns.map(([, label, note]) => `<th role="columnheader" scope="col">${label}<small>${note}</small></th>`).join("")
      + `</tr></thead><tbody role="rowgroup">${Object.keys(CLIENTS).map(row).join("")}</tbody></table>`;
  }

  /** The scene table. Withheld and failed scenes keep their measured speeds. */
  function renderScenes(view) {
    const {run, scenes, scene: chosen} = view;
    if (!run || !scenes.length) return "";
    const cell = (scene, client) => {
      const values = scene.clients[client];
      if (!values) return `${NONE}<span class="visually-hidden">${run.clients.includes(client) ? "No result" : "Not run"}</span>`;
      if (isJoin(scene.id) && values.join) return `<b>${fixed(values.join / 1000, 2)}</b> s to join`;
      const best = Object.values(scene.leads).length && values.fps === Math.max(...run.clients.map(name => scene.clients[name] ? scene.clients[name].fps : 0))
        && !Object.values(scene.leads).every(lead => lead.verdict === "tie");
      return best ? `<b>${fixed(values.fps, 1)}</b>` : fixed(values.fps, 1);
    };
    const comparison = scene => {
      const leads = Object.keys(CLIENTS).filter(client => scene.leads[client]).map(client => [client, scene.leads[client]]);
      if (leads.length) return leads.map(([client, lead]) => `<span class="lead-line"><b>${fixed(lead.ratio, 2)}×</b> ${CLIENTS[client]}<i>${SHORT[lead.verdict]}</i></span>`).join("");
      return `<span class="lead-line">${scene.status === "withheld" || scene.status === "failed" ? "Not compared" : "Not ranked"}</span>`;
    };
    const rows = scenes.map(scene => `<tr role="row"${scene === chosen ? ' aria-current="true"' : ""}><th role="rowheader" scope="row"><button type="button" id="open-${scene.id}" data-scene="${scene.id}">${esc(SCENES[scene.id][0])}</button></th>`
      + `<td role="cell" class="number distance" data-label="Chunks">${SCENES[scene.id][1]}</td>`
      + Object.keys(CLIENTS).map(client => `<td role="cell" class="number" data-label="${CLIENTS[client]}">${cell(scene, client)}</td>`).join("")
      + `<td role="cell" class="number compare" data-label="Cinnabar speedup">${comparison(scene)}</td>`
      + `<td role="cell" class="status" data-label="Status">${pill(scene.status)}${scene.reasons.length ? `<small>${esc(reasons(scene))}</small>` : ""}</td></tr>`).join("");
    const missing = run.missing.filter(id => view.distance === "all" || String(SCENES[id][1]) === view.distance);
    return `<h2 id="scenes-title">Scene by scene</h2><p class="intro">Average FPS over every visit. A client wins only when each of its visits beats each of the other’s and its median lead is at least 3%.</p>`
      + `<table class="rows" role="table" aria-labelledby="scenes-title"><thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Scene</th><th role="columnheader" scope="col" class="number">Chunks</th>`
      + Object.values(CLIENTS).map(name => `<th role="columnheader" scope="col" class="number">${name}</th>`).join("")
      + `<th role="columnheader" scope="col" class="number">Cinnabar speedup</th><th role="columnheader" scope="col" class="status">Status</th></tr></thead><tbody role="rowgroup">${rows}</tbody></table>`
      + (missing.length ? `<details class="missing"><summary>${missing.length} ${missing.length === 1 ? "scene" : "scenes"} not run</summary><ul>${missing.map(id => `<li><b>${esc(SCENES[id][0])}</b><span>${esc(SCENES[id][2])}</span></li>`).join("")}</ul></details>` : "")
      + `<dl class="legend">${Object.entries(STATUS).filter(([key]) => key !== "sample" || run.sample).map(([key, [, meaning]]) => `<div><dt>${pill(key)}</dt><dd>${esc(meaning)}</dd></div>`).join("")}</dl>`;
  }

  /** The chunk-flight speeds, each with the evidence that decided it. */
  function renderFlights(view) {
    if (!view.run || !view.flights.length) return "";
    return `<h2 id="flight-title">Chunk flight</h2><p class="intro">How fast you can fly over new terrain before it stops loading in time. A speed counts when at least 99% of the view stays loaded and 99% of chunks appear within 1,000 ms.</p>`
      + view.flights.map(flight => {
        const clients = Object.keys(CLIENTS).filter(client => view.run.clients.includes(client));
        const absent = Object.keys(CLIENTS).filter(client => !clients.includes(client)).map(client => CLIENTS[client]);
        return `<table class="rows ladder" role="table"><caption>Render distance ${SCENES[flight.id][1]}${absent.length ? `<span>${esc(absent.join(" and "))}: not run</span>` : ""}</caption><thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Speed</th>`
          + clients.map(client => `<th role="columnheader" scope="col">${CLIENTS[client]}<small>${flight.clients[client].top ? `Up to ${flight.clients[client].top} blocks/s` : "No speed passed"}</small></th>`).join("")
          + `</tr></thead><tbody role="rowgroup">${SPEEDS.map((speed, index) => `<tr role="row"><th role="rowheader" scope="row"><span class="speed"><b>${speed}</b> blocks/s</span></th>`
            + clients.map(client => {
              const step = flight.clients[client].steps[index];
              return `<td role="cell" data-label="${CLIENTS[client]}"><div class="step">${pill(step.status, step.status === "sustained" ? "Sustained" : "")}<span class="evidence">${step.loaded === null ? NONE : `<span><b>${fixed(step.loaded, 1)}%</b> loaded</span>`}<span>${step.wait === null ? "" : `<b>${fixed(step.wait, 0)}</b> ms`}</span></span>${step.reason ? `<small>${esc(step.reason)}</small>` : ""}</div></td>`;
            }).join("") + "</tr>").join("")}</tbody></table>`;
      }).join("");
  }

  /** How the numbers were measured. A fact that was not recorded says so. */
  function renderSetup(view) {
    const {run} = view;
    if (!run) return "";
    const unknown = '<span class="unknown">Not recorded</span>', setting = run.settings;
    const facts = [
      ["GPU", esc(CHIPS[run.gpu])], ["GPU driver", run.driver ? esc(run.driver) : unknown], ["CPU", esc(CHIPS[run.cpu])], ["Memory", `${run.memory} GiB`],
      ["System", esc(run.systemVersion || SYSTEMS[run.system])], ["Display", `${run.refresh} Hz`],
      ["Resolution", setting ? `${setting.width} × ${setting.height}` : unknown], ["Field of view", setting ? `${setting.fov}°` : unknown],
      ["MSAA", setting ? setting.msaa > 1 ? `${setting.msaa}×` : "Off" : unknown], ["VSync", setting ? setting.vsync ? "On" : "Off" : unknown],
      ["Frame cap", setting ? setting.cap ? `${setting.cap} FPS` : "None" : unknown], ["Measured with", esc(COLLECTORS[run.collector])],
      ["Minecraft", run.version ? esc(run.version) : unknown],
      ["Cinnabar commit", run.commit ? external(`https://github.com/cinnabar-mc/cinnabar/commit/${run.commit}`, run.commit.slice(0, 10)) : unknown],
      ["Server commit", run.server ? external(`https://github.com/cinnabar-mc/axolotl-stack/commit/${run.server}`, run.server.slice(0, 10)) : unknown],
      ["Recorded", run.recorded ? `<time datetime="${run.recorded}">${esc(recordedLabel(run.recorded))}</time>` : unknown],
    ];
    facts.splice(14, 0, ...["retail", "perlin"].filter(client => run.builds[client]).map(client => [`${CLIENTS[client]} build`, esc(run.builds[client])]));
    const source = run.sample
      ? `<p class="intro">No game ran for the sample, so it has no driver, build or date. It comes from ${external(`${REPOSITORY}/blob/${SAMPLE_COMMIT}/examples/windows-rx570.synthetic.html`, "the example report")} in the benchmark’s repository.</p>`
      : `<p class="intro">Every client ran on the same PC with these settings, and an outside tool timed the frames.</p>`;
    return `<h2 id="setup-title">Test setup</h2>${source}<dl class="facts">${facts.map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join("")}</dl>`;
  }
  function recordedLabel(iso) {
    return new Intl.DateTimeFormat("en-GB", {day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC"}).format(new Date(iso)) + " UTC";
  }

  /** The commands that install the tool and plan exactly what is on screen. */
  function command(view) {
    const {run, scene} = view;
    const scenes = scene ? scene.id : view.flights.length ? view.flights[0].id : "vista_12";
    return `cargo install --locked --git ${REPOSITORY} bench-cli\nclient-benchmarks plan --scenes ${scenes}`
      + (run && run.profile !== PROFILES[0] ? ` --profile ${run.profile}` : "") + " --out input";
  }

  /** Renders every part of the page that depends on the results. */
  function render(runs, wanted) {
    const view = select(runs, wanted);
    return {view, filters: renderFilters(view), headline: renderHeadline(view), scenes: renderScenes(view), flights: renderFlights(view),
      setup: renderSetup(view), command: esc(command(view)), wide: view.list.length > 2};
  }

  const api = {CLIENTS, SCENES, STATUS, readRun, readRuns, rigs, select, render, command, recordedLabel};
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }

  /* ---------- In the browser ---------- */

  const element = id => document.getElementById(id);
  const sample = JSON.parse(element("benchmark-sample").textContent);
  const url = window.CINNABAR_DOWNLOADS && window.CINNABAR_DOWNLOADS.benchmarks_url;
  const query = new URLSearchParams(location.search);
  let wanted = {rig: query.get("rig"), distance: query.get("distance"), scene: query.get("scene")};
  let live = null, updated = null, busy = false;

  /** Redraws the results and gives focus back to the control that asked for it. */
  function draw() {
    const focused = document.activeElement && document.activeElement.id;
    const parts = render(live ? live.runs : [sample], wanted);
    for (const name of ["filters", "headline", "scenes", "flights", "setup"]) {
      const region = element("benchmark-" + name);
      region.innerHTML = parts[name];
      region.hidden = !parts[name];
    }
    element("benchmark-command").innerHTML = parts.command;
    element("copy-status").textContent = "";
    if (focused && element(focused) && document.activeElement !== element(focused)) element(focused).focus({preventScroll: true});
    return parts.view;
  }
  /** Applies a choice, keeps it in the address so it can be shared, and reads the new headline out. */
  function choose(change) {
    wanted = {...wanted, ...change};
    const view = draw(), next = new URLSearchParams();
    wanted = {rig: view.rig.key, distance: view.distance, scene: view.scene && view.scene.id};
    for (const [key, value] of Object.entries(wanted)) if (value && value !== "all") next.set(key, value);
    history.replaceState(null, "", location.pathname + "?" + next + location.hash);
    element("benchmark-announcement").textContent = !view.scene ? element("benchmark-headline").querySelector("h2").textContent
      : `${SCENES[view.scene.id][0]}. ` + view.run.clients.filter(client => view.scene.clients[client]).map(client => `${CLIENTS[client]} ${fixed(view.scene.clients[client].fps, 1)} FPS`).join(", ");
  }
  function clock(date) {
    const today = date.toDateString() === new Date().toDateString();
    return `<time datetime="${date.toISOString()}">${esc(date.toLocaleString([], {...(today ? {} : {day: "numeric", month: "short"}), hour: "numeric", minute: "2-digit"}))}</time>`;
  }
  /** Says where the numbers come from and how fresh they are. */
  function report(state, message) {
    const notice = element("benchmark-notice");
    notice.dataset.state = state;
    notice.hidden = false;
    element("benchmark-freshness").innerHTML = message;
    element("benchmark-source").hidden = Boolean(live);
    // A failed request says nothing about whether live runs exist.
    element("benchmark-badge").lastChild.textContent = state === "failed" ? "Sample data" : "Sample data · awaiting first live rig upload";
  }
  async function load() {
    if (busy || !url) return;
    busy = true;
    const button = element("benchmark-refresh");
    button.setAttribute("aria-busy", "true");
    // A quick answer never flashes a loading line.
    const slow = setTimeout(() => { element("benchmark-freshness").textContent = "Checking for live results…"; }, 300);
    const now = () => clock(new Date());
    try {
      const response = await fetch(url, {cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(5000)});
      // The address answers 404 until the results service is switched on, which means nothing has been uploaded.
      if (!response.ok && response.status !== 404) throw new Error("HTTP " + response.status);
      const result = response.status === 404 ? {runs: [], skipped: 0} : readRuns(await response.json());
      live = result.runs.length ? result : null;
      updated = new Date();
      draw();
      const skipped = result.skipped ? ` <span>${result.skipped} ${result.skipped === 1 ? "run" : "runs"} could not be read.</span>` : "";
      report(live ? "live" : "empty", live ? `<b>Updated ${clock(updated)}.</b> <span>${live.runs.length} live ${live.runs.length === 1 ? "run" : "runs"}.</span>${skipped}` : `<span>No live runs yet.</span> <span>Updated ${clock(updated)}.</span>`);
      button.textContent = "Refresh";
    } catch (_) {
      report("failed", live ? `<b>Refresh failed at ${now()}.</b> <span>Still showing results updated ${clock(updated)}.</span>` : `<b>Live results did not load.</b> <span>Last tried ${now()}.</span>`);
      button.textContent = "Try again";
    } finally {
      clearTimeout(slow);
      busy = false;
      button.removeAttribute("aria-busy");
      button.hidden = false;
    }
  }

  document.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.rig) choose({rig: button.dataset.rig});
    else if (button.dataset.distance) choose({distance: button.dataset.distance});
    else if (button.dataset.scene) {
      choose({scene: button.dataset.scene});
      element("benchmark-results").scrollIntoView({block: "start"});
      element("scene-choice").focus({preventScroll: true});
    } else if (button.id === "benchmark-refresh") load();
    else if (button.id === "copy-command") {
      const text = element("benchmark-command").textContent;
      Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(() => { element("copy-status").textContent = "Copied."; }, () => {
        getSelection().selectAllChildren(element("benchmark-command"));
        element("copy-status").textContent = "Copying is blocked here. The command is selected, so copy it with your keyboard.";
      });
    }
  });
  document.addEventListener("change", event => { if (event.target.id === "scene-choice") choose({scene: event.target.value}); });
  if (location.search) draw();
  load();
})();
