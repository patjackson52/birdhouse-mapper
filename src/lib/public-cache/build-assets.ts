import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { NativeArtifactWriter } from './artifact-writer';
import { artifactTypeForPath, nativeStaticPath, publicDigest, type NativeArtifact } from './native-contract';
import { joinPublicWork } from './work';

type Asset = NativeArtifact & { path: string };
let completed: { build: string; assets: Asset[] } | undefined;
/** Only browser build output is uploaded, never Next server output or maps.
 * Completion is remembered only after every immutable alias is durable. */
export async function prepareBuildAssets(build: string, writer: NativeArtifactWriter): Promise<Asset[]> {
  if (completed?.build === build) return structuredClone(completed.assets);
  const root = resolve(process.cwd(), '.next/static');
  const files: Array<{ file: string; asset: Asset; bytes: Uint8Array }> = [];
  async function visit(directory: string, relative: string) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw Error('Build symlink rejected');
      const rel = relative + '/' + entry.name, file = resolve(directory, entry.name);
      if (entry.isDirectory()) { await visit(file, rel); continue; }
      if (!entry.isFile() || entry.name.endsWith('.map')) continue;
      const path = nativeStaticPath('/_next/static' + rel), type = artifactTypeForPath(rel);
      if (!path || !type) continue;
      if (files.length >= 2000) throw Error('Too many build assets');
      const bytes = new Uint8Array(await readFile(file));
      if (!bytes.length || bytes.length > 16_000_000) throw Error('Build asset exceeds bound');
      files.push({ file, asset: { path, type, hash: await publicDigest(bytes), bytes: bytes.length }, bytes });
    }
  }
  await visit(root, '');
  if (!files.length) throw Error('No browser build assets');
  for (let offset = 0; offset < files.length; offset += 24) {
    const batch = files.slice(offset, offset + 24), refs = batch.map(file => file.asset);
    const missing = new Set(await writer.registerStatic(refs));
    // Four bounded concurrent uploads, followed by a second durable alias check.
    const uploads = batch.filter(file => missing.has(file.asset.hash));
    for (let at = 0; at < uploads.length; at += 4) await joinPublicWork(uploads.slice(at, at + 4)
      .map(file => writer.put(file.bytes, file.asset.type)));
    if ((await writer.registerStatic(refs)).length) throw Error('Incomplete browser build');
  }
  completed = { build, assets: files.map(file => file.asset) };
  return structuredClone(completed.assets);
}
