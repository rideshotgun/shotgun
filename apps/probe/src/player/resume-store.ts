const STORAGE_KEY = 'shotgun.resume';

/** What was playing and how far in, in seconds. */
export interface ResumePoint {
  readonly src: string;
  readonly time: number;
}

/**
 * Remembers what was playing and where, on this device, so a reload or a new visit carries on from
 * there. Kept in the browser's own storage and nowhere else.
 */
export class ResumeStore {
  constructor(private readonly storage: Storage = localStorage) {}

  public save(point: ResumePoint): void {
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(point));
    } catch {
      // Storage is full or switched off: resuming is a convenience, not a need.
    }
  }

  public load(): ResumePoint | undefined {
    try {
      const stored: unknown = JSON.parse(this.storage.getItem(STORAGE_KEY) ?? 'null');
      return isResumePoint(stored) ? stored : undefined;
    } catch {
      return undefined;
    }
  }

  public clear(): void {
    this.storage.removeItem(STORAGE_KEY);
  }
}

function isResumePoint(value: unknown): value is ResumePoint {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { src, time } = value as Record<string, unknown>;
  return typeof src === 'string' && src !== '' && typeof time === 'number' && time >= 0;
}
