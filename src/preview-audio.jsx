import { useEffect, useRef, useState } from "react";
import { clamp } from "./music.mjs";
import { latch } from "./preview-controls.mjs";

function peaks(encoded) {
  const data = atob(encoded || "");
  return [0, 320].map((start) =>
    btoa(
      Array.from(data.slice(start, start + 320), (char) =>
        String.fromCharCode(Math.round(100 * Math.sqrt(char.charCodeAt(0) / 255))),
      ).join(""),
    ),
  );
}

// Blend the last 4 ms into the pre-roll of the first beat. This removes
// the wrap click without moving the attack or shortening the loop.
function loopBuffer(input, region) {
  const { sampleRate, numberOfChannels } = input;
  const start = Math.round(region.start * sampleRate);
  const length = Math.min(input.length, Math.round(region.end * sampleRate)) - start;
  const buffer = new AudioBuffer({ length, numberOfChannels, sampleRate });
  const blend = Math.min(length, Math.round(0.004 * sampleRate));
  for (let ch = 0; ch < numberOfChannels; ch++) {
    const data = input.getChannelData(ch);
    const output = buffer.getChannelData(ch);
    output.set(data.subarray(start, start + length));
    for (let i = 0; i < blend; i++) {
      const weight = (1 - Math.cos((Math.PI * (i + 1)) / blend)) / 2;
      const j = length - blend + i;
      output[j] += weight * ((data[start - blend + i] || 0) - output[j]);
    }
  }
  return buffer;
}

