/**
 * Epoch times that stay right after the computer sleeps. In Chrome on macOS and Linux, and in Safari,
 * `performance.now()` stands still during sleep while `performance.timeOrigin` stays as it was, so
 * their sum falls behind by as long as it slept (hours, for a tab left open overnight). The page and
 * the recorder then disagree on when things happened, and what the page says is on screen is taken
 * for something long gone.
 */
const SLEPT_MS = 100;

/** Epoch ms at `performance.now()` 0: the page's own figure (it's finer) unless the wall clock says it slept. */
export function epochOrigin(): number {
  const wall = Date.now() - performance.now();
  return Math.abs(wall - performance.timeOrigin) > SLEPT_MS ? wall : performance.timeOrigin;
}

/** For pages: the epoch of a `performance.now()` or event time from a moment ago. */
export const epochOf = (t: number): number => epochOrigin() + t;

/**
 * For a recorder: a clock that's right now and runs on evenly from here, like the captured frames'
 * own timestamps (they stand still during sleep too). A page's times are moved onto it by `behind()`.
 */
export function steadyClock(): { now: () => number; behind: () => number } {
  const origin = epochOrigin();
  const now = () => origin + performance.now();
  return {
    now,
    /** How far it has fallen behind the wall clock since it was made: 0 unless the computer slept. */
    behind: () => {
      const d = Date.now() - now();
      return Math.abs(d) > SLEPT_MS ? d : 0;
    },
  };
}
