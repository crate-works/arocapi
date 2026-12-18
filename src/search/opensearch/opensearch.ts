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
  type FacetSize,
  GEOHASH_GRID_CELLS,
  SearchQueryError,
  type SearchRequest,
  type SearchResult,
} from '../backend.js';
import { facetFetchSize, facetSizeCapability, limitFacets } from '../facetSize.js';
import {
  capabilitiesFromFields,
  type FieldDeclaration,
  type FieldDeclarations,
  type FieldType,
  isBasic,
  isPositiveInteger,
  MAX_EXACT_LENGTH,
  resolveFields,
  type SearchDocument,
  storeDocuments,
} from '../fields.js';
import { filtersCondition } from '../requestFilters.js';
import { checkSearchVisibility } from '../visibility.js';
import { advancedQueryFor } from './advanced.js';
import { exactField, nestedFor, sortOn, textField } from './paths.js';
import { visibilityQuery } from './visibility.js';

export type OpenSearchBackendOptions<Fields extends FieldDeclarations> = {
  client: Client;
  fields: Fields;
  /** Default `entities` */
  indexName?: string;
  /**
   * OpenSearch's own index settings, used as `settings` when `createIndex()` creates the index, with the library's
   * `analysis` added: its `arocapi_` analysers, tokeniser and filters replace any of yours with the same names
   */
  indexSettings?: IndexSettings;
  /** Passed to each bulk `index` and `remove`. Default `false` */
  refresh?: boolean | 'wait_for';
  /** Facet value limit for `string` facets. Default: the built-in facet size */
  facetSize?: FacetSize;
};

const EXACT_FORM = { exact: { type: 'keyword', ignore_above: MAX_EXACT_LENGTH } };

// The standard tokeniser keeps `song.wav` whole but splits `NT1-009` apart, so punctuation inside a word becomes `_`,
// which it keeps, and the word is then split there too, keeping it whole, so a query's parts match in order
const WORDS_ANALYSIS = {
  char_filter: {
    arocapi_join: {
      type: 'pattern_replace',
      pattern: '(?<=[\\p{L}\\p{N}])[!-/:-@\\[-`{-~]+(?=[\\p{L}\\p{N}])',
      replacement: '_',
    },
  },
  // The standard tokeniser cuts words at 255 characters, which a long joined word could reach
  tokenizer: { arocapi_standard: { type: 'standard', max_token_length: 4096 } },
  filter: {
    arocapi_split: {
      type: 'word_delimiter_graph',
      preserve_original: true,
      split_on_case_change: false,
      split_on_numerics: false,
      stem_english_possessive: false,
    },
  },
  analyzer: {
    arocapi_words: {
      type: 'custom',
      char_filter: ['arocapi_join'],
      tokenizer: 'arocapi_standard',
      filter: ['arocapi_split', 'lowercase', 'flatten_graph'],
    },
    arocapi_search_words: {
      type: 'custom',
      char_filter: ['arocapi_join'],
      tokenizer: 'arocapi_standard',
      filter: ['arocapi_split', 'lowercase'],
    },
  },
} satisfies IndexSettings['analysis'];

const flatSettings = (value: unknown, path: string[] = []): [string, unknown][] => {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.entries(value).flatMap(([key, child]) => flatSettings(child, [...path, key]));
  }
  const key = path.join('.');

  return [[key.startsWith('index.') ? key : `index.${key}`, value]];
};

const WORDS_FLAT = Object.fromEntries(flatSettings({ analysis: WORDS_ANALYSIS }));

const WORDS_SETTINGS = Object.fromEntries(
  Object.entries(WORDS_FLAT).map(([key, value]) => [key, Array.isArray(value) ? value.map(String) : String(value)]),
);

const WORDS_COMPONENTS = Object.entries(WORDS_ANALYSIS).flatMap(([kind, components]) =>
  Object.keys(components).map((name) => `index.analysis.${kind}.${name}.`),
);

const isWordsSetting = (key: string) => WORDS_COMPONENTS.some((component) => key.startsWith(component));

