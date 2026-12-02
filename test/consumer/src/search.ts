// Type-checked against the packed tarball by scripts/check-consumer-types.sh, never run
import type { Client } from '@opensearch-project/opensearch';
import {
  type BackendSearchCapability,
  capabilitiesFromFields,
  checkSearchVisibility,
  type FacetBucket,
  type Options,
  type SearchBackend,
  type SearchDocument,
  SearchQueryError,
  type SearchResult,
  type SearchVisibilityFilter,
  type SearchVisibilityWhere,
  type VisibilityCondition,
} from 'arocapi';
import { OpenSearchBackend } from 'arocapi/search/opensearch';
import { PostgresBackend, type PostgresClient } from 'arocapi/search/postgres';

declare const client: Client;
declare const prisma: PostgresClient;

const fields = {
  name: { type: 'text', sort: true },
  inLanguage: { type: 'keyword', facet: true },
  originatedOn: { type: 'date', filter: true },
  pages: { type: 'number' },
  draft: { type: 'boolean' },
  location: { type: 'geo' },
  collection: { type: 'labelled', facet: true },
  rootCollection: { type: 'labelled', sort: true },
} as const;

export const backend = OpenSearchBackend({ client, fields, indexName: 'catalog' });
export const capabilities: BackendSearchCapability = capabilitiesFromFields(fields);

export const doc: SearchDocument<typeof fields> = {
  id: 'http://example.com/1',
  name: 'Greeting',
  inLanguage: ['eng', 'nys'],
  originatedOn: '2001',
  pages: 12,
  draft: false,
  location: { lat: -33.87, lng: 151.21 },
  collection: { value: 'arcp://name,AuTS', label: 'Australian Twittersphere' },
};

// A labelled field takes one { value, label } or an array of them
export const labelledArray: SearchDocument<typeof fields> = {
  id: 'http://example.com/1',
  collection: [
    { value: 'arcp://name,AuTS', label: 'Australian Twittersphere' },
    { value: 'arcp://name,NT1', label: 'Nyungar Texts' },
  ],
};

export const bareLabelled: SearchDocument<typeof fields> = {
  id: 'http://example.com/1',
  // @ts-expect-error a labelled field's value needs a label
  collection: 'arcp://name,AuTS',
};

// A Facet value may carry a label
export const labelledFacetValue: FacetBucket = {
  name: 'arcp://name,AuTS',
  label: 'Australian Twittersphere',
  count: 3,
};

// Every field may be missing
export const indexed = backend.index([doc, { id: 'http://example.com/2' }]);

// @ts-expect-error title isn't declared
export const undeclared = backend.index([{ id: 'http://example.com/1', title: 'Greeting' }]);

// @ts-expect-error pages is a number
export const wrongType: SearchDocument<typeof fields> = { id: 'http://example.com/1', pages: '12' };

// @ts-expect-error name is a sort field, so it takes a single value
export const sortArray: SearchDocument<typeof fields> = { id: 'http://example.com/1', name: ['Greeting'] };

export const labelledSortArray: SearchDocument<typeof fields> = {
  id: 'http://example.com/1',
  // @ts-expect-error a labelled sort field takes a single { value, label }
  rootCollection: [{ value: 'arcp://name,AuTS', label: 'Australian Twittersphere' }],
};

// @ts-expect-error a geo field holds a single point
export const points: SearchDocument<typeof fields> = { id: 'http://example.com/1', location: [{ lat: 1, lng: 2 }] };

// @ts-expect-error a search document needs an id
export const noId: SearchDocument<typeof fields> = { name: 'Greeting' };

// @ts-expect-error a facet's size is the backend's facetSize option
export const facetWithSize = OpenSearchBackend({ client, fields: { tags: { type: 'keyword', facet: { size: 20 } } } });

// Declarations written inline are inferred as literals
export const inline = OpenSearchBackend({ client, fields: { pages: { type: 'number' } } }).index([
  // @ts-expect-error pages is a number
  { id: 'http://example.com/1', pages: '12' },
]);

// indexSettings are OpenSearch's own index settings, in any form it accepts
export const withSettings = OpenSearchBackend({
  client,
  fields,
  indexSettings: { 'index.max_result_window': 50_000, auto_expand_replicas: '0-1' },
});

// The reference backends satisfy the contract
export const openSearchBackend: SearchBackend = backend;
export const postgresBackend: SearchBackend = PostgresBackend({ prisma, fields });

// Facet value limits are a backend option
export const limitedOpenSearch = OpenSearchBackend({ client, fields, facetSize: { default: 20, max: 200 } });
export const limitedPostgres = PostgresBackend({ prisma, fields, facetSize: { default: 20, max: 200 } });

// A custom backend is an object literal
export const custom: SearchBackend = {
  capabilities: { filters: {}, facets: {}, sorts: {}, searchTypes: { basic: {} }, geo: { supported: false } },
  search: async (request): Promise<SearchResult> => {
    if (request.searchType === 'basic' && request.query.length > 100) {
      throw new SearchQueryError('Too long');
    }

    return { total: 1, hits: [{ id: 'http://example.com/1', searchExtra: { score: 1 } }] };
  },
  index: async () => {
    throw new Error('Read-only');
  },
  remove: async () => {
    throw new Error('Read-only');
  },
};

export const noTotal: SearchBackend = {
  ...custom,
  // @ts-expect-error a result needs an exact total
  search: async () => ({ hits: [] }),
};

// A search visibility filter is typed from the field declarations
export const visibility: SearchVisibilityFilter<typeof fields> = async () => ({
  draft: { not: true },
  id: { notIn: ['http://example.com/hidden'] },
  inLanguage: { in: ['eng'] },
  collection: { notIn: ['arcp://name,hidden'] },
  name: 'Greeting',
  originatedOn: { gte: '2001', lt: new Date('2010-01-01') },
  pages: null,
  OR: [{ pages: { gt: 10 } }, { NOT: [{ inLanguage: null }] }],
});

export const allVisible: SearchVisibilityWhere<typeof fields> = {};

// @ts-expect-error title isn't declared
export const undeclaredWhere: SearchVisibilityWhere<typeof fields> = { title: 'Greeting' };

// @ts-expect-error pages is a number
export const wrongWhereType: SearchVisibilityWhere<typeof fields> = { pages: { in: ['12'] } };

// @ts-expect-error a keyword has no order
export const keywordRange: SearchVisibilityWhere<typeof fields> = { inLanguage: { lt: 'f' } };

// @ts-expect-error a geo field can't be filtered on
export const geoWhere: SearchVisibilityWhere<typeof fields> = { location: null };

// A typed filter is accepted by the plugin options
export const options: Pick<Options, 'searchVisibilityFilter'> = { searchVisibilityFilter: visibility };

// A custom backend checks the search visibility filter into a condition tree
export const condition: VisibilityCondition = checkSearchVisibility(fields, { draft: { not: true } });

export const describeCondition = (node: VisibilityCondition): string => {
  switch (node.type) {
    case 'and':
    case 'or':
      return node.clauses.map(describeCondition).join(` ${node.type} `);
    case 'not':
      return `not ${describeCondition(node.clause)}`;
    case 'in':
      return `${node.field} in ${node.values.map(String).join(', ')}`;
    case 'present':
      return `${node.field} present`;
    case 'range':
      return `${node.field} within ${Object.keys(node.bounds).join(', ')}`;
  }
};

// @ts-expect-error moved to arocapi/search/opensearch
export type RemovedOpenSearch = typeof import('arocapi/opensearch');
// @ts-expect-error moved to arocapi/search/postgres
export type RemovedPostgres = typeof import('arocapi/postgres');
