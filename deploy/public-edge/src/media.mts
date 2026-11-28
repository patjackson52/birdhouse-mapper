export async function readWebp(request: Request) {
  const limit = 1_048_576;
  const declared = request.headers.get("content-length");
  if (
    request.headers.get("content-type") !== "image/webp" ||
    !request.body ||
    (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit))
  )
    return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  if ((declared !== null && Number(declared) !== size) || size < 20)
    return null;
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  const view = new DataView(bytes.buffer);
  const tag = (i: number) => String.fromCharCode(...bytes.subarray(i, i + 4));
  if (
    tag(0) !== "RIFF" ||
    tag(8) !== "WEBP" ||
    view.getUint32(4, true) + 8 !== size
  )
    return null;
  let pixels = false;
  for (offset = 12; offset < size; ) {
    if (offset + 8 > size) return null;
    const kind = tag(offset),
      length = view.getUint32(offset + 4, true);
    if (!["VP8 ", "VP8L", "VP8X", "ALPH"].includes(kind) || !length)
      return null;
    if (kind === "VP8 " || kind === "VP8L") pixels = true;
    offset += 8 + length + (length % 2);
  }
  return pixels && offset === size ? bytes : null;
}
