// Sound vectors as stored with each track: { model, v }, where v is the unit vector
// scaled so its largest part is ±127, rounded to bytes and base64 encoded. That is
// 684 characters for CLAP's 512 dimensions, and the direction (all that cosine
// similarity uses) survives to about 0.9999.
export const soundModel = "clap-htsat-unfused@3x10s";

const toBase64 = (bytes) =>
  globalThis.Buffer
    ? globalThis.Buffer.from(
        bytes.buffer,
        bytes.byteOffset,
        bytes.length,
      ).toString("base64")
    : btoa(String.fromCharCode(...bytes));
const fromBase64 = (text) =>
  globalThis.Buffer
    ? new Uint8Array(globalThis.Buffer.from(text, "base64"))
    : Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export function encodeVector(vector) {
  let max = 0;
  for (const x of vector) max = Math.max(max, Math.abs(x));
  const q = new Int8Array(vector.length);
  if (max > 0)
    for (let i = 0; i < q.length; i++)
      q[i] = Math.round((vector[i] / max) * 127);
  return toBase64(new Uint8Array(q.buffer));
}

export function decodeVector(text) {
  const bytes = fromBase64(text);
  const q = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length);
  let s = 0;
  for (const x of q) s += x * x;
  const n = Math.sqrt(s) || 1;
  return Float32Array.from(q, (x) => x / n);
}

// The track's vector, or undefined when it has none from the current model.
export function trackVector(track) {
  const s = track?.sound;
  return s?.model === soundModel && typeof s.v === "string"
    ? decodeVector(s.v)
    : undefined;
}
