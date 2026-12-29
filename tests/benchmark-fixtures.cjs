const fs = require('node:fs');
const path = require('node:path');

const SAMPLE = path.join(__dirname, '../assets/benchmarks/windows-rx570.synthetic.json');
const readSample = () => JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));

/** Turns the sample into the shape of an uploaded run with all three clients. The numbers stay fictional; only tests use them. */
function liveRun(change = {}) {
  const run = readSample(), {results} = run;
  const slower = metrics => ({...metrics, avg_fps: metrics.avg_fps / 2, low_1_fps: metrics.low_1_fps / 2, median_ms: metrics.median_ms * 2, p99_ms: metrics.p99_ms * 2});
  run.synthetic = false;
  run.recorded_at = '2026-12-20T14:05:00Z';
  run.gpu_driver = 'Adrenalin 26.10.1';
  run.os_version = 'Windows 11 25H2';
  run.builds = {cinnabar: '0123456789abcdef0123456789abcdef01234567', retail: '1.26.70', perlin: '2.4.0'};
  run.plan.clients = ['cinnabar', 'retail', 'perlin'];
  const retail = entry => ({...structuredClone(entry), client: 'retail'});
  for (const visit of results.visits.filter(entry => entry.slot.client === 'cinnabar')) {
    results.visits.push({...structuredClone(visit), slot: retail(visit.slot), metrics: slower(visit.metrics)});
  }
  for (const entry of results.pooled.filter(entry => entry.client === 'cinnabar')) results.pooled.push({...retail(entry), metrics: slower(entry.metrics)});
  const lod = structuredClone(results.lod[0]);
  results.lod.push({...lod, summary: {...retail(lod.summary), metrics: slower(lod.summary.metrics)}});
  results.flights.push(retail(results.flights[0]));
  for (const pair of results.pairs.filter(entry => entry.right === 'perlin')) {
    results.pairs.push({...structuredClone(pair), right: 'retail', result: {verdict: 'win', left_median_fps: pair.result.left_median_fps, right_median_fps: pair.result.left_median_fps / 2, lead_percent: 100}});
  }
  return Object.assign(run, change);
}

/** Fails one client's checks on one scene, which withholds the scene the way the benchmark tool does. */
function withhold(run, scene, client, outcome, issues) {
  for (const visit of run.results.visits) if (visit.slot.scene === scene && visit.slot.client === client) visit.gate = {outcome, issues};
  run.results.pooled = run.results.pooled.filter(entry => entry.scene !== scene);
  run.results.pairs = run.results.pairs.filter(entry => entry.scene !== scene);
  return run;
}

module.exports = {SAMPLE, readSample, liveRun, withhold};
