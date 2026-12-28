import { createHash } from "node:crypto";
import { fileName, fileSize } from "../src/portable.mjs";

export function base32(bytes) {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let value = 0,
    bits = 0,
    output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      output += alphabet[(value >>> bits) & 31];
    }
  }
  if (bits) output += alphabet[(value << (5 - bits)) & 31];
  return output;
}

export function computeSid(track, size = fileSize(track)) {
  if (track.demo) return "d" + track.id;
  const name = fileName(track.path);
  if (!name || !Number.isFinite(size)) return "u" + track.id;
  const hash = createHash("sha256")
    .update(name + "\0" + size)
    .digest();
  return "f" + base32(hash).slice(0, 26);
}
