/**
 * How many times playback may pick itself up after the network lets it down before it gives up and
 * reports the error. A hiccup now and then is recovered from quietly; a source that keeps failing is
 * not retried for ever.
 */
export class RecoveryBudget {
  private spentAtMs: number[] = [];

  constructor(
    private readonly attempts = 3,
    private readonly windowMs = 120_000,
  ) {}

  /** Takes one attempt if any are left in the current window. Says whether it could. */
  public spend(nowMs: number): boolean {
    this.spentAtMs = this.spentAtMs.filter((at) => nowMs - at < this.windowMs);
    if (this.spentAtMs.length >= this.attempts) {
      return false;
    }
    this.spentAtMs.push(nowMs);
    return true;
  }
}
