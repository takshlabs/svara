import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Worker } from "node:worker_threads";
import { transitionPlan } from "../src/grid.mjs";
import { rate } from "./mix.mjs";
import { pcm } from "./dsp.mjs";

async function decode(path, start, length, signal) {
  // Seek after opening the input. Decode through the cue so that variable
  // bitrate files use the same timeline as the analysis pass.
  const { stdout } = await promisify(execFile)(
    "ffmpeg",
    [
      "-v",
      "error",
      "-nostdin",
      "-protocol_whitelist",
      "file",
      "-format_whitelist",
      "aac,aiff,flac,mov,mp3,ogg,wav,wv,asf,ape,caf",
      "-i",
      path,
      "-ss",
      start.toFixed(7),
      "-t",
      (length + 0.1).toFixed(7),
      "-map",
      "0:a:0",
      "-vn",
      "-ac",
      "2",
      "-ar",
      String(rate),
      "-f",
      "f32le",
      "pipe:1",
    ],
    // Output seeking decodes everything before the cue, so late cues in long mixes need more time.
    { encoding: "buffer", signal, timeout: 30000 + Math.ceil(start * 20), maxBuffer: 52 * 1024 * 1024, windowsHide: true },
  );
  return pcm(stdout);
}
export function validateTransition(a, b, options) {
  const valid = (t, value) =>
    value === undefined ||
    (Number.isFinite(value) && value >= 0 && value < t.duration);
  const validSeconds = (value, max) => value === undefined || Number.isFinite(value) && value >= 0.25 && value <= max;
  if (
    !options ||
    Object.keys(options).some(
      (k) =>
        ![
          "bars",
          "fadeSeconds",
          "tailSeconds",
          "sync",
          "tail",
          "target",
          "nudge",
          "bass",
          "startA",
          "startB",
          "exactCues",
        ].includes(k),
    ) ||
    (options.exactCues !== undefined && typeof options.exactCues !== "boolean") ||
    typeof options.sync !== "boolean" ||
    typeof options.bass !== "boolean" ||
    !Number.isFinite(options.nudge ?? 0) ||
    Math.abs(options.nudge ?? 0) > 250 ||
    !Number.isInteger(options.bars) || options.bars < 1 || options.bars > 32 ||
    !Number.isInteger(options.tail) || options.tail < 1 || options.tail > 32 ||
    !validSeconds(options.fadeSeconds, 80) ||
    !validSeconds(options.tailSeconds, 120) ||
    !valid(a, options.startA) ||
    !valid(b, options.startB) ||
    (options.target !== null && !valid(b, options.target))
  )
    throw Error("Check the duration and cue times.");
  const plan = transitionPlan(a, b, options);
  if (!(
    plan.duration >= 0.25 &&
    plan.total > 0 &&
    plan.total <= 128 &&
    plan.speed >= 0.88 &&
    plan.speed <= 1.12
  ))
    throw Error("Select an earlier cue.");
  return plan;
}
export async function transition(library, { from, to, options }, res, decks) {
  const [a, b] = decks ?? [library.get(from), library.get(to)];
  const plan = validateTransition(a, b, options);
  const controller = new AbortController();
  let worker;
  const cancel = () => {
    controller.abort();
    worker?.terminate();
  };
  res.once("close", cancel);
  try {
    const sourceB = library.source(b);
    const { skip, speed } = plan;
    const [x, y, late] = await Promise.all([
      decode(
        library.source(a),
        plan.out - plan.lead,
        plan.lead + plan.duration,
        controller.signal,
      ),
      decode(
        sourceB,
        plan.incoming,
        (skip?.at ?? plan.total - plan.lead) * speed,
        controller.signal,
      ),
      skip &&
        decode(
          sourceB,
          plan.incoming + (skip.at + skip.omitted) * speed,
          (plan.total - plan.lead - skip.at) * speed,
          controller.signal,
        ),
    ]);
    controller.signal.throwIfAborted();
    const { levels, output, colors } = await new Promise((resolve, reject) => {
      worker = new Worker(new URL("./mix.mjs", import.meta.url), {
        workerData: { a: x, b: y, late, plan },
        transferList: [x.buffer, y.buffer, ...(late ? [late.buffer] : [])],
      });
      worker.once("message", resolve);
      worker.once("error", reject);
      worker.once("exit", () => reject(Error("Render stopped")));
    });
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("X-Sample-Rate", rate);
    const { out, incoming, duration, lead, total } = plan;
    res.setHeader("X-Transition-Timing", JSON.stringify({ out, incoming, duration, speed, lead, total, skip }));
    res.setHeader("X-Levels", Buffer.from(levels).toString("base64"));
    if (colors?.length === 2) res.setHeader("X-Wave-Colors", colors.join(","));
    res.end(Buffer.from(output.buffer));
  } catch (error) {
    if (!res.destroyed)
      throw Error(
        error.message.startsWith("Audio ends")
          ? error.message
          : "Cannot render the preview. Check both source files.",
      );
  } finally {
    res.off("close", cancel);
    cancel();
  }
}
