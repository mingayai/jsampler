export class AudioEngine {
  constructor(contextFactory = () => new (window.AudioContext || window.webkitAudioContext)()) {
    this.contextFactory = contextFactory;
    this.context = null;
    this.buffer = null;
    this.voices = new Map();
  }

  getContext() {
    if (!this.context) this.context = this.contextFactory();
    return this.context;
  }

  async ensureContext() {
    const context = this.getContext();
    if (this.context.state === 'suspended') await this.context.resume();
    return context;
  }

  async decode(arrayBuffer) {
    const context = this.getContext();
    const copy = arrayBuffer.slice(0);
    return context.decodeAudioData(copy);
  }

  setBuffer(buffer) {
    this.stopAll();
    this.buffer = buffer;
  }

  async playSlice({
    sliceIndex,
    slices,
    inputId,
    mono = true,
    gate = false,
    through = false
  }) {
    if (!this.buffer || sliceIndex < 0 || sliceIndex >= slices.length) return null;
    const context = await this.ensureContext();
    if (mono) this.stopAll();

    const start = slices[sliceIndex];
    const end = through
      ? this.buffer.duration
      : (slices.find((time) => time > start + 0.000001) ?? this.buffer.duration);
    if (start >= this.buffer.duration || end <= start) return null;

    const source = context.createBufferSource();
    const gain = context.createGain();
    const voiceId = `${inputId}:${crypto.randomUUID()}`;

    source.buffer = this.buffer;
    gain.gain.setValueAtTime(0, context.currentTime);
    gain.gain.linearRampToValueAtTime(1, context.currentTime + 0.005);
    source.connect(gain).connect(context.destination);
    source.start(0, start);

    if (!gate) {
      source.stop(context.currentTime + Math.max(0.001, end - start));
    }

    const voice = { id: voiceId, inputId, source, gain, sliceIndex };
    this.voices.set(voiceId, voice);
    source.onended = () => this.voices.delete(voiceId);
    return voice;
  }

  stopInput(inputId) {
    for (const [voiceId, voice] of this.voices) {
      if (voice.inputId !== inputId) continue;
      this.#stopVoice(voiceId, voice);
    }
  }

  stopAll() {
    for (const [voiceId, voice] of this.voices) {
      this.#stopVoice(voiceId, voice);
    }
  }

  #stopVoice(voiceId, voice) {
    try {
      voice.source.stop();
    } catch {
      // The voice may already have ended.
    }
    this.voices.delete(voiceId);
  }
}
