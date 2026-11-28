export type PingVerdict = 'ping' | 'dead';

/**
 * Decides whether a connection is still alive, from pings and whatever comes back.
 *
 * The rule is "the last ping got no answer by the time the next one was due", never "it has been
 * quiet for N seconds". Browsers slow the timers of background tabs down to as little as once a
 * minute, so a check can run very late, and silence since the last check then proves nothing.
 */
export class PingWatch {
  private pingedAt: number | undefined;
  private heardAt: number;

  constructor(nowMs: number) {
    this.heardAt = nowMs;
  }

  /** Anything at all arrived from the other side. */
  public heard(nowMs: number): void {
    this.heardAt = nowMs;
  }

  /**
   * Call once per interval, however late the timer fires. `ping` means send a ping now; `dead` means
   * give up on the connection.
   */
  public check(nowMs: number, connected: boolean): PingVerdict {
    // A whole interval has passed without the connection even being accepted.
    if (!connected) {
      return 'dead';
    }
    if (this.pingedAt !== undefined && this.heardAt < this.pingedAt) {
      return 'dead';
    }
    this.pingedAt = nowMs;
    return 'ping';
  }
}
