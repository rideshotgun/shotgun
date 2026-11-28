/** The part of a decoded `VideoFrame` the queue cares about. */
export interface TimedFrame {
  /** Presentation time in microseconds. */
  readonly timestamp: number;
  close(): void;
}

/**
 * Decoded frames waiting for their moment, in presentation order. Frames hold scarce decoder memory,
 * so every one that leaves the queue is either handed to the caller or closed here.
 */
export class FrameQueue<Frame extends TimedFrame> {
  private frames: Frame[] = [];
  private droppedCount = 0;

  public get length(): number {
    return this.frames.length;
  }

  /** Frames that were skipped because a later one was already due. */
  public get dropped(): number {
    return this.droppedCount;
  }

  public push(frame: Frame): void {
    this.frames.push(frame);
  }

  /**
   * The frame that should be on screen at `timeUs`: the latest one that is due. Earlier ones are
   * late and get dropped. Returns `undefined` when nothing new is due yet. The caller closes what it
   * gets.
   */
  public take(timeUs: number): Frame | undefined {
    let due = 0;
    while (due < this.frames.length && (this.frames[due]?.timestamp ?? Infinity) <= timeUs) {
      due += 1;
    }
    if (due === 0) {
      return undefined;
    }
    const late = this.frames.splice(0, due - 1);
    for (const frame of late) {
      frame.close();
    }
    this.droppedCount += late.length;
    return this.frames.shift();
  }

  /** The next frame regardless of time, for showing a picture while paused. */
  public shift(): Frame | undefined {
    return this.frames.shift();
  }

  public clear(): void {
    for (const frame of this.frames) {
      frame.close();
    }
    this.frames = [];
  }
}
