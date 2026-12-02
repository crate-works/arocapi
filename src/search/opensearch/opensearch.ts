import { isDeepStrictEqual } from 'node:util';
import type { Client } from '@opensearch-project/opensearch';
import type { SortOrder } from '@opensearch-project/opensearch/api/_types/_common.js';
import type { QueryContainer } from '@opensearch-project/opensearch/api/_types/_common.query_dsl.js';
import type { IndexSettings } from '@opensearch-project/opensearch/api/_types/indices._common.js';
import type { Search_RequestBody, Search_Response } from '@opensearch-project/opensearch/api/index.js';
import {
  type BackendSearchCapability,
  type BoundingBox,
  type FacetBucket,
  GEOHASH_GRID_CELLS,
  SearchQueryError,
  type SearchRequest,
  type SearchResult,
} from '../backend.js';
import { facetSizeCapability, limitFacets } from '../facetSize.js';
import {
  capabilitiesFromFields,
  type FieldDeclaration,
  type FieldDeclarations,
  isBasic,
  resolveFields,
  type SearchDocument,
  storeDocuments,
} from '../fields.js';
import { filtersCondition } from '../requestFilters.js';
import { checkSearchVisibility } from '../visibility.js';
import { advancedQueryFor } from './advanced.js';
import { visibilityQuery } from './visibility.js';

export type OpenSearchBackendOptions<Fields extends FieldDeclarations> = {
  client: Client;
  fields: Fields;
  /** Default `entities` */
  indexName?: string;
  /** OpenSearch's own index settings, passed unchanged as `settings` when `createIndex()` creates the index */
  indexSettings?: IndexSettings;
  /** Passed to each bulk `index` and `remove`. Default `false` */
  refresh?: boolean | 'wait_for';
  /** Facet value limit for `string` facets. Default: every Facet value */
  facetSize?: { default: number; max: number };
};

// A keyword term is limited to 32766 bytes, up to 4 per character
const EXACT_FORM = { exact: { type: 'keyword', ignore_above: 8191 } };

const mappingFor = (declaration: FieldDeclaration) => {
  const { type } = declaration;
  switch (type) {
    case 'text':
      return { type, fields: EXACT_FORM };
    case 'number':
      return { type: 'double' };
    case 'geo':
      return { type: 'geo_point' };
    default:
      return { type };
  }
};

const DEFAULT_MAX_RESULT_WINDOW = 10_000;

const maxResultWindowOf = (indexSettings: IndexSettings | undefined) =>
  Number(
    indexSettings?.max_result_window ??
      indexSettings?.['index.max_result_window'] ??
      indexSettings?.index?.max_result_window ??
      DEFAULT_MAX_RESULT_WINDOW,
  );

const FACET_ORDER: Record<string, SortOrder>[] = [{ _count: 'desc' }, { _key: 'asc' }];

// A terms aggregation needs a size; OpenSearch's default search.max_buckets caps an unlimited facet anyway
const EVERY_FACET_VALUE = 65_535;

// Far above any BM25 score, so an exact id match ranks first, yet within a float's range
const ID_MATCH_SCORE = 1e30;

type TermsBucket = { key: string | number; key_as_string?: string; doc_count: number };

// Not a valid field name, so it can't collide with a facet
const GEOHASH_GRID = 'geohash-grid';

const geoBox = ({ topRight, bottomLeft }: BoundingBox) => ({
  top_left: { lat: topRight.lat, lon: bottomLeft.lng },
  bottom_right: { lat: bottomLeft.lat, lon: topRight.lng },
});

type BulkItem = Record<
  string,
  { _id?: string | null; status: number; error?: { type: string; reason?: string | null } }
>;

/**
 * OpenSearch search backend: holds one search document per entity in an index built from the field declarations
 */
