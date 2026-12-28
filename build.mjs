/** Builds the package: dist/loader.js and dist/recorder.js for the page, dist/server.js for the app's server. */
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import { rrwebSlices } from "./recorder/rrweb-slices.mjs";
const MAX_GZIP = 100_000;
await build({ entryPoints: ["recorder/src/loader.ts", "recorder/src/recorder.ts"], bundle: true, minify: true, format: "iife", target: "es2022", outdir: "dist", logLevel: "warning", legalComments: "none", plugins: [rrwebSlices] });
const files = Object.fromEntries(["loader", "recorder"].map((f) => [f, readFileSync(`dist/${f}.js`, "utf8")]));
await build({ entryPoints: ["server/src/index.ts"], outfile: "dist/server.js", bundle: true, format: "esm", platform: "node", target: "node20", logLevel: "warning", define: { LOADER_JS: JSON.stringify(files.loader), RECORDER_JS: JSON.stringify(files.recorder) } });
let total = 0;
for (const [f, text] of Object.entries(files)) {
  const gz = gzipSync(text, { level: 9 }).length;
  total += gz;
  console.log(`${f}.js ${text.length} bytes, ${gz} gzipped`);
}
if (total > MAX_GZIP) throw new Error(`The page would download ${total} bytes, over the ${MAX_GZIP} limit`);
