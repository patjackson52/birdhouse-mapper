import { nativeServerOrigin } from './site';
import { artifactHash, artifactTypeForPath, artifactTypes, nativeStaticPath, publicDigest, type NativeArtifact } from './native-contract';
import { boundedPublicBytes } from './bounded';

/** Authenticated artifact transport. Uploads remain private until a complete
 * publication references them. Ambiguous uploads are retried by content hash. */
export class NativeArtifactWriter {
  private readonly origin = nativeServerOrigin();
  constructor(private readonly secret: string, private readonly transport: typeof fetch = fetch) {
    if (secret.length < 32) throw Error('Expected publication credential');
  }
  private async request(path: string, init: RequestInit) {
    return this.transport(this.origin + path, { ...init, redirect: 'error', cache: 'no-store',
      headers: { authorization: 'Bearer ' + this.secret, 'user-agent': 'Fairbanks-Native-Publisher/1.0', ...init.headers },
      signal: AbortSignal.timeout(30_000) });
  }
  async source(version: string): Promise<NativeArtifact | null> {
    if (!artifactHash.test(version)) throw Error('Invalid media source version');
    const response = await this.request('/_edge/native/source/' + version, { method: 'GET' });
    if (response.status === 404) return null;
    if (!response.ok || response.headers.has('set-cookie')) throw Error('Artifact source lookup failed');
    const value: unknown = JSON.parse(new TextDecoder().decode(await boundedPublicBytes(response, 2048)));
    if (!value || typeof value !== 'object') throw Error('Invalid artifact source');
    const ref = value as NativeArtifact;
    if (!artifactHash.test(ref.hash) || !artifactTypes.has(ref.type) || !Number.isSafeInteger(ref.bytes) || ref.bytes <= 0 || ref.bytes > 16_000_000) throw Error('Invalid artifact source');
    return ref;
  }
  async put(bytes: Uint8Array, type: string, sourceVersion?: string): Promise<NativeArtifact> {
    if (!artifactTypes.has(type) || !bytes.byteLength || bytes.byteLength > 16_000_000 || sourceVersion && !artifactHash.test(sourceVersion)) throw Error('Invalid native artifact');
    const hash = await publicDigest(bytes);
    const response = await this.request('/_edge/native/blob/' + hash, {
      method: 'POST', headers: { 'content-type': type, ...(sourceVersion ? { 'x-native-source': sourceVersion } : {}) }, body: new Uint8Array(bytes),
    });
    if (response.status !== 204) throw Error('Artifact storage failed');
    return { hash, type, bytes: bytes.byteLength };
  }
  async registerStatic(refs: Array<NativeArtifact & { path: string }>): Promise<string[]> {
    if (!refs.length || refs.length > 24 || refs.some(ref => nativeStaticPath(ref.path) !== ref.path ||
      artifactTypeForPath(ref.path) !== ref.type || !artifactHash.test(ref.hash))) throw Error('Invalid static registration');
    const response = await this.request('/_edge/native/static', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(refs),
    });
    if (!response.ok) throw Error('Static registration failed');
    const missing: unknown = JSON.parse(new TextDecoder().decode(await boundedPublicBytes(response, 4096)));
    if (!Array.isArray(missing) || missing.some(hash => typeof hash !== 'string' || !refs.some(ref => ref.hash === hash))) throw Error('Invalid missing artifacts');
    return missing as string[];
  }
}