const firstDifference = (expected: Record<string, unknown>, actual: Record<string, unknown>) => {
  const key = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].find(
    (name) => !isDeepStrictEqual(expected[name], actual[name]),
  );
  if (key === undefined) {
    return undefined;
  }

  return { key, values: `${JSON.stringify(actual[key] ?? null)} instead of ${JSON.stringify(expected[key] ?? null)}` };
};

const WORDS_FORM = { type: 'text', analyzer: 'arocapi_words', search_analyzer: 'arocapi_search_words' };

const settingsWith = (indexSettings: IndexSettings | undefined): IndexSettings => ({
  ...Object.fromEntries(flatSettings(indexSettings ?? {}).filter(([key]) => !isWordsSetting(key))),
  ...WORDS_FLAT,
});

const mappingFor = (declaration: FieldDeclaration) => {
  const { type } = declaration;
  switch (type) {
    case 'text':
      return { ...WORDS_FORM, fields: EXACT_FORM };
    case 'number':
      return { type: 'double' };
    case 'geo':
      return { type: 'geo_point' };
    case 'labelled':
      return {
        type: 'nested',
        properties: { value: EXACT_FORM.exact, label: { ...EXACT_FORM.exact, fields: { text: WORDS_FORM } } },
      };
    default:
      return { type };
  }
};

const DEFAULT_MAX_RESULT_WINDOW = 10_000;

const maxResultWindowOf = (indexSettings: IndexSettings | undefined) => {
  const setting =
    indexSettings?.max_result_window ??
    indexSettings?.['index.max_result_window'] ??
    indexSettings?.index?.max_result_window ??
    DEFAULT_MAX_RESULT_WINDOW;
  const maxResultWindow = Number(setting);
  if (!isPositiveInteger(maxResultWindow)) {
    throw new Error(`indexSettings has a max_result_window of ${JSON.stringify(setting)}, not a positive integer`);
  }

  return maxResultWindow;
};

const FACET_ORDER: Record<string, SortOrder>[] = [{ _count: 'desc' }, { _key: 'asc' }];

// Far above any BM25 score, so an exact id match ranks first, yet within a float's range
const ID_MATCH_SCORE = 1e30;

type TermsBucket = { key: string | number; key_as_string?: string; doc_count: number };

// A labelled facet counts entities, not the nested pairs, through a reverse_nested sub-aggregation
const ENTITY_COUNT_AGG = { entities: { reverse_nested: {} } };
const ENTITY_ORDER: Record<string, SortOrder>[] = [{ entities: 'desc' }, { _key: 'asc' }];

