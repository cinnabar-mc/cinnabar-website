// Renders the sample benchmark run into the parts of /benchmarks/ that depend on results.
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";

const {readRun, render} = createRequire(import.meta.url)("./benchmarks.js");
const sample = readRun(JSON.parse(readFileSync(process.argv[2], "utf8")), true);
const {filters, headline, scenes, flights, setup, command} = render([sample], {});
// Escaping "<" keeps the data from closing its script element.
const data = JSON.stringify(sample).replace(/</g, "\\u003c");
process.stdout.write(JSON.stringify({filters, headline, scenes, flights, setup, command, sample: data}));
