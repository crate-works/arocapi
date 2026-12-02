import type { RequestContext } from '../types/context.js';
import type { GeoPoint, SearchDocument } from './fields.js';
import type { SearchVisibilityWhere } from './visibility.js';

type WithLabel = { label?: string };

/** Facet value limits for `string` facets: the size a request gets by default, and the most it may ask for */
export type FacetSize = { default: number; max: number };

/** Facet name → how many Facet values it gets */
export type FacetSizes = Record<string, number>;

/**
 * What a search backend publishes in `/capabilities` and arocapi validates requests against
 */
export type BackendSearchCapability = {
  filters: Record<string, WithLabel & { type: 'string' | 'date' | 'number' | 'boolean' }>;
  facets: Record<string, WithLabel>;
  /** Facet value limit for `string` facets; absent means every Facet value is returned */
  facetSize?: FacetSize;
  sorts: Record<string, WithLabel>;
  searchTypes: { basic: Record<string, never>; advanced?: { fields: Record<string, WithLabel> } };
  geo: { supported: boolean };
  /** The largest `offset + limit` the backend serves; absent means no limit */
  maxResultWindow?: number;
};

/**
 * A parsed advanced query
 */
export type AdvancedQuery =
  | { type: 'and' | 'or'; clauses: AdvancedQuery[] }
  | { type: 'not'; clause: AdvancedQuery }
  | { type: 'match'; field: string; value: string; phrase: boolean }
  | { type: 'all' };

/** Date bounds are UTC instants */
export type RangeBound = number | Date;

export type RangeFilter = { gte?: RangeBound; lte?: RangeBound };

export type BoundingBox = { topRight: GeoPoint; bottomLeft: GeoPoint };

export type SearchQuery = { searchType: 'basic'; query: string } | { searchType: 'advanced'; query: AdvancedQuery };

/**
 * A validated, normalised search, as arocapi hands it to a search backend
 */
export type SearchRequest = SearchQuery & {
  filters: {
    /** Field name → values, any of which matches */
    terms: Record<string, string[]>;
    /** Field name → ranges, any of which matches; date and number filters always arrive here, exact values as ranges */
    ranges: Record<string, RangeFilter[]>;
  };
  boundingBox?: BoundingBox;
  geohashPrecision?: number;
  /** Every declared `string` facet's resolved size, present only when the backend declares `facetSize` */
  facetSizes?: FacetSizes;
  /** 0 for facets and total only */
  limit: number;
  offset: number;
  /** A declared sort, or `relevance`: best match first, stable for an empty query */
  sort: string;
  order: 'asc' | 'desc';
  /** The resolved `searchVisibilityFilter`, which the backend checks and applies to hits, total and facets */
  visibility: SearchVisibilityWhere;
};

export type SearchExtra = { score?: number; highlight?: Record<string, string[]> };

/** A Facet value: `name` is what a filter matches; a client shows `label` when present */
export type FacetBucket = { name: string; label?: string; count: number };

/** The most geohash cells a reference backend returns: those with the most hits */
export const GEOHASH_GRID_CELLS = 10_000;

export type SearchResult = {
  /** Exact */
  total: number;
  /** Ordered */
  hits: { id: string; searchExtra?: SearchExtra }[];
  facets?: Record<string, FacetBucket[]>;
  /** The `string` facets with more Facet values than returned */
  incompleteFacets?: string[];
  geohashGrid?: Record<string, number>;
};

/**
 * A search backend: arocapi validates each request against `capabilities`, the backend only searches
 */
export interface SearchBackend {
  /** What `/capabilities` publishes and arocapi validates requests against */
  readonly capabilities: BackendSearchCapability;
  search(request: SearchRequest, context: RequestContext): Promise<SearchResult>;
  /** Upsert search documents; each entity must exist first */
  index(docs: SearchDocument[], options?: { tx?: unknown }): Promise<void>;
  /** Remove search documents, ignoring ids that aren't indexed */
  remove(ids: string[]): Promise<void>;
}

/**
 * Thrown by a search backend for a query it can't run; arocapi answers 422 with its message
 */
export class SearchQueryError extends Error {
  override name = 'SearchQueryError';
}
