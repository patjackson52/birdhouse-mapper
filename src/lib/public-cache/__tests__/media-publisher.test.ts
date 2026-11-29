// @vitest-environment node
import { expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { NativeArtifactWriter } from '../artifact-writer';
import { prepareNativeMedia } from '../media-publisher';
import { publicDigest } from '../native-contract';
import { view } from './fixture';

it.each(['png','avif'] as const)('preserves %s raster bytes and replaces published storage URLs without fetching foreign hosts or retaining signed authority', async format => {
  const source = view(); source.photoUrls = {};
  const bytes = new Uint8Array(format === 'png' ? await readFile('public/defaults/logos/icon-192.png') :
    await sharp({create:{width:2,height:2,channels:3,background:'#ffffff'}}).avif().toBuffer());
  const mime = format === 'avif' ? 'image/avif' : 'image/png';
  const imageHash = await publicDigest(bytes), version = 'd'.repeat(64);
  const photoPath = source.rows.photos[0].storage_path;
  source.config.customMap = { url: 'https://source.example/storage/v1/object/public/vault-public/map.png',
    bounds: { southWest: { lat: 0, lng: 0 }, northEast: { lat: 1, lng: 1 } }, rotation: 0, opacity: 1 };
  source.knowledge[0].body_html = '<img src="https://source.example/storage/v1/object/sign/vault-private/secret.png?token=private-capability">' +
    '<img src="https://public.example/image.png">';
  const stored = new Map<string, Uint8Array>();
  const writer = new NativeArtifactWriter('F'.repeat(40), async (input, init) => {
    const request = new Request(input, init), url = new URL(request.url);
    expect(url.host).toBe('fairbanks-eagle-update-cache.patjackson52.workers.dev');
    expect(request.headers.get('authorization')).toBe('Bearer ' + 'F'.repeat(40));
    if (url.pathname.includes('/source/')) return new Response(null, { status: 404 });
    expect(request.method).toBe('POST');
    const raw = new Uint8Array(await request.arrayBuffer());
    const hash = url.pathname.split('/').pop()!; expect(await publicDigest(raw)).toBe(hash);
    stored.set(hash, raw); return new Response(null, { status: 204 });
  });
  let downloads = 0;
  const refs = await prepareNativeMedia(source, 'https://api-fixture.run.app', async (_bucket, path, photo) => {
    expect(path === photoPath ? photo : null).toBe(photo);
    return { version, type: mime, bytes: bytes.length, hosts: ['source.example'] };
  }, writer, async input => {
    downloads++; expect(new URL(String(input)).host).toBe('api-fixture.run.app');
    return new Response(new Uint8Array(bytes), { headers: { 'content-type': mime } });
  });
  expect(downloads).toBe(2); expect(stored.get(imageHash)).toEqual(bytes);
  expect(refs.some(ref => ref.hash === imageHash && ref.bytes === bytes.length)).toBe(true);
  expect(source.photoUrls[photoPath]).toBe('/public/ui/media/' + imageHash);
  expect(source.config.customMap.url).toBe('/public/ui/media/' + imageHash);
  expect(source.knowledge[0].body_html).toContain('/public/ui/media/unavailable');
  expect(source.knowledge[0].body_html).toContain('https://public.example/image.png');
  expect(JSON.stringify(source)).not.toMatch(/private-capability|vault-private|secret\.png/);
});

it('removes ineligible photos and reuses acknowledged media versions without downloading their bodies', async () => {
  const source = view(); source.photoUrls = {};
  let downloads = 0, sources = 0;
  const writer = new NativeArtifactWriter('F'.repeat(40), async (input) => {
    if (String(input).includes('/source/')) { sources++; return Response.json({ hash: 'a'.repeat(64), type: 'image/png', bytes: 100 }); }
    return new Response(null, { status: 204 });
  });
  await prepareNativeMedia(source, 'https://api-fixture.run.app', async () => null, writer, async () => { downloads++; throw Error('No download allowed'); });
  expect(source.rows.photos).toEqual([]); expect(downloads).toBe(0); expect(sources).toBe(0);
  const current = view(); current.photoUrls = {};
  await prepareNativeMedia(current, 'https://api-fixture.run.app', async () => ({ version: 'd'.repeat(64), type: 'image/png', bytes: 100, hosts: [] }), writer,
    async () => { downloads++; throw Error('No download allowed'); });
  expect(downloads).toBe(0); expect(sources).toBe(1); expect(current.rows.photos.length).toBe(1);
});
