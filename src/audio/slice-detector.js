export const DEFAULT_ANALYSIS_OPTIONS = Object.freeze({
  windowSize: 1024,
  hopSize: 512
});

export const DEFAULT_DETECTION_OPTIONS = Object.freeze({
  sensitivity: 1,
  startTimeSec: 0,
  minSliceSec: 0.09,
  maxSlices: 300
});

export function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

export function mixToMono(audioBuffer) {
  const channelCount = audioBuffer.numberOfChannels;
  const length = audioBuffer.length;

  if (channelCount === 1) {
    return new Float32Array(audioBuffer.getChannelData(0));
  }

  const mono = new Float32Array(length);
  for (let channel = 0; channel < channelCount; channel += 1) {
    const data = audioBuffer.getChannelData(channel);
    for (let index = 0; index < length; index += 1) {
      mono[index] += data[index] / channelCount;
    }
  }
  return mono;
}

export function buildAnalysisFromSamples(
  mono,
  sampleRate,
  options = DEFAULT_ANALYSIS_OPTIONS
) {
  const windowSize = options.windowSize ?? DEFAULT_ANALYSIS_OPTIONS.windowSize;
  const hopSize = options.hopSize ?? DEFAULT_ANALYSIS_OPTIONS.hopSize;
  const frameCount = Math.max(0, Math.floor((mono.length - windowSize) / hopSize) + 1);
  const rms = new Float32Array(frameCount);

  for (let frame = 0; frame < frameCount; frame += 1) {
    const start = frame * hopSize;
    let sum = 0;
    for (let index = start; index < start + windowSize; index += 1) {
      const value = mono[index];
      sum += value * value;
    }
    rms[frame] = Math.sqrt(sum / windowSize);
  }

  const onset = new Float32Array(frameCount);
  for (let frame = 1; frame < frameCount; frame += 1) {
    onset[frame] = Math.max(0, rms[frame] - rms[frame - 1]);
  }

  return {
    mono,
    rms,
    onset,
    sampleRate,
    windowSize,
    hopSize,
    duration: mono.length / sampleRate
  };
}

export function buildAnalysis(audioBuffer, options) {
  return buildAnalysisFromSamples(
    mixToMono(audioBuffer),
    audioBuffer.sampleRate,
    options
  );
}

export function sensitivityThresholdFactor(sensitivity) {
  const normalized = clamp(Number(sensitivity), 0, 5);
  if (normalized <= 1) {
    return 6 + (1.3 - 6) * normalized;
  }
  return 2.5 - normalized * 1.2;
}

export function detectSlices(analysis, options = DEFAULT_DETECTION_OPTIONS) {
  const sensitivity = clamp(
    Number(options.sensitivity ?? DEFAULT_DETECTION_OPTIONS.sensitivity),
    0,
    5
  );
  const startTimeSec = clamp(
    Number(options.startTimeSec ?? DEFAULT_DETECTION_OPTIONS.startTimeSec),
    0,
    Math.max(0, analysis.duration)
  );
  const minSliceSec = Math.max(
    0.01,
    Number(options.minSliceSec ?? DEFAULT_DETECTION_OPTIONS.minSliceSec)
  );
  const maxSlices = Math.max(
    1,
    Math.floor(Number(options.maxSlices ?? DEFAULT_DETECTION_OPTIONS.maxSlices))
  );

  if (analysis.onset.length < 2 || startTimeSec >= analysis.duration) {
    return [startTimeSec];
  }

  const startFrame = clamp(
    Math.floor((startTimeSec * analysis.sampleRate) / analysis.hopSize),
    0,
    analysis.onset.length - 1
  );
  const values = analysis.onset.subarray(startFrame);

  let mean = 0;
  for (const value of values) mean += value;
  mean /= values.length || 1;

  let variance = 0;
  for (const value of values) {
    const difference = value - mean;
    variance += difference * difference;
  }
  const standardDeviation = Math.sqrt(variance / (values.length || 1));
  const thresholdFactor = sensitivityThresholdFactor(sensitivity);
  const threshold = Math.max(0, mean + thresholdFactor * standardDeviation);
  const minimumFrames = Math.max(
    1,
    Math.ceil((minSliceSec * analysis.sampleRate) / analysis.hopSize)
  );

  const slices = [startTimeSec];
  let previousFrame = startFrame - minimumFrames;

  for (
    let frame = Math.max(1, startFrame);
    frame < analysis.onset.length && slices.length < maxSlices;
    frame += 1
  ) {
    const value = analysis.onset[frame];
    const isLocalPeak =
      value >= analysis.onset[frame - 1] &&
      (frame === analysis.onset.length - 1 || value >= analysis.onset[frame + 1]);
    if (value > threshold && isLocalPeak && frame - previousFrame >= minimumFrames) {
      const time = (frame * analysis.hopSize) / analysis.sampleRate;
      if (time > startTimeSec && time < analysis.duration) {
        slices.push(time);
        previousFrame = frame;
      }
    }
  }

  return slices;
}

export function createWaveformPeaks(samples, bucketCount = 2048) {
  const count = Math.max(1, Math.min(bucketCount, samples.length || 1));
  const minimums = new Float32Array(count);
  const maximums = new Float32Array(count);
  const bucketSize = Math.max(1, Math.ceil(samples.length / count));

  for (let bucket = 0; bucket < count; bucket += 1) {
    let minimum = 1;
    let maximum = -1;
    const start = bucket * bucketSize;
    const end = Math.min(samples.length, start + bucketSize);
    for (let index = start; index < end; index += 1) {
      const value = samples[index];
      minimum = Math.min(minimum, value);
      maximum = Math.max(maximum, value);
    }
    minimums[bucket] = minimum === 1 ? 0 : minimum;
    maximums[bucket] = maximum === -1 ? 0 : maximum;
  }

  return { minimums, maximums };
}
