import { KEY_MAP, SLICES_PER_BANK } from '../core/input-map.js';

const COLORS = Object.freeze({
  cyan: '#57e6d4',
  cyanMuted: 'rgba(87, 230, 212, 0.28)',
  orange: '#ff9d5c',
  orangeMuted: 'rgba(255, 157, 92, 0.22)',
  violet: '#9d8cff',
  line: 'rgba(149, 162, 182, 0.14)',
  text: '#dbe4ef',
  muted: '#758398'
});

export function resizeCanvas(canvas) {
  const ratio = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(1, Math.round(rect.width * ratio));
  const height = Math.max(1, Math.round(rect.height * ratio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { context, width: rect.width, height: rect.height, ratio };
}

export function drawWaveform(canvas, { peaks, slices, duration, bank, startTimeSec }) {
  const { context, width, height } = resizeCanvas(canvas);
  context.clearRect(0, 0, width, height);
  drawCanvasBackground(context, width, height);

  if (!peaks || !duration) return;

  const center = height / 2;
  const step = peaks.minimums.length / width;
  const waveGradient = context.createLinearGradient(0, 0, width, 0);
  waveGradient.addColorStop(0, COLORS.cyan);
  waveGradient.addColorStop(1, '#7aa8ff');
  context.strokeStyle = waveGradient;
  context.lineWidth = 1;
  context.beginPath();

  for (let x = 0; x < width; x += 1) {
    const bucket = Math.min(peaks.minimums.length - 1, Math.floor(x * step));
    const minimum = peaks.minimums[bucket];
    const maximum = peaks.maximums[bucket];
    context.moveTo(x + 0.5, center - maximum * center * 0.82);
    context.lineTo(x + 0.5, center - minimum * center * 0.82);
  }
  context.stroke();

  const bankStart = bank * SLICES_PER_BANK;
  const bankEnd = bankStart + SLICES_PER_BANK;
  slices.forEach((time, sliceIndex) => {
    const x = (time / duration) * width;
    const isCurrentBank = sliceIndex >= bankStart && sliceIndex < bankEnd;
    context.strokeStyle = isCurrentBank ? COLORS.orange : COLORS.orangeMuted;
    context.lineWidth = isCurrentBank ? 1.5 : 1;
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, height);
    context.stroke();

    if (isCurrentBank) {
      const key = KEY_MAP[sliceIndex - bankStart]?.toUpperCase();
      context.fillStyle = COLORS.orange;
      context.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      context.fillText(key, Math.min(width - 16, x + 4), 16);
    }
  });

  const startX = (startTimeSec / duration) * width;
  context.strokeStyle = COLORS.cyan;
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(startX, 0);
  context.lineTo(startX, height);
  context.stroke();
}

export function drawTimeline(
  canvas,
  { events, bpm, beatsPerBar, subdivision, durationSec = 16 }
) {
  const { context, width, height } = resizeCanvas(canvas);
  context.clearRect(0, 0, width, height);
  drawCanvasBackground(context, width, height);

  const pixelsPerSecond = width / durationSec;
  const secondsPerBeat = 60 / bpm;
  const gridSeconds = secondsPerBeat / subdivision;

  for (let time = 0; time <= durationSec; time += gridSeconds) {
    const beatIndex = Math.round(time / secondsPerBeat);
    const isBeat = Math.abs(time / secondsPerBeat - beatIndex) < 0.001;
    const isBar = isBeat && beatIndex % beatsPerBar === 0;
    context.strokeStyle = isBar
      ? 'rgba(157, 140, 255, 0.4)'
      : isBeat
        ? 'rgba(149, 162, 182, 0.25)'
        : COLORS.line;
    context.lineWidth = isBar ? 1.5 : 1;
    context.beginPath();
    context.moveTo(time * pixelsPerSecond, 0);
    context.lineTo(time * pixelsPerSecond, height);
    context.stroke();
  }

  context.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
  for (let bar = 0; ; bar += 1) {
    const time = bar * beatsPerBar * secondsPerBeat;
    if (time >= durationSec) break;
    context.fillStyle = COLORS.muted;
    context.fillText(String(bar + 1), time * pixelsPerSecond + 5, 15);
  }

  for (const event of events) {
    const x = Math.min(width - 10, event.timeSec * pixelsPerSecond);
    const row = event.sliceIndex % 8;
    const y = 26 + row * Math.max(17, (height - 34) / 8);
    const blockWidth = Math.max(9, gridSeconds * pixelsPerSecond * 0.75);
    context.fillStyle = COLORS.violet;
    context.beginPath();
    context.roundRect(x, y, blockWidth, 12, 3);
    context.fill();
    context.fillStyle = '#0b0e14';
    context.font = '800 8px ui-monospace, SFMono-Regular, Menlo, monospace';
    context.fillText(KEY_MAP[event.sliceIndex % KEY_MAP.length]?.toUpperCase() ?? '•', x + 3, y + 9);
  }
}

export function nearestSliceIndex(slices, timeSec) {
  if (slices.length === 0) return -1;
  let closestIndex = 0;
  let closestDistance = Number.POSITIVE_INFINITY;
  slices.forEach((sliceTime, sliceIndex) => {
    const distance = Math.abs(sliceTime - timeSec);
    if (distance < closestDistance) {
      closestDistance = distance;
      closestIndex = sliceIndex;
    }
  });
  return closestIndex;
}

export function timelineEventAt(canvas, events, pointerX, durationSec = 16) {
  const rect = canvas.getBoundingClientRect();
  const localX = pointerX - rect.left;
  const pixelsPerSecond = rect.width / durationSec;
  let closest = null;
  let closestDistance = 18;
  for (const event of events) {
    const distance = Math.abs(event.timeSec * pixelsPerSecond - localX);
    if (distance < closestDistance) {
      closest = event;
      closestDistance = distance;
    }
  }
  return closest;
}

function drawCanvasBackground(context, width, height) {
  const gradient = context.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, '#0d131d');
  gradient.addColorStop(1, '#080c12');
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);
}
