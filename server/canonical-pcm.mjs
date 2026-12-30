import { stat } from "node:fs/promises";
import { formats, run } from "./processes.mjs";

// Decode from the start of the selected stream so the demuxer and decoder
// apply presentation edits and padding before we count the PCM frames.
export async function decodeCanonicalPCM(source, destination, signal, maxBytes) {
  const input = ["-protocol_whitelist", "file", "-format_whitelist", formats];
  const { stdout } = await run("ffprobe", [
    "-v", "error", ...input, "-select_streams", "a:0",
    "-show_entries", "stream=sample_rate,channels", "-of", "json", source,
  ], { signal, timeout: 30000 });
  const stream = JSON.parse(stdout).streams?.[0];
  const sampleRate = Number(stream?.sample_rate);
  const channels = Number(stream?.channels);
  if (!Number.isSafeInteger(sampleRate) || sampleRate < 1 ||
      !Number.isSafeInteger(channels) || channels < 1) {
    throw Error("The source has no usable audio stream.");
  }

  await run("ffmpeg", [
    "-v", "error", "-nostdin", "-n", ...input, "-i", source, "-map", "0:a:0",
    "-ar", String(sampleRate), "-ac", String(channels), "-c:a", "pcm_f32le",
    ...(maxBytes ? ["-fs", String(maxBytes)] : []), "-f", "f32le", destination,
  ], { signal, timeout: 30 * 60 * 1000 });
  const { size } = await stat(destination);
  if (maxBytes && size >= maxBytes) throw Error("This track exceeds the native audio buffer limit.");
  const totalFrames = size / (channels * Float32Array.BYTES_PER_ELEMENT);
  if (!Number.isSafeInteger(totalFrames) || totalFrames < 1)
    throw Error("The decoded audio has an incomplete PCM frame.");
  return { sampleRate, channels, totalFrames };
}
