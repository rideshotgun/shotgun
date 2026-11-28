import { detectTesla } from '@rideshotgun/tesla';
import type { TeslaVerdict } from '@rideshotgun/tesla';
import type { Probe, ProbeResult } from './probe.js';

const SUMMARIES: Readonly<Record<TeslaVerdict, string>> = {
  yes: 'This browser says it is a Tesla',
  likely: 'Matches the fingerprint of a Tesla',
  possible: 'Touchscreen Linux desktop: could be a Tesla we have not measured',
  no: 'Not a Tesla',
};

/** Whether `@rideshotgun/tesla` recognises this browser as a car. */
export class TeslaProbe implements Probe {
  public readonly id = 'tesla';
  public readonly label = 'Tesla detection';

  public run(): ProbeResult {
    const detection = detectTesla();
    return {
      status: 'info',
      summary: SUMMARIES[detection.verdict],
      details: { ...detection },
    };
  }
}
