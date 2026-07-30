const TRANSPORT_STATES = Object.freeze({
  IDLE: 'idle',
  COUNT_IN: 'countIn',
  RECORDING: 'recording',
  PLAYING: 'playing'
});

export class Sequencer {
  constructor({
    now = () => performance.now(),
    setTimer = (callback, delay) => setTimeout(callback, delay),
    clearTimer = (timer) => clearTimeout(timer),
    maxRecordMs = 30_000,
    onChange = () => {}
  } = {}) {
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.maxRecordMs = maxRecordMs;
    this.onChange = onChange;
    this.state = TRANSPORT_STATES.IDLE;
    this.events = [];
    this.recordStartedAt = 0;
    this.timers = new Set();
  }

  startRecording({ countInBeats = 0, beatMs = 500, onCount = () => {} } = {}) {
    this.stop();
    this.events = [];
    this.#emit();

    if (countInBeats <= 0) {
      this.#beginRecording();
      return;
    }

    this.state = TRANSPORT_STATES.COUNT_IN;
    this.#emit();
    let remaining = countInBeats;
    onCount(remaining);

    const tick = () => {
      if (this.state !== TRANSPORT_STATES.COUNT_IN) return;
      remaining -= 1;
      onCount(remaining);
      if (remaining <= 0) {
        this.#beginRecording();
      } else {
        this.#schedule(tick, beatMs);
      }
    };
    this.#schedule(tick, beatMs);
  }

  recordSlice(sliceIndex) {
    if (this.state !== TRANSPORT_STATES.RECORDING) return null;
    const event = {
      id: crypto.randomUUID(),
      timeSec: (this.now() - this.recordStartedAt) / 1000,
      sliceIndex
    };
    this.events.push(event);
    this.#emit();
    return event;
  }

  play(onEvent) {
    if (this.events.length === 0) return false;
    this.stop();
    this.state = TRANSPORT_STATES.PLAYING;
    this.#emit();

    const ordered = [...this.events].sort((a, b) => a.timeSec - b.timeSec);
    for (const event of ordered) {
      this.#schedule(() => {
        if (this.state === TRANSPORT_STATES.PLAYING) onEvent(event);
      }, event.timeSec * 1000);
    }
    const endMs = ordered.at(-1).timeSec * 1000 + 250;
    this.#schedule(() => this.stop(), endMs);
    return true;
  }

  moveEvent(id, timeSec) {
    const event = this.events.find((candidate) => candidate.id === id);
    if (!event) return false;
    event.timeSec = Math.max(0, timeSec);
    this.events.sort((a, b) => a.timeSec - b.timeSec);
    this.#emit();
    return true;
  }

  clear() {
    this.stop();
    this.events = [];
    this.#emit();
  }

  stop() {
    for (const timer of this.timers) this.clearTimer(timer);
    this.timers.clear();
    if (this.state !== TRANSPORT_STATES.IDLE) {
      this.state = TRANSPORT_STATES.IDLE;
      this.#emit();
    }
  }

  #beginRecording() {
    if (
      this.state !== TRANSPORT_STATES.COUNT_IN &&
      this.state !== TRANSPORT_STATES.IDLE
    ) {
      return;
    }
    this.state = TRANSPORT_STATES.RECORDING;
    this.recordStartedAt = this.now();
    this.#emit();
    this.#schedule(() => {
      if (this.state === TRANSPORT_STATES.RECORDING) this.stop();
    }, this.maxRecordMs);
  }

  #schedule(callback, delay) {
    const timer = this.setTimer(() => {
      this.timers.delete(timer);
      callback();
    }, Math.max(0, delay));
    this.timers.add(timer);
    return timer;
  }

  #emit() {
    this.onChange({
      state: this.state,
      events: this.events.map((event) => ({ ...event }))
    });
  }
}

export { TRANSPORT_STATES };
