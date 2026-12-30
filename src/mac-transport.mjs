// Use the same deck controls and events as the WebKit transport.
export class MacTransport extends EventTarget {
  native = true;
  dataset = {};
  src = "";
  paused = true;
  seeking = false;
  readyState = 0;
  playbackRate = 1;
  error = "";
  frameSpace = null;
  #id = "";
  #generation = 0;
  #revision = 0;
  #seekRevision = 0;
  #seconds = 0;
  #clockAt = 0;
  #playFloor = 0;
  #clockOffset = 0;
  #running = false;
  #duration = 0;
  #volume = 0.72;
  #loop = false;
  #timer = null;
  #busy = false;
  #dirty = false;

  constructor(bridge) {
    super();
    this.bridge = bridge;
  }

  get duration() { return this.#duration; }
  get currentTime() {
    if (!this.#running) return this.#seconds;
    const elapsed = Math.min(0.12, (performance.now() - this.#clockAt) / 1000 + this.#clockOffset);
    return Math.max(this.#playFloor, Math.min(this.#duration, this.#seconds + elapsed));
  }
  set currentTime(seconds) {
    if (!Number.isFinite(seconds)) return;
    this.#seconds = Math.max(0, this.readyState ? Math.min(seconds, this.#duration) : seconds);
    this.#playFloor = this.#seconds;
    this.#seekRevision++;
    this.#revision++;
    this.#running = false;
    this.seeking = true;
    this.#emit("seeking");
    this.#send();
  }
  get volume() { return this.#volume; }
  set volume(value) {
    this.#volume = value;
    this.#send();
  }
  get loop() { return this.#loop; }
  set loop(value) {
    this.#loop = value;
    this.#send();
  }

  removeAttribute(name) {
    if (name === "src") this.src = "";
  }
  load() {
    this.#id = this.src ? this.dataset.id : "";
    this.#generation++;
    this.#revision++;
    this.#seekRevision++;
    this.#seconds = 0;
    this.#playFloor = 0;
    this.#duration = 0;
    this.frameSpace = null;
    this.#running = false;
    this.error = "";
    this.paused = true;
    this.seeking = false;
    this.readyState = 0;
    this.#emit("emptied");
    this.#send();
  }
  async play() {
    if (!this.#id || !this.paused) return;
    if (this.error) {
      const seconds = this.#seconds;
      this.load();
      this.currentTime = seconds;
    }
    this.#playFloor = this.readyState && this.#seconds >= this.#duration ? 0 : this.#seconds;
    this.paused = false;
    this.#revision++;
    this.#emit("play");
    this.#send();
  }
  pause() {
    if (this.paused) return;
    this.#seconds = this.currentTime;
    this.#running = false;
    this.paused = true;
    this.#revision++;
    this.#emit("pause");
    this.#send();
  }
  #emit(type) {
    this.dispatchEvent(new Event(type));
  }

  #send() {
    this.#dirty = true;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    if (!this.#busy) {
      this.#busy = true;
      queueMicrotask(() => this.#update());
    }
  }

  #fail(message) {
    const position = { seconds: this.currentTime, resume: !this.paused };
    this.error = message;
    this.paused = true;
    this.#running = false;
    this.seeking = false;
    this.#emit("pause");
    this.#emit("timeupdate");
    this.dispatchEvent(new CustomEvent("error", { detail: position }));
  }

  async #update() {
    this.#timer = null;
    this.#busy = true;
    const generation = this.#generation;
    const revision = this.#revision;
    const sent = performance.now();
    let waiting = false;
    try {
      const command = this.#dirty ? {
        generation,
        revision,
        seekRevision: this.#seekRevision,
        id: this.#id,
        seconds: this.#seconds,
        playing: !this.paused,
        loop: this.#loop,
        volume: this.#volume,
      } : null;
      this.#dirty = false;
      const state = await this.bridge.postMessage(command);
      if (generation !== this.#generation || revision !== this.#revision) return;
      if (!this.#id) return;
      if (state.error) this.#fail(state.error);
      else {
        waiting = state.generation !== generation || state.revision !== revision;
        if (!waiting) this.#apply(state, Math.min(0.015, (performance.now() - sent) / 2000));
      }
    } catch {
      if (generation === this.#generation && revision === this.#revision)
        this.#fail("Cannot connect to native audio. Reopen Srāva to try again.");
    } finally {
      this.#busy = false;
      if (this.#dirty) this.#send();
      else if (waiting || (this.#id && !this.paused))
        this.#timer = setTimeout(() => this.#update(), 25);
    }
  }

  #apply(state, bridgeDelay) {
    const wasReady = this.readyState > 0;
    const wasRunning = this.#running;
    if (!wasReady) this.frameSpace = {
      token: state.waveform,
      sampleRate: state.sampleRate,
      totalFrames: state.totalFrames,
    };
    this.#duration = state.totalFrames / state.sampleRate;
    this.#seconds = state.frame / state.sampleRate;
    if (wasRunning && this.#seconds < this.#playFloor) this.#playFloor = 0;
    this.#clockAt = performance.now();
    this.#clockOffset = state.clockOffset + bridgeDelay;
    this.readyState = 4;
    this.#running = state.playing && !this.paused;
    if (!wasReady) this.#emit("loadedmetadata");
    if (this.seeking) {
      this.seeking = false;
      this.#emit("seeked");
    }
    if (!this.paused && state.ended && !this.#running) {
      this.paused = true;
      this.#emit("pause");
      this.#emit("ended");
    } else if (!wasRunning && this.#running) {
      this.#emit("playing");
    }
    this.#emit("timeupdate");
  }
}
