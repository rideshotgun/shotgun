export type { Artwork, CatalogItem, CatalogItemKind, CatalogPage } from './catalog.js';
export type {
  CaptionTrack,
  DashStream,
  HlsStream,
  ProgressiveStream,
  RequestHeaders,
  SplitStream,
  StreamDescriptor,
  StreamKind,
  TrackRendition,
} from './stream.js';
export type {
  BrowseRequest,
  LogFields,
  PluginConfig,
  PluginContext,
  PluginLogger,
  PluginManifest,
  PluginStorage,
  ResolveRequest,
  SearchableSource,
  SearchRequest,
  SourcePlugin,
  SourcePluginFactory,
} from './plugin.js';
export { PluginError, isPluginError } from './errors.js';
export type { PluginErrorCode, PluginErrorOptions } from './errors.js';
export { isSearchable, isSourcePluginFactory } from './guards.js';
