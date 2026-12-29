// Renders the sample benchmark into the parts of /benchmarks/ that depend on results.
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";

const {readIndex, render} = createRequire(import.meta.url)("./benchmarks.js");

/** Arranges `client-benchmarks reduce` output the way the API's index would, so the page reads one format. */
function indexOf({synthetic, plan, hardware, results}) {
  if (synthetic !== true) throw new Error("The sample must be marked synthetic");
  const of = (rows, scene) => rows.filter(row => (row.summary || row).scene === scene);
  const series = plan.scenes.map(scene => ({scene, profile: plan.profile, clients: plan.clients, history: [],
    latest: {pooled: of(results.pooled, scene), pairs: of(results.pairs, scene), lod: of(results.lod, scene), flights: of(results.flights, scene)}}));
  return {updatedAt: null, runs: [], rigs: [{rigId: "sample", hardware, series}]};
}

const sample = readIndex(indexOf(JSON.parse(readFileSync(process.argv[2], "utf8"))), {sample: true});
if (sample.skipped) throw new Error("The sample has entries the page cannot read");
// Escaping "<" keeps the data from closing its script element.
const data = JSON.stringify(sample).replace(/</g, "\\u003c");
const {view, ...parts} = render(sample, {});
process.stdout.write(JSON.stringify({...parts, sample: data}));
