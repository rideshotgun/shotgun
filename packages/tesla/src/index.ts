export { detectTesla } from './detect.js';
export type { TeslaComputer, TeslaDetection, TeslaSignals, TeslaVerdict } from './detect.js';
export { readBrowserTraits } from './traits.js';
export type { BrowserTraits } from './traits.js';
export { DriveStateMonitor, DriveStateTracker } from './drive-state.js';
export type { DriveState, DriveStateListener } from './drive-state.js';
export { describeGraphics } from './graphics.js';
export type { GraphicsInfo } from './graphics.js';
export {
  AUDIO_CODECS,
  checkAudioDecoders,
  checkMediaSource,
  checkVideoDecoders,
  RESOLUTIONS,
  VIDEO_CODECS,
} from './codecs.js';
export type {
  AudioCodec,
  AudioDecoderReport,
  DecoderSupport,
  MediaSourceReport,
  Resolution,
  VideoCodec,
  VideoDecoderReport,
} from './codecs.js';
