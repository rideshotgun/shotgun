import type { CatalogPage } from './catalog.js';
import type { StreamDescriptor } from './stream.js';

/** Static description of a plugin, read before it is created. */
export interface PluginManifest {
  /** Unique, lowercase, kebab-case: `youtube`, `jellyfin`, `iptv`. */
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description?: string;
  readonly homepage?: string;
  /** Major version of the `@rideshotgun/core` contract this plugin targets. */
  readonly apiVersion: 1;
}

export type LogFields = Readonly<Record<string, unknown>>;

export interface PluginLogger {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
}

/** Durable per-plugin storage for tokens, cursors and caches. Values must be JSON-serializable. */
export interface PluginStorage {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown, ttlSeconds?: number): Promise<void>;
  delete(key: string): Promise<void>;
}

/** Read-only view of the configuration the operator gave this plugin. */
export interface PluginConfig {
  get(key: string): string | undefined;
  require(key: string): string;
}

/** Everything a plugin gets from the host. Plugins build nothing else themselves. */
export interface PluginContext {
  readonly logger: PluginLogger;
  readonly storage: PluginStorage;
  readonly config: PluginConfig;
  /** Host-provided fetch: shared proxy, timeouts and user agent. */
  readonly fetch: typeof globalThis.fetch;
}

interface CancellableRequest {
  readonly signal?: AbortSignal;
}

export interface BrowseRequest extends CancellableRequest {
  /** Collection to open. Omit for the plugin's home page. */
  readonly collectionId?: string;
  readonly cursor?: string;
}

export interface SearchRequest extends CancellableRequest {
  readonly query: string;
  readonly cursor?: string;
}

export interface ResolveRequest extends CancellableRequest {
  readonly itemId: string;
}

/** The minimum every source implements: show a catalog, and say where an item's bytes are. */
export interface SourcePlugin {
  readonly manifest: PluginManifest;
  browse(request: BrowseRequest): Promise<CatalogPage>;
  resolve(request: ResolveRequest): Promise<StreamDescriptor>;
  /** Release connections and timers. Called once when the host shuts the plugin down. */
  dispose(): Promise<void>;
}

/** A source that can be searched. */
export interface SearchableSource extends SourcePlugin {
  search(request: SearchRequest): Promise<CatalogPage>;
}

/** What a plugin package exports. The host calls `create` once per configured instance. */
export interface SourcePluginFactory {
  readonly manifest: PluginManifest;
  create(context: PluginContext): Promise<SourcePlugin>;
}
