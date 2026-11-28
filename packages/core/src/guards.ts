import type { SearchableSource, SourcePlugin, SourcePluginFactory } from './plugin.js';

export function isSearchable(plugin: SourcePlugin): plugin is SearchableSource {
  return 'search' in plugin && typeof plugin.search === 'function';
}

const PLUGIN_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** Checks the shape of a plugin package's export before the host trusts it. */
export function isSourcePluginFactory(value: unknown): value is SourcePluginFactory {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (!('create' in value) || typeof value.create !== 'function') {
    return false;
  }
  if (!('manifest' in value) || typeof value.manifest !== 'object' || value.manifest === null) {
    return false;
  }
  const manifest = value.manifest;
  return (
    'id' in manifest &&
    typeof manifest.id === 'string' &&
    PLUGIN_ID.test(manifest.id) &&
    'apiVersion' in manifest &&
    manifest.apiVersion === 1
  );
}