type LabelledBucket = TermsBucket & { entities: { doc_count: number }; label: { buckets: TermsBucket[] } };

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
  const maxResultWindow = maxResultWindowOf(indexSettings);
  const capabilities: BackendSearchCapability = {
    ...capabilitiesFromFields(fields),
    facetSize: facetSizeCapability(facetSize),
    maxResultWindow,
  };
  const { basic, facets, geoField } = resolveFields(fields);

  const basicFields = basic.filter(({ type }) => type !== 'labelled').map(({ name, weight }) => `${name}^${weight}`);
  const labelledBasic = basic.filter(({ type }) => type === 'labelled');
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
    // multi_match can't reach into nested labelled fields, so each is its own query, taking the best as best_fields does
    const fieldMatches: QueryContainer[] = [
      ...(basicFields.length > 0
        ? [
            {
              multi_match: {
                query: request.query,
                fields: basicFields,
                type: 'best_fields' as const,
                fuzziness: 'AUTO',
                zero_terms_query: 'all' as const,
              },
            },
          ]
        : []),
      ...labelledBasic.map(({ name, weight }) =>
        nestedFor(fields, name, {
          match: {
            [textField(fields, name)]: {
              query: request.query,
              fuzziness: 'AUTO',
              zero_terms_query: 'all',
              boost: weight,
            },
          },
        }),
      ),
    ];
    if (fieldMatches.length === 0) {
      return idMatch;
    }

    return {
      bool: {
        should: [idMatch, { dis_max: { queries: fieldMatches } }],
        minimum_should_match: 1,
      },
    };
  };

  const sortFor = ({ sort, order }: SearchRequest): Search_RequestBody['sort'] => [
    sort === 'relevance' ? { _score: { order: 'desc' } } : sortOn(fields, sort, order),
    { id: { order: 'asc' } },
  ];

  const aggregationFor = (name: string, type: FieldType, { facetSizes }: SearchRequest) => {
    const size = facetFetchSize(facetSizes, name);
    switch (type) {
      case 'date':
        return {
          date_histogram: {
            field: name,
            calendar_interval: 'year',
            format: 'yyyy',
            time_zone: 'UTC',
            min_doc_count: 1,
            order: { _key: 'asc' },
          },
        };
      case 'labelled':
        return {
          nested: { path: name },
          aggs: {
            values: {
              terms: { field: exactField(fields, name), size, order: ENTITY_ORDER },
              aggs: {
                ...ENTITY_COUNT_AGG,
                label: { terms: { field: `${name}.label`, size: 1, order: ENTITY_ORDER }, aggs: ENTITY_COUNT_AGG },
              },
            },
          },
        };
      case 'boolean':
        return { terms: { field: name, size: 2, order: FACET_ORDER } };
      default:
        return { terms: { field: exactField(fields, name), size, order: FACET_ORDER } };
    }
  };

  const aggregationsFor = (request: SearchRequest): Search_RequestBody['aggs'] =>
    Object.fromEntries(
      facets.map(({ name, type }) => [name, aggregationFor(name, type, request)]),
    ) as Search_RequestBody['aggs'];

  const bucketsOf = (type: FieldType, aggregation: unknown): FacetBucket[] => {
    if (type === 'labelled') {
      return (aggregation as { values: { buckets: LabelledBucket[] } }).values.buckets.map(
        ({ key, entities, label }) => ({
          name: String(key),
          label: String(label.buckets[0].key),
          count: entities.doc_count,
        }),
      );
    }

    return (aggregation as { buckets: TermsBucket[] }).buckets.map(({ key, key_as_string, doc_count }) => ({
      name: key_as_string ?? String(key),
      count: doc_count,
    }));
  };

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
        visibilityQuery(filtersCondition(request.filters), fields),
        ...(geoField && boundingBox ? [{ geo_bounding_box: { [geoField]: geoBox(boundingBox) } }] : []),
        visibilityQuery(checkSearchVisibility(fields, request.visibility), fields),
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
          Object.fromEntries(facets.map(({ name, type }) => [name, bucketsOf(type, buckets[name])])),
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
     * Does nothing if it exists with that mapping, and throws, naming the field, if it exists with another, naming the
     * setting if its arocapi_ analysis differs from the library's, or naming both values if its max_result_window is
     * smaller than the declared maxResultWindow
     */
    createIndex: async () => {
      const { body: exists } = await client.indices.exists({ index: indexName });
      if (!exists) {
        await client.indices.create({
          index: indexName,
          body: { mappings: { dynamic: 'strict', properties }, settings: settingsWith(indexSettings) },
        });

        return;
      }

      const { body } = await client.indices.get({ index: indexName, flat_settings: true, include_defaults: true });
      const { mappings, settings, defaults } = body[indexName];
      const mapping = firstDifference(properties, (mappings?.properties ?? {}) as Record<string, unknown>);
      if (mapping) {
        throw new Error(
          `Index "${indexName}" exists with a different mapping for field "${mapping.key}" than its declaration: ` +
            mapping.values,
        );
      }

      const analysis = firstDifference(
        WORDS_SETTINGS,
        Object.fromEntries(Object.entries({ ...settings }).filter(([key]) => isWordsSetting(key))),
      );
      if (analysis) {
        throw new Error(
          `Index "${indexName}" exists with a different analysis setting "${analysis.key}" than the library's: ` +
            analysis.values,
        );
      }

      const indexWindow = Number({ ...defaults, ...settings }['index.max_result_window']);
      if (indexWindow < maxResultWindow) {
        throw new Error(
          `Index "${indexName}" exists with a max_result_window of ${indexWindow}, ` +
            `smaller than the declared maxResultWindow of ${maxResultWindow}`,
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
