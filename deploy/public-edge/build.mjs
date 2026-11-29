import { build } from "esbuild";
import { createHash } from "node:crypto";
import { mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL(".", import.meta.url));
const outdir = resolve(root, "dist/static/_edge/static");
await rm(resolve(root, "dist/static"), { recursive: true, force: true });
await mkdir(outdir, { recursive: true });
const result = await build({
  absWorkingDir: root,
  entryPoints: {
    map: "src/map.mts",
    live: "src/live.mts",
    sw: "../../src/app/sw.ts",
    intent: "src/intent.mts",
    site: "src/site.css",
    offline: "offline/client.mts",
    workspace: "offline/workspace.css",
  },
  outdir,
  tsconfig: resolve(root, "../../tsconfig.json"),
  bundle: true,
  define: { 'process.env.NEXT_PUBLIC_FAIRBANKS_NATIVE_CACHE': JSON.stringify(process.env.FAIRBANKS_PRODUCTION_BUILD === 'true' ? 'true' : 'false') },
  format: "esm",
  minify: true,
  metafile: true,
  entryNames: "[name]-[hash]",
  assetNames: "[name]-[hash]",
  loader: { ".png": "dataurl" },
  legalComments: "eof",
});
const assets = Object.fromEntries(
  Object.entries(result.metafile.outputs).map(([name]) => [
    basename(name).split("-")[0],
    "/_edge/static/" + basename(name),
  ]),
);
const source = await readFile(resolve(root, "src/navigation-gate.js"), "utf8");
const gate = {
  source,
  hash: "sha256-" + createHash("sha256").update(source).digest("base64"),
};
await writeFile(
  resolve(root, "dist/manifest.mts"),
  "export const assets = " +
    JSON.stringify(assets) +
    " as const;\nexport const navigationGate = " +
    JSON.stringify(gate) +
    " as const;\n",
);
