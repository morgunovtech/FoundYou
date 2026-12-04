// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SILENCE_TICK_MS, watchSilence } from '../silenceWatch';

describe('watchSilence', () => {
  let clock = 0;
  const now = () => clock;
  /** The page runs for `ms`: the clock and the timers move together. */
  const run = (ms: number) => {
    for (let spent = 0; spent < ms; spent += SILENCE_TICK_MS) {
      clock += SILENCE_TICK_MS;
      vi.advanceTimersByTime(SILENCE_TICK_MS);
    }
  };

  beforeEach(() => {
    clock = 0;
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('speaks once the limit has passed with nothing heard, and only once', () => {
    const onSilent = vi.fn();
    watchSilence(10_000, onSilent, now);
    run(9_000);
    expect(onSilent).not.toHaveBeenCalled();
    run(1_000);
    expect(onSilent).toHaveBeenCalledTimes(1);
    run(30_000);
    expect(onSilent).toHaveBeenCalledTimes(1);
  });

  it('starts the silence over at every sign of life', () => {
    const onSilent = vi.fn();
    const watch = watchSilence(10_000, onSilent, now);
    run(9_000);
    watch.heard();
    run(9_000);
    expect(onSilent).not.toHaveBeenCalled();
    run(1_000);
    expect(onSilent).toHaveBeenCalledTimes(1);
  });

  it('lets work that went on for long be silent for as long again', () => {
    const onSilent = vi.fn();
    const watch = watchSilence(10_000, onSilent, now);
    // Three minutes of work with a sign of life every nine seconds, then nothing.
    for (let i = 0; i < 20; i += 1) {
      run(9_000);
      watch.heard();
    }
    run(179_000);
    expect(onSilent).not.toHaveBeenCalled();
    run(1_000);
    expect(onSilent).toHaveBeenCalledTimes(1);
  });

  it('does not count the time before the first sign of life twice', () => {
    const onSilent = vi.fn();
    const watch = watchSilence(10_000, onSilent, now);
    run(8_000);
    watch.heard();
    // Eight seconds of work so far: the limit is still the ten it was given.
    run(9_000);
    expect(onSilent).not.toHaveBeenCalled();
    run(1_000);
    expect(onSilent).toHaveBeenCalledTimes(1);
  });

  it('says nothing after it was stopped', () => {
    const onSilent = vi.fn();
    const watch = watchSilence(10_000, onSilent, now);
    run(5_000);
    watch.stop();
    run(60_000);
    expect(onSilent).not.toHaveBeenCalled();
  });

  it('counts an hour in which the page did not run as two ticks', () => {
    const onSilent = vi.fn();
    watchSilence(10_000, onSilent, now);
    run(3_000);
    // The phone put the page away: no timer fired, and the clock went on.
    clock += 3_600_000;
    run(1_000);
    expect(onSilent).not.toHaveBeenCalled();
    // 3 s before, 2 s for the gap: five more seconds of running are still to go.
    run(4_000);
    expect(onSilent).not.toHaveBeenCalled();
    run(1_000);
    expect(onSilent).toHaveBeenCalledTimes(1);
  });

  it('does not count a clock that went backwards', () => {
    const onSilent = vi.fn();
    watchSilence(3_000, onSilent, now);
    clock -= 50_000;
    run(2_000);
    expect(onSilent).not.toHaveBeenCalled();
  });
});