// One Web Audio clock for both lanes. The audio thread owns the loop points.
// RAF only reads the clock, so a slow display cannot stretch a loop.
export function usePreviewAudio({ audio, plan, marks, a, b, options, ready, audition }) {
  const { total, beat } = plan;
  const [state, setState] = useState(audition ? "loading" : "");
  const [position, setPosition] = useState(0);
  const [loop, setLoop] = useState(null);
  const [levels, setLevels] = useState(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const ctx = useRef(null),
    source = useRef(null),
    buffer = useRef(null),
    timer = useRef();
  const intent = useRef(audition ? 0 : null);
  const drag = useRef(null);
  const isPlaying = state === "playing";
  const loading = state === "loading";
  function context() {
    ctx.current ??= new AudioContext({ latencyHint: "interactive" });
    if (ctx.current.state !== "running")
      ctx.current.resume().catch(() => {
        stop();
        setError("Enable audio playback and try again.");
      });
    return ctx.current;
  }
  function clear() {
    cancelAnimationFrame(timer.current);
    const current = source.current;
    if (!current) return;
    const { node, gain } = current;
    const now = ctx.current.currentTime;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(0, now + 0.006);
    node.onended = () => node.disconnect();
    node.stop(now + 0.007);
    source.current = null;
  }
  function stop(value = 0) {
    clear();
    intent.current = null;
    setPosition(value);
    setState("");
    if (value === 0 || value >= total) setLoop(null);
  }
  function play(offset, region = loop, grain = false) {
    if (!buffer.current) return;
    const c = context();
    clear();
    const node = c.createBufferSource(),
      volume = c.createGain();
    node.buffer = region && !grain ? loopBuffer(buffer.current, region) : buffer.current;
    const start = c.currentTime + 0.006;
    const gain = volume.gain;
    gain.setValueAtTime(0, start);
    gain.linearRampToValueAtTime(audio.current.volume, start + 0.005);
    node.connect(volume).connect(c.destination);
    source.current = { node, gain };
    if (grain) {
      // Audition a short slice while the pointer is moving, even when paused.
      gain.setValueAtTime(audio.current.volume, start + 0.052);
      gain.linearRampToValueAtTime(0, start + 0.078);
      node.onended = () => {
        node.disconnect();
        if (source.current?.node === node) source.current = null;
      };
      node.start(start, offset, 0.08);
      return;
    }
    intent.current = null;
    const from = offset >= total - 0.01 ? 0 : offset;
    if (region) node.loop = true;
    node.onended = () => {
      node.disconnect();
      if (source.current?.node === node) {
        source.current = null;
        stop(total);
      }
    };
    node.start(start, region ? Math.max(0, from - region.start) : from);
    setState("playing");
    function tick() {
      let value = from + Math.max(0, c.currentTime - start);
      if (region) value = region.start + ((value - region.start) % node.buffer.duration);
      setPosition(Math.min(total, value));
      timer.current = requestAnimationFrame(tick);
    }
    tick();
  }
  function start() {
    try {
      context();
      if (buffer.current) play(position);
      else {
        intent.current = position;
        setState("loading");
        if (error) setRetry((n) => n + 1);
      }
    } catch (e) {
      setError(e.message);
    }
  }
  useEffect(() => {
    audio.current.pause();
    if (audition) start();
    return () => {
      clear();
      ctx.current?.close();
    };
  }, []);
  useEffect(() => {
    if (!ready) return;
    const control = new AbortController();
    const signal = control.signal;
    const prepare = async () => {
      try {
        if (plan.duration < 0.25) throw Error("Select an earlier cue.");
        const res = await fetch("/transition", {
          method: "POST",
          headers: { "X-Taal": "1" },
          signal,
          body: JSON.stringify({ from: a.id, to: b.id, options, checkGrid: true }),
        });
        if (!res.ok) throw Error((await res.json()).error);
        const timing = JSON.parse(res.headers.get("X-Transition-Timing"));
        if (
          !timing ||
          ["out", "incoming", "duration", "speed", "lead", "total"].some(
            (key) => Math.abs(timing[key] - plan[key]) > 0.00001,
          ) ||
          JSON.stringify(timing.skip) !== JSON.stringify(plan.skip)
        ) {
          await res.body?.cancel();
          throw Error("The grid changed. Open the preview again.");
        }
        const pcm = new Float32Array(await res.arrayBuffer());
        if (signal.aborted) return;
        const rendered = new AudioBuffer({
          length: pcm.length / 2,
          numberOfChannels: 2,
          sampleRate: Number(res.headers.get("X-Sample-Rate")),
        });
        if (Math.abs(rendered.duration - total) > 0.001)
          throw Error("The grid changed. Open the preview again.");
        for (let k = 0; k < 2; k++) {
          const channel = rendered.getChannelData(k);
          for (let i = 0; i < channel.length; i++) channel[i] = pcm[2 * i + k];
        }
        buffer.current = rendered;
        setLevels({
          peaks: peaks(res.headers.get("X-Levels")),
          colors: res.headers.get("X-Wave-Colors")?.split(","),
        });
        if (intent.current !== null) play(Math.min(intent.current, total));
      } catch (e) {
        if (signal.aborted) return;
        stop();
        setError(e.message);
      }
    };
    setError("");
    setPosition((value) => Math.min(value, total));
    const id = setTimeout(prepare, 65);
    return () => {
      clearTimeout(id);
      control.abort();
    };
  }, [ready, options, retry]);
  function invalidate(keep) {
    const resume = keep && (isPlaying || loading);
    clear();
    buffer.current = null;
    setLevels(null);
    setLoop(null);
    setPosition(keep ? Math.min(position, plan.lead + plan.duration) : 0);
    setState(resume ? "loading" : "");
    intent.current = resume ? Math.min(position, plan.lead + plan.duration) : null;
  }
  function seek(value) {
    if (value >= total - 0.01) return stop(total);
    const region = loop && value >= loop.start && value < loop.end ? loop : null;
    setLoop(region);
    if (isPlaying) play(value, region);
    else {
      if (loading) intent.current = value;
      setPosition(value);
    }
  }
  function scrub(raw, free, phase) {
    if (phase === "begin") {
      drag.current = { resume: isPlaying || loading, last: -1, at: -Infinity };
      stop(position);
      setLoop(null);
      return;
    }
    const d = drag.current;
    if (!d) return;
    const value = clamp(free ? raw : latch(marks, raw, beat), 0, total);
    setPosition(value);
    if (phase === "end") {
      clear();
      drag.current = null;
      if (d.resume && value < total - 0.01) {
        if (buffer.current) play(value, null);
        else {
          intent.current = value;
          setState("loading");
        }
      }
    } else if (value !== d.last && performance.now() - d.at > 26) {
      d.at = performance.now();
      d.last = value;
      play(value, null, true);
    }
  }
  function repeat(region) {
    setLoop(region);
    const next = region && (position < region.start || position >= region.end) ? region.start : position;
    if (isPlaying) play(next, region);
    else setPosition(next);
  }
  return { position, loop, levels, error, isPlaying, loading, start, stop, seek, scrub, repeat, invalidate };
}
