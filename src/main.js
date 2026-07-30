import './styles.css';
import { AudioEngine } from './audio/audio-engine.js';
import {
  buildAnalysis,
  createWaveformPeaks,
  detectSlices
} from './audio/slice-detector.js';
import {
  KEY_MAP,
  SLICES_PER_BANK,
  bankCount,
  isEditableTarget,
  sliceForKey
} from './core/input-map.js';
import { Sequencer, TRANSPORT_STATES } from './core/sequencer.js';
import { getCapabilities, importYouTubeAudio } from './api/imports.js';
import {
  drawTimeline,
  drawWaveform,
  nearestSliceIndex,
  timelineEventAt
} from './ui/canvas-renderer.js';

const DEFAULT_TRACK = Object.freeze({
  url: '/audio/default-track.mp3',
  name: 'Al Green singing People Get Ready'
});

const select = (selector) => document.querySelector(selector);
const elements = {
  status: select('#appStatus'),
  statusText: select('#appStatusText'),
  file: select('#audioFile'),
  drop: select('#dropZone'),
  fileName: select('#fileName'),
  fileDetails: select('#fileDetails'),
  youtubeSection: select('#youtubeImport'),
  youtubeForm: select('#youtubeForm'),
  youtubeUrl: select('#youtubeUrl'),
  youtubeFormat: select('#youtubeFormat'),
  youtubeStart: select('#youtubeStart'),
  youtubeDuration: select('#youtubeDuration'),
  rightsConfirmed: select('#rightsConfirmed'),
  youtubeSubmit: select('#youtubeSubmit'),
  youtubeStatus: select('#youtubeStatus'),
  waveform: select('#waveform'),
  waveEmpty: select('#waveEmpty'),
  startPosition: select('#startPosition'),
  startValue: select('#startValue'),
  sensitivity: select('#sensitivity'),
  sensitivityValue: select('#sensitivityValue'),
  gate: select('#gateMode'),
  mono: select('#monoMode'),
  through: select('#throughMode'),
  previousBank: select('#previousBank'),
  nextBank: select('#nextBank'),
  bankStatus: select('#bankStatus'),
  padGrid: select('#padGrid'),
  bpm: select('#bpm'),
  timeSignature: select('#timeSignature'),
  countIn: select('#countIn'),
  grid: select('#grid'),
  metronome: select('#metronome'),
  metronomePulse: select('#metronomePulse'),
  record: select('#record'),
  playPattern: select('#playPattern'),
  clearPattern: select('#clearPattern'),
  stopAll: select('#stopAll'),
  transportState: select('#transportState'),
  timeline: select('#timeline'),
  timelineHint: select('#timelineHint')
};

const audio = new AudioEngine();
const state = {
  buffer: null,
  analysis: null,
  peaks: null,
  slices: [],
  bank: 0,
  sensitivity: 1,
  startFraction: 0,
  heldKeys: new Map(),
  activePointers: new Map(),
  loadToken: 0,
  importController: null,
  metronomeTimer: null,
  metronomeBeat: 0,
  timelineDrag: null
};

const sequencer = new Sequencer({
  onChange: updateTransport
});

function setStatus(message, tone = 'ready') {
  elements.statusText.textContent = message;
  elements.status.dataset.tone = tone;
}

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.floor(seconds % 60);
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

function recomputeSlices() {
  if (!state.analysis) {
    state.slices = [];
    renderAll();
    return;
  }
  const startTimeSec = state.startFraction * state.analysis.duration;
  state.slices = detectSlices(state.analysis, {
    sensitivity: state.sensitivity,
    startTimeSec
  });
  state.bank = Math.min(state.bank, bankCount(state.slices.length) - 1);
  renderAll();
}

async function loadAudioData(
  arrayBuffer,
  metadata,
  loadToken = ++state.loadToken
) {
  if (loadToken !== state.loadToken) return false;
  setStatus('Decoding audio…', 'busy');
  elements.fileName.textContent = metadata.name;
  elements.fileDetails.textContent = 'Decoding and analyzing transients…';

  try {
    const buffer = await audio.decode(arrayBuffer);
    if (loadToken !== state.loadToken) return false;
    audio.setBuffer(buffer);
    state.buffer = buffer;
    state.analysis = buildAnalysis(buffer);
    state.peaks = createWaveformPeaks(state.analysis.mono);
    state.startFraction = 0;
    state.bank = 0;
    elements.startPosition.value = '0';
    elements.startValue.textContent = '0%';
    sequencer.clear();
    recomputeSlices();

    elements.fileName.textContent = metadata.name;
    elements.fileDetails.textContent =
      `${buffer.numberOfChannels} channel${buffer.numberOfChannels === 1 ? '' : 's'} · ` +
      `${formatTime(buffer.duration)} · ${Math.round(buffer.sampleRate / 1000)} kHz`;
    setStatus(`${state.slices.length} slices ready`);
    return true;
  } catch (error) {
    if (loadToken !== state.loadToken) return false;
    console.error(error);
    state.buffer = null;
    state.analysis = null;
    state.peaks = null;
    state.slices = [];
    elements.fileName.textContent = 'Could not load audio';
    elements.fileDetails.textContent = error.message || 'This audio format could not be decoded.';
    setStatus('Audio load failed', 'error');
    renderAll();
    return false;
  }
}

