/** How often the watch looks at the clock. */
export const SILENCE_TICK_MS = 1000;

export interface SilenceWatch {
  /** A sign of life: the silence starts over. */
  heard(): void;
  /** Ends the watch; `onSilent` will not be called. */
  stop(): void;
}

/**
 * Calls `onSilent` once, when nothing was `heard()` for longer than the work may be silent, in
 * time in which the page itself was running.
 *
 * **How long it may be silent:** `limitMs`, or as long as the work had gone on before the silence
 * began — from the start of the watch to the last sign of life — whichever is longer. Work that
 * reported for five minutes and then went quiet is given five more. The silent part of a long job
 * is long for the same reason the job is: more to do, or a slower processor. A fixed limit that
 * fits a fast machine cuts a healthy job on a slow one, and one that fits the slow machine makes
 * every hang on the fast one wait that long.
 *
 * **Time in which the page was running:** the time is added up tick by tick rather than left to
 * one timer, and a tick never adds more than two ticks' worth. A phone stops a page that went to
 * the background — its timers and its workers together — and a single timer set before that fires
 * the moment the page is back, although the worker it was watching has not had that time either.
 * Counted this way an hour in the background costs two seconds of the limit, and so does a long
 * task on the main thread.
 */
export function watchSilence(
  limitMs: number,
  onSilent: () => void,
  now: () => number = () => performance.now()
): SilenceWatch {
  /** Counted time since the last sign of life. */
  let silent = 0;
  /** Counted time from the start of the watch to the last sign of life. */
  let alive = 0;
  let last = now();
  const step = () => {
    const at = now();
    const passed = Math.min(Math.max(0, at - last), 2 * SILENCE_TICK_MS);
    last = at;
    return passed;
  };
  const timer = setInterval(() => {
    silent += step();
    if (silent < Math.max(limitMs, alive)) return;
    clearInterval(timer);
    onSilent();
  }, SILENCE_TICK_MS);
  return {
    heard() {
      alive += silent + step();
      silent = 0;
    },
    stop() {
      clearInterval(timer);
    }
  };
}