export const OpenSearchBackend = <const Fields extends FieldDeclarations>({
  client,
  fields,
  indexName = 'entities',
  indexSettings,
  refresh = false,
  facetSize,
}: OpenSearchBackendOptions<Fields>) => {
  const capabilities: BackendSearchCapability = {
    ...capabilitiesFromFields(fields),
    ...facetSizeCapability(facetSize),
    maxResultWindow: maxResultWindowOf(indexSettings),
  };
  const { basic, facets, geoField } = resolveFields(fields);

  const exactField = (name: string) => (fields[name]?.type === 'text' ? `${name}.exact` : name);
  const basicFields = basic.map(({ name, weight }) => `${name}^${weight}`);
  const highlight: Search_RequestBody['highlight'] = {
    fields: Object.fromEntries(
      Object.entries(fields)
        .filter(
          ([, declaration]) =>
            ['text', 'keyword'].includes(declaration.type) && (isBasic(declaration) || declaration.advanced),
        )
        .map(([name]) => [name, {}]),
    ),
  };

  const queryFor = (request: SearchRequest): QueryContainer => {
    if (request.searchType === 'advanced') {
      return advancedQueryFor(request.query, fields);
    }
    if (request.query.trim() === '') {
      return { match_all: {} };
    }
    const idMatch: QueryContainer = {
      constant_score: { filter: { term: { id: request.query } }, boost: ID_MATCH_SCORE },
    };
    if (basicFields.length === 0) {
      return idMatch;
    }

    return {
      bool: {
        should: [
          idMatch,
          {
            multi_match: {
              query: request.query,
              fields: basicFields,
              type: 'best_fields',
              fuzziness: 'AUTO',
              zero_terms_query: 'all',
            },
          },
        ],
        minimum_should_match: 1,
      },
    };
  };

  const sortFor = ({ sort, order }: SearchRequest): Search_RequestBody['sort'] => [
    sort === 'relevance' ? { _score: { order: 'desc' } } : { [exactField(sort)]: { order, missing: '_last' } },
    { id: { order: 'asc' } },
  ];

  const aggregationsFor = ({ facetSizes = {} }: SearchRequest): Search_RequestBody['aggs'] =>
    Object.fromEntries(
      facets.map(({ name, type }) => [
        name,
        type === 'date'
          ? {
              date_histogram: {
                field: name,
                calendar_interval: 'year',
                format: 'yyyy',
                time_zone: 'UTC',
                min_doc_count: 1,
                order: { _key: 'asc' },
              },
            }
          : {
              terms: {
                field: exactField(name),
                size: Object.hasOwn(facetSizes, name) ? facetSizes[name] + 1 : EVERY_FACET_VALUE,
                order: FACET_ORDER,
              },
            },
      ]),
    );

  const properties: Record<string, object> = {
    id: { type: 'keyword' },
    ...Object.fromEntries(Object.entries(fields).map(([name, declaration]) => [name, mappingFor(declaration)])),
  };

  const bulk = async (operations: object[], tolerated: number[] = []) => {
    if (operations.length === 0) {
      return;
    }

    const { body } = await client.bulk({ body: operations, refresh });
    const failure = (body.items as BulkItem[])
      .map((item) => Object.values(item)[0])
      .find(({ error, status }) => error && !tolerated.includes(status));
    if (failure?.error) {
      const { _id, error } = failure;
      throw new Error(`Search document "${_id}" failed in index "${indexName}": ${error.type}: ${error.reason}`);
    }
  };

  return {
    capabilities,

    search: async (request: SearchRequest): Promise<SearchResult> => {
      const { boundingBox, geohashPrecision } = request;
      const filter: QueryContainer[] = [
        visibilityQuery(filtersCondition(request.filters), exactField),
        ...(geoField && boundingBox ? [{ geo_bounding_box: { [geoField]: geoBox(boundingBox) } }] : []),
        visibilityQuery(checkSearchVisibility(fields, request.visibility), exactField),
      ];
      const geohashGrid: Search_RequestBody['aggs'] =
        geoField && geohashPrecision !== undefined
          ? {
              [GEOHASH_GRID]: {
                geohash_grid: { field: geoField, precision: geohashPrecision, size: GEOHASH_GRID_CELLS },
              },
            }
          : {};

      let response: Search_Response;
      try {
        response = await client.search({
          index: indexName,
          body: {
            query: { bool: { must: [queryFor(request)], filter } },
            aggs: { ...aggregationsFor(request), ...geohashGrid },
            highlight,
            sort: sortFor(request),
            from: request.offset,
            size: request.limit,
            track_total_hits: true,
            _source: false,
          },
        });
      } catch (error) {
        const { statusCode, message } = error as Error & { statusCode?: number };
        if (statusCode === 400) {
          throw new SearchQueryError(message);
        }

        throw error;
      }

      const { hits, aggregations: buckets = {} } = response.body;

      return {
        total: (hits.total as { value: number }).value,
        hits: hits.hits.map(({ _id, _score, highlight: highlighted }) => {
          const searchExtra = {
            ...(typeof _score === 'number' && { score: _score }),
            ...(highlighted && Object.keys(highlighted).length > 0 && { highlight: highlighted }),
          };

          return { id: _id as string, ...(Object.keys(searchExtra).length > 0 && { searchExtra }) };
        }),
        ...limitFacets(
          Object.fromEntries(
            facets.map(({ name }) => [
              name,
              (buckets[name] as { buckets: TermsBucket[] }).buckets.map(
                ({ key, key_as_string, doc_count }): FacetBucket => ({
                  name: key_as_string ?? String(key),
                  count: doc_count,
                }),
              ),
            ]),
          ),
          request.facetSizes,
        ),
        ...(GEOHASH_GRID in buckets && {
          geohashGrid: Object.fromEntries(
            (buckets[GEOHASH_GRID] as { buckets: TermsBucket[] }).buckets.map(({ key, doc_count }) => [key, doc_count]),
          ),
        }),
      };
    },

    /**
     * Create the index with a mapping built from the field declarations
     * Does nothing if it exists with that mapping, and throws, naming the field, if it exists with another
     */
    createIndex: async () => {
      const { body: exists } = await client.indices.exists({ index: indexName });
      if (!exists) {
        await client.indices.create({
          index: indexName,
          body: { mappings: { dynamic: 'strict', properties }, ...(indexSettings && { settings: indexSettings }) },
        });

        return;
      }

      const { body } = await client.indices.get({ index: indexName, flat_settings: true, include_defaults: true });
      const { mappings, settings, defaults } = body[indexName];
      const existing = (mappings?.properties ?? {}) as Record<string, unknown>;
      const differing = [...new Set([...Object.keys(properties), ...Object.keys(existing)])].find(
        (name) => !isDeepStrictEqual(properties[name], existing[name]),
      );
      if (differing) {
        throw new Error(
          `Index "${indexName}" exists with a different mapping for field "${differing}" than its declaration: ` +
            `${JSON.stringify(existing[differing] ?? null)} instead of ${JSON.stringify(properties[differing] ?? null)}`,
        );
      }

      const maxResultWindow = Number({ ...defaults, ...settings }['index.max_result_window']);
      if (maxResultWindow !== capabilities.maxResultWindow) {
        throw new Error(
          `Index "${indexName}" exists with a max_result_window of ${maxResultWindow}, ` +
            `not the declared maxResultWindow of ${capabilities.maxResultWindow}`,
        );
      }
    },

    /**
     * Upsert search documents, replacing any already indexed with the same id
     */
    index: async (docs: SearchDocument<Fields>[]) => {
      const stored = storeDocuments(fields, docs);

      await bulk(
        stored.flatMap(({ id, values, point }) => [
          { index: { _index: indexName, _id: id } },
          { id, ...values, ...(geoField && point && { [geoField]: { lat: point.lat, lon: point.lng } }) },
        ]),
      );
    },

    /**
     * Remove search documents, ignoring ids that aren't indexed
     */
    remove: async (ids: string[]) => {
      await bulk(
        ids.map((id) => ({ delete: { _index: indexName, _id: id } })),
        [404],
      );
    },
  };
};
