/** What a catalog entry is: something you can play, or something you can open. */
export type CatalogItemKind = 'video' | 'live' | 'collection';

export interface Artwork {
  readonly url: string;
  readonly width?: number;
  readonly height?: number;
}

/**
 * One entry a source exposes: a video, a live channel, or a collection (a shelf, playlist, folder,
 * season) that opens into more entries.
 */
export interface CatalogItem {
  /** Stable within its plugin. Opaque to everything else. */
  readonly id: string;
  readonly kind: CatalogItemKind;
  readonly title: string;
  readonly subtitle?: string;
  readonly description?: string;
  readonly artwork?: readonly Artwork[];
  readonly durationSeconds?: number;
  /** ISO 8601 publish or air date, if the source has one. */
  readonly publishedAt?: string;
}

/** A page of catalog entries. Pass `nextCursor` back to get the following page. */
export interface CatalogPage {
  readonly items: readonly CatalogItem[];
  readonly nextCursor?: string;
  /** Display title for the collection this page belongs to. */
  readonly title?: string;
}
