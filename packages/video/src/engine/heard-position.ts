/** The furthest behind the handed-over position that what is heard is believed to be. */
const MAX_LAG_S = 0.5;

/** The browser's word on which sample was leaving the speakers, and when it was. */
export interface OutputReport {
  /** Position on the audio context's timeline, in seconds. */
  readonly contextTime?: number;
  /** When that position was at the speakers, on the `performance.now()` clock, in milliseconds. */
  readonly performanceTime?: number;
}

/**
 * Where on the audio context's timeline the sound being heard right now is.
 *
 * The context's own time says what has been handed to the hardware, which is ahead of what is heard
 * by the hardware's delay: a twentieth of a second on a laptop, a quarter of a second in a car. The
 * browser's report of what was at the speakers at a known moment, plus the time since, gives the
 * heard position. Reports are rough, so the answer is kept within a believable distance of the
 * handed-over position: never ahead of it and never more than half a second behind. It is held to
 * that range, not thrown out when it strays, so a report hovering at the edge cannot make the answer
 * flip between two values.
 */
export function heardPositionS(handedOverS: number, report: OutputReport, nowMs: number): number {
  const { contextTime, performanceTime } = report;
  if (contextTime === undefined || performanceTime === undefined || performanceTime <= 0) {
    return handedOverS;
  }
  const heardS = contextTime + (nowMs - performanceTime) / 1000;
  return Math.min(Math.max(heardS, handedOverS - MAX_LAG_S), handedOverS);
}
