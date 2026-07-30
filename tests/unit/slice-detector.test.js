import { describe, expect, it } from 'vitest';
import {
  buildAnalysisFromSamples,
  detectSlices,
  mixToMono,
  sensitivityThresholdFactor
} from '../../src/audio/slice-detector.js';

function impulseSamples({
  durationSec = 2,
  sampleRate = 8000,
  impulses = [0.25, 0.75, 1.25]
} = {}) {
  const samples = new Float32Array(durationSec * sampleRate);
  for (const time of impulses) {
    const start = Math.floor(time * sampleRate);
    for (let index = start; index < Math.min(samples.length, start + 80); index += 1) {
      samples[index] = 1;
    }
  }
  return { samples, sampleRate };
}

describe('slice detection', () => {
  it('maps the expanded low-sensitivity range without changing values from one up', () => {
    expect(sensitivityThresholdFactor(0)).toBeCloseTo(6);
    expect(sensitivityThresholdFactor(1)).toBeCloseTo(1.3);
    expect(sensitivityThresholdFactor(5)).toBeCloseTo(-3.5);
  });

  it('returns the detection start for silent audio', () => {
    const analysis = buildAnalysisFromSamples(new Float32Array(8000), 8000, {
      windowSize: 128,
      hopSize: 64
    });
    expect(detectSlices(analysis, { startTimeSec: 0.2 })).toEqual([0.2]);
  });

  it('finds separated transients in synthetic audio', () => {
    const { samples, sampleRate } = impulseSamples();
    const analysis = buildAnalysisFromSamples(samples, sampleRate, {
      windowSize: 128,
      hopSize: 64
    });
    const slices = detectSlices(analysis, {
      sensitivity: 1,
      minSliceSec: 0.08
    });
    expect(slices.length).toBeGreaterThanOrEqual(4);
    expect(slices.some((time) => Math.abs(time - 0.25) < 0.04)).toBe(true);
    expect(slices.some((time) => Math.abs(time - 0.75) < 0.04)).toBe(true);
  });

  it('honors start offsets and maximum slice count', () => {
    const impulses = Array.from({ length: 30 }, (_, index) => index * 0.1 + 0.05);
    const { samples, sampleRate } = impulseSamples({
      durationSec: 4,
      impulses
    });
    const analysis = buildAnalysisFromSamples(samples, sampleRate, {
      windowSize: 128,
      hopSize: 64
    });
    const slices = detectSlices(analysis, {
      startTimeSec: 1,
      sensitivity: 2,
      minSliceSec: 0.04,
      maxSlices: 7
    });
    expect(slices[0]).toBe(1);
    expect(slices).toHaveLength(7);
    expect(slices.every((time) => time >= 1)).toBe(true);
  });

  it('finds monotonically more transients as sensitivity increases', () => {
    const sampleRate = 8000;
    const samples = new Float32Array(sampleRate * 4);
    const impulses = [
      [0.4, 1],
      [0.9, 0.22],
      [1.4, 0.5],
      [1.9, 0.16],
      [2.4, 0.75],
      [2.9, 0.3],
      [3.4, 0.12]
    ];
    for (const [time, amplitude] of impulses) {
      const start = Math.floor(time * sampleRate);
      for (let index = start; index < start + 80; index += 1) {
        samples[index] = amplitude;
      }
    }
    const analysis = buildAnalysisFromSamples(samples, sampleRate, {
      windowSize: 128,
      hopSize: 64
    });
    const counts = [0, 0.5, 1].map(
      (sensitivity) =>
        detectSlices(analysis, { sensitivity, minSliceSec: 0.08 }).length
    );
    expect(counts[0]).toBeLessThanOrEqual(counts[1]);
    expect(counts[1]).toBeLessThanOrEqual(counts[2]);
    expect(counts[0]).toBeLessThan(counts[2]);
  });

  it('mixes stereo channels without retaining a source reference', () => {
    const left = new Float32Array([1, -1]);
    const right = new Float32Array([-1, 1]);
    const buffer = {
      numberOfChannels: 2,
      length: 2,
      getChannelData: (channel) => (channel === 0 ? left : right)
    };
    const mono = mixToMono(buffer);
    expect([...mono]).toEqual([0, 0]);
    left[0] = 0;
    expect(mono[0]).toBe(0);
  });
});
