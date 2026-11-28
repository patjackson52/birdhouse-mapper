import { build } from "esbuild";
import { mkdir, writeFile, rm } from "node:fs/promises";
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
    intent: "src/intent.mts",
    site: "src/site.css",
  },
  outdir,
  bundle: true,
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
await writeFile(
  resolve(root, "dist/manifest.mts"),
  "export const assets = " + JSON.stringify(assets) + " as const;\n",
);