async function loadLocalFile(file) {
  if (!file) return;
  const loadToken = ++state.loadToken;
  await loadAudioData(await file.arrayBuffer(), { name: file.name }, loadToken);
}

async function loadDefaultTrack() {
  const loadToken = state.loadToken;
  setStatus('Loading default track…', 'busy');
  elements.fileName.textContent = DEFAULT_TRACK.name;
  elements.fileDetails.textContent = 'Downloading the included sample…';

  try {
    const response = await fetch(DEFAULT_TRACK.url);
    if (!response.ok) {
      throw new Error(`Default track request failed with ${response.status}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    if (loadToken !== state.loadToken) return;
    const loaded = await loadAudioData(
      arrayBuffer,
      { name: DEFAULT_TRACK.name },
      loadToken
    );
    if (!loaded) {
      if (loadToken !== state.loadToken) return;
      throw new Error('The default track could not be decoded');
    }
  } catch (error) {
    console.error(error);
    if (!state.buffer) {
      elements.fileName.textContent = 'Default track unavailable';
      elements.fileDetails.textContent = 'Choose a local file or use the import service.';
      setStatus('Choose audio to start', 'error');
      renderAll();
    }
  }
}

function renderAll() {
  renderWaveform();
  renderPads();
  renderBank();
  renderTimeline();
  updateActions();
}

function renderWaveform() {
  const startTimeSec = state.analysis
    ? state.startFraction * state.analysis.duration
    : 0;
  drawWaveform(elements.waveform, {
    peaks: state.peaks,
    slices: state.slices,
    duration: state.buffer?.duration ?? 0,
    bank: state.bank,
    startTimeSec
  });
  elements.waveEmpty.hidden = Boolean(state.buffer);
  elements.waveform.setAttribute(
    'aria-label',
    state.buffer
      ? `Waveform with ${state.slices.length} detected slices. Bank ${state.bank + 1} is selected.`
      : 'Waveform. Load audio to view detected slices.'
  );
}

function renderPads() {
  const fragment = document.createDocumentFragment();
  KEY_MAP.forEach((key, keyIndex) => {
    const sliceIndex = state.bank * SLICES_PER_BANK + keyIndex;
    const button = document.createElement('button');
    button.className = 'slice-pad';
    button.type = 'button';
    button.dataset.key = key;
    button.dataset.sliceIndex = String(sliceIndex);
    button.disabled = sliceIndex >= state.slices.length;
    button.setAttribute(
      'aria-label',
      button.disabled
        ? `${key.toUpperCase()} key, no slice assigned`
        : `${key.toUpperCase()} key, play slice ${sliceIndex + 1}`
    );
    const keyLabel = document.createElement('span');
    keyLabel.className = 'pad-key';
    keyLabel.textContent = key.toUpperCase();
    const numberLabel = document.createElement('span');
    numberLabel.className = 'pad-number';
    numberLabel.textContent = button.disabled ? '—' : `Slice ${sliceIndex + 1}`;
    button.append(keyLabel, numberLabel);
    fragment.append(button);
  });
  elements.padGrid.replaceChildren(fragment);
}

function renderBank() {
  const total = bankCount(state.slices.length);
  const start = state.bank * SLICES_PER_BANK;
  const currentCount = Math.max(
    0,
    Math.min(SLICES_PER_BANK, state.slices.length - start)
  );
  elements.bankStatus.textContent =
    `Bank ${state.bank + 1} / ${total} · ${currentCount} slice${currentCount === 1 ? '' : 's'}`;
  elements.previousBank.disabled = !state.buffer || total <= 1;
  elements.nextBank.disabled = !state.buffer || total <= 1;
}

function renderTimeline() {
  const bpm = Number(elements.bpm.value) || 120;
  const beatsPerBar = Number(elements.timeSignature.value) || 4;
  const subdivision = Number(elements.grid.value) || 4;
  drawTimeline(elements.timeline, {
    events: sequencer.events,
    bpm,
    beatsPerBar,
    subdivision
  });
  elements.timelineHint.hidden = sequencer.events.length > 0;
  elements.timeline.setAttribute(
    'aria-label',
    sequencer.events.length
      ? `Sixteen-second pattern timeline with ${sequencer.events.length} events.`
      : 'Sixteen-second pattern timeline. No events recorded.'
  );
}

function updateTransport({ state: transportState = sequencer.state } = {}) {
  const labels = {
    [TRANSPORT_STATES.IDLE]: 'Idle',
    [TRANSPORT_STATES.COUNT_IN]: 'Count-in',
    [TRANSPORT_STATES.RECORDING]: 'Recording',
    [TRANSPORT_STATES.PLAYING]: 'Playing'
  };
  elements.transportState.textContent = labels[transportState];
  elements.transportState.dataset.state = transportState;
  elements.record.classList.toggle(
    'active',
    transportState === TRANSPORT_STATES.RECORDING ||
      transportState === TRANSPORT_STATES.COUNT_IN
  );
  elements.record.textContent =
    transportState === TRANSPORT_STATES.RECORDING ||
    transportState === TRANSPORT_STATES.COUNT_IN
      ? '■ Stop'
      : '● Record';
  elements.playPattern.textContent =
    transportState === TRANSPORT_STATES.PLAYING ? '■ Stop' : '▶ Play';
  renderTimeline();
  updateActions();
}

function updateActions() {
  const hasAudio = Boolean(state.buffer);
  const hasPattern = sequencer.events.length > 0;
  elements.record.disabled = !hasAudio;
  elements.playPattern.disabled = !hasAudio || !hasPattern;
  elements.clearPattern.disabled = !hasPattern;
  elements.stopAll.disabled =
    !hasAudio ||
    (audio.voices.size === 0 && sequencer.state === TRANSPORT_STATES.IDLE);
  elements.startPosition.disabled = !hasAudio;
  elements.sensitivity.disabled = !hasAudio;
}

function changeBank(direction) {
  const total = bankCount(state.slices.length);
  if (!state.buffer || total <= 1) return;
  state.bank = (state.bank + direction + total) % total;
  renderAll();
}

async function triggerSlice(
  sliceIndex,
  inputId,
  { gateMode = elements.gate.checked } = {}
) {
  if (sliceIndex < 0 || sliceIndex >= state.slices.length) return;
  sequencer.recordSlice(sliceIndex);
  await audio.playSlice({
    sliceIndex,
    slices: state.slices,
    inputId,
    mono: elements.mono.checked,
    gate: gateMode,
    through: elements.through.checked
  });
  setPadActive(sliceIndex, true, gateMode);
  updateActions();
}

function releaseInput(inputId, sliceIndex) {
  if (elements.gate.checked) audio.stopInput(inputId);
  setPadActive(sliceIndex, false);
  updateActions();
}

function setPadActive(sliceIndex, active, sustained = elements.gate.checked) {
  const pad = elements.padGrid.querySelector(`[data-slice-index="${sliceIndex}"]`);
  pad?.classList.toggle('active', active);
  if (active && !sustained) {
    setTimeout(() => pad?.classList.remove('active'), 130);
  }
}

function stopEverything() {
  audio.stopAll();
  sequencer.stop();
  for (const pad of elements.padGrid.querySelectorAll('.active')) {
    pad.classList.remove('active');
  }
  state.heldKeys.clear();
  state.activePointers.clear();
  updateActions();
}

async function playMetronomeClick(isAccent = false) {
  const context = await audio.ensureContext();
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.frequency.value = isAccent ? 1040 : 760;
  oscillator.type = 'square';
  gain.gain.setValueAtTime(0.0001, context.currentTime);
  gain.gain.exponentialRampToValueAtTime(
    isAccent ? 0.22 : 0.13,
    context.currentTime + 0.005
  );
  gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.075);
  oscillator.connect(gain).connect(context.destination);
  oscillator.start();
  oscillator.stop(context.currentTime + 0.08);
  elements.metronomePulse.classList.add('pulse');
  setTimeout(() => elements.metronomePulse.classList.remove('pulse'), 90);
}

function startMetronome() {
  stopMetronome();
  const tick = () => {
    if (!elements.metronome.checked) return;
    const beatsPerBar = Number(elements.timeSignature.value) || 4;
    playMetronomeClick(state.metronomeBeat % beatsPerBar === 0);
    state.metronomeBeat += 1;
  };
  tick();
  state.metronomeTimer = setInterval(
    tick,
    60_000 / (Number(elements.bpm.value) || 120)
  );
}

function stopMetronome() {
  clearInterval(state.metronomeTimer);
  state.metronomeTimer = null;
  state.metronomeBeat = 0;
  elements.metronomePulse.classList.remove('pulse');
}

elements.file.addEventListener('change', () => loadLocalFile(elements.file.files[0]));
for (const eventName of ['dragenter', 'dragover']) {
  elements.drop.addEventListener(eventName, (event) => {
    event.preventDefault();
    elements.drop.classList.add('dragover');
  });
}
for (const eventName of ['dragleave', 'drop']) {
  elements.drop.addEventListener(eventName, (event) => {
    event.preventDefault();
    elements.drop.classList.remove('dragover');
  });
}
elements.drop.addEventListener('drop', (event) => {
  loadLocalFile(event.dataTransfer?.files?.[0]);
});

elements.sensitivity.addEventListener('input', () => {
  state.sensitivity = Number(elements.sensitivity.value);
  elements.sensitivityValue.textContent = state.sensitivity.toFixed(2);
  recomputeSlices();
});
elements.startPosition.addEventListener('input', () => {
  state.startFraction = Number(elements.startPosition.value) / 1000;
  elements.startValue.textContent = `${Math.round(state.startFraction * 100)}%`;
  recomputeSlices();
});
elements.previousBank.addEventListener('click', () => changeBank(-1));
elements.nextBank.addEventListener('click', () => changeBank(1));

elements.padGrid.addEventListener('pointerdown', (event) => {
  const pad = event.target.closest('.slice-pad');
  if (!pad || pad.disabled) return;
  event.preventDefault();
  pad.setPointerCapture(event.pointerId);
  const sliceIndex = Number(pad.dataset.sliceIndex);
  const inputId = `pointer:${event.pointerId}`;
  state.activePointers.set(event.pointerId, { inputId, sliceIndex });
  triggerSlice(sliceIndex, inputId);
});
elements.padGrid.addEventListener('click', (event) => {
  if (event.detail !== 0) return;
  const pad = event.target.closest('.slice-pad');
  if (!pad || pad.disabled) return;
  const sliceIndex = Number(pad.dataset.sliceIndex);
  triggerSlice(sliceIndex, `accessible-pad:${sliceIndex}`);
});

function releasePointer(event) {
  const active = state.activePointers.get(event.pointerId);
  if (!active) return;
  releaseInput(active.inputId, active.sliceIndex);
  state.activePointers.delete(event.pointerId);
}

elements.padGrid.addEventListener('pointerup', releasePointer);
elements.padGrid.addEventListener('pointercancel', releasePointer);

elements.waveform.addEventListener('pointerdown', (event) => {
  if (!state.buffer) return;
  const rect = elements.waveform.getBoundingClientRect();
  const timeSec = ((event.clientX - rect.left) / rect.width) * state.buffer.duration;
  const sliceIndex = nearestSliceIndex(state.slices, timeSec);
  if (sliceIndex < 0) return;
  state.bank = Math.floor(sliceIndex / SLICES_PER_BANK);
  renderAll();
  const inputId = `waveform:${event.pointerId}`;
  state.activePointers.set(event.pointerId, { inputId, sliceIndex });
  elements.waveform.setPointerCapture(event.pointerId);
  triggerSlice(sliceIndex, inputId);
});
elements.waveform.addEventListener('pointerup', releasePointer);
elements.waveform.addEventListener('pointercancel', releasePointer);

window.addEventListener('keydown', (event) => {
  if (isEditableTarget(event.target) || event.repeat) return;
  const key = event.key.toLowerCase();
  if (key === 'escape') {
    stopEverything();
    return;
  }
  if (key === 'z' || key === 'x') {
    event.preventDefault();
    changeBank(key === 'z' ? -1 : 1);
    return;
  }
  const sliceIndex = sliceForKey(key, state.bank, state.slices.length);
  if (sliceIndex < 0) return;
  event.preventDefault();
  const inputId = `keyboard:${event.code}`;
  state.heldKeys.set(event.code, { inputId, sliceIndex });
  triggerSlice(sliceIndex, inputId);
});

window.addEventListener('keyup', (event) => {
  const active = state.heldKeys.get(event.code);
  if (!active) return;
  releaseInput(active.inputId, active.sliceIndex);
  state.heldKeys.delete(event.code);
});

elements.record.addEventListener('click', () => {
  if (sequencer.state !== TRANSPORT_STATES.IDLE) {
    sequencer.stop();
    return;
  }
  const bars = Number(elements.countIn.value);
  const beatsPerBar = Number(elements.timeSignature.value);
  const beatMs = 60_000 / Number(elements.bpm.value);
  sequencer.startRecording({
    countInBeats: bars * beatsPerBar,
    beatMs,
    onCount: (remaining) => {
      elements.transportState.textContent = remaining > 0 ? `Count ${remaining}` : 'Recording';
      if (remaining > 0 && !elements.metronome.checked) {
        playMetronomeClick(remaining % beatsPerBar === 0);
      }
    }
  });
});

elements.playPattern.addEventListener('click', () => {
  if (sequencer.state === TRANSPORT_STATES.PLAYING) {
    sequencer.stop();
    audio.stopAll();
    return;
  }
  sequencer.play((event) => {
    triggerSlice(event.sliceIndex, `sequence:${event.id}`, { gateMode: false });
  });
});
elements.clearPattern.addEventListener('click', () => sequencer.clear());
elements.stopAll.addEventListener('click', stopEverything);

elements.metronome.addEventListener('change', () => {
  if (elements.metronome.checked) startMetronome();
  else stopMetronome();
});
elements.bpm.addEventListener('change', () => {
  const bpm = Math.min(200, Math.max(60, Number(elements.bpm.value) || 120));
  elements.bpm.value = String(bpm);
  if (elements.metronome.checked) startMetronome();
  renderTimeline();
});
for (const control of [elements.timeSignature, elements.grid]) {
  control.addEventListener('change', renderTimeline);
}

elements.timeline.addEventListener('pointerdown', (event) => {
  const selected = timelineEventAt(
    elements.timeline,
    sequencer.events,
    event.clientX
  );
  if (!selected) return;
  elements.timeline.setPointerCapture(event.pointerId);
  state.timelineDrag = { pointerId: event.pointerId, eventId: selected.id };
});
elements.timeline.addEventListener('pointermove', (event) => {
  if (state.timelineDrag?.pointerId !== event.pointerId) return;
  const rect = elements.timeline.getBoundingClientRect();
  const rawTime = Math.max(0, Math.min(16, ((event.clientX - rect.left) / rect.width) * 16));
  const bpm = Number(elements.bpm.value) || 120;
  const subdivision = Number(elements.grid.value) || 4;
  const gridTime = 60 / bpm / subdivision;
  sequencer.moveEvent(
    state.timelineDrag.eventId,
    Math.round(rawTime / gridTime) * gridTime
  );
});
for (const eventName of ['pointerup', 'pointercancel']) {
  elements.timeline.addEventListener(eventName, (event) => {
    if (state.timelineDrag?.pointerId === event.pointerId) state.timelineDrag = null;
  });
}

elements.youtubeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  state.importController?.abort();
  state.importController = new AbortController();
  elements.youtubeSubmit.disabled = true;
  elements.youtubeStatus.textContent = 'Queueing import…';
  setStatus('Importing from YouTube…', 'busy');
  try {
    const result = await importYouTubeAudio(
      {
        source: 'youtube',
        url: elements.youtubeUrl.value.trim(),
        format: elements.youtubeFormat.value,
        start: Number(elements.youtubeStart.value),
        max_duration: Number(elements.youtubeDuration.value),
        rights_confirmed: elements.rightsConfirmed.checked
      },
      {
        signal: state.importController.signal,
        onProgress: (status) => {
          const percent = Math.round((status.progress ?? 0) * 100);
          elements.youtubeStatus.textContent = `${status.message || status.status} · ${percent}%`;
        }
      }
    );
    elements.youtubeStatus.textContent = 'Import complete';
    const audioResponse = await fetch(result.audio_url);
    if (!audioResponse.ok) throw new Error('The processed audio could not be downloaded');
    await loadAudioData(await audioResponse.arrayBuffer(), { name: 'YouTube audio' });
  } catch (error) {
    if (error.name !== 'AbortError') {
      console.error(error);
      elements.youtubeStatus.textContent = error.message;
      setStatus('YouTube import failed', 'error');
    }
  } finally {
    elements.youtubeSubmit.disabled = false;
  }
});

let resizeFrame;
window.addEventListener('resize', () => {
  cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(renderAll);
});

async function initialize() {
  renderAll();
  await Promise.all([
    loadDefaultTrack(),
    getCapabilities()
      .then((health) => {
        elements.youtubeSection.hidden = !health.youtube_enabled;
      })
      .catch(() => {
        elements.youtubeSection.hidden = true;
      })
  ]);
}

initialize();
