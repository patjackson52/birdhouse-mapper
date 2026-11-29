/** Bound streamed artifacts before parsing or hashing; Content-Length alone
 * cannot constrain a decoded, chunked or incorrectly advertised response. */
export async function boundedPublicBytes(response: Response, limit: number): Promise<Uint8Array> {
  const advertised = response.headers.get('content-length');
  if (advertised !== null && (!/^\d+$/.test(advertised) || Number(advertised) > limit)) {
    await response.body?.cancel(); throw Error('Public artifact exceeds bound');
  }
  const reader = response.body?.getReader();
  if (!reader) throw Error('Empty public artifact');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw Error('Public artifact exceeds bound');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined); throw error;
  } finally { reader.releaseLock(); }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result;
}
