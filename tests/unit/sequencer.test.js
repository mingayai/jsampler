import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Sequencer, TRANSPORT_STATES } from '../../src/core/sequencer.js';

describe('Sequencer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('cancels a count-in without beginning a recording later', () => {
    const sequencer = new Sequencer();
    sequencer.startRecording({ countInBeats: 4, beatMs: 500 });
    expect(sequencer.state).toBe(TRANSPORT_STATES.COUNT_IN);
    sequencer.stop();
    vi.advanceTimersByTime(3000);
    expect(sequencer.state).toBe(TRANSPORT_STATES.IDLE);
  });

  it('records, moves, and replays the same event collection', () => {
    let currentTime = 1000;
    const sequencer = new Sequencer({ now: () => currentTime });
    sequencer.startRecording();
    currentTime = 1750;
    const event = sequencer.recordSlice(3);
    sequencer.stop();
    expect(event.timeSec).toBe(0.75);
    sequencer.moveEvent(event.id, 0.5);

    const played = [];
    expect(sequencer.play((item) => played.push(item.sliceIndex))).toBe(true);
    vi.advanceTimersByTime(501);
    expect(played).toEqual([3]);
    vi.advanceTimersByTime(300);
    expect(sequencer.state).toBe(TRANSPORT_STATES.IDLE);
  });

  it('stops scheduled playback events', () => {
    let currentTime = 0;
    const sequencer = new Sequencer({ now: () => currentTime });
    sequencer.startRecording();
    currentTime = 1000;
    sequencer.recordSlice(2);
    sequencer.stop();
    const played = [];
    sequencer.play((event) => played.push(event));
    sequencer.stop();
    vi.advanceTimersByTime(2000);
    expect(played).toEqual([]);
  });

  it('automatically stops a recording at the configured limit', () => {
    const sequencer = new Sequencer({ maxRecordMs: 1000 });
    sequencer.startRecording();
    vi.advanceTimersByTime(1001);
    expect(sequencer.state).toBe(TRANSPORT_STATES.IDLE);
  });
});
