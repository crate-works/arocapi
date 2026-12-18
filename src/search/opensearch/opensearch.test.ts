import { Client } from '@opensearch-project/opensearch';
import type { IndexSettings } from '@opensearch-project/opensearch/api/_types/indices._common.js';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeSearchBackendWrites } from '../../test/helpers/searchBackendWrite.js';
import { SearchQueryError, type SearchRequest } from '../backend.js';
import type { FieldDeclarations } from '../fields.js';
import { OpenSearchBackend } from './opensearch.js';

const client = new Client({ node: 'http://localhost:9201' });
const indexName = 'search-backend-write-test';

const fromGeoPoint = (point: unknown) => {
  const { lat, lon } = point as { lat: number; lon: number };

  return { lat, lng: lon };
};

const dropIndex = () => client.indices.delete({ index: indexName, ignore_unavailable: true });

afterAll(async () => {
  await dropIndex();
  await client.close();
});

describeSearchBackendWrites('OpenSearchBackend', {
  create: (fields, options) => OpenSearchBackend({ client, fields, ...options, indexName, refresh: true }),
  prepare: async (backend) => {
    await dropIndex();
    await backend.createIndex();
  },
  read: async (id) => {
    const { body } = await client.get({ index: indexName, id }, { ignore: [404] });

    if (!body.found) {
      return undefined;
    }
    const { location, ...source } = body._source as Record<string, unknown>;

    return location ? { ...source, location: fromGeoPoint(location) } : source;
  },
});

describe('OpenSearchBackend', () => {
  beforeEach(dropIndex);

  const fields = {
    name: { type: 'text' },
    inLanguage: { type: 'keyword', facet: true },
  } satisfies FieldDeclarations;

  describe('createIndex', () => {
    it('leaves an index created from the same declarations alone', async () => {
      await OpenSearchBackend({ client, fields, indexName, refresh: true }).createIndex();
      await OpenSearchBackend({ client, fields, indexName, refresh: true }).index([
        { id: 'http://example.com/1', name: 'One' },
      ]);

      await expect(
        OpenSearchBackend({ client, fields, indexName, refresh: true }).createIndex(),
      ).resolves.toBeUndefined();
      const { body } = await client.count({ index: indexName });
      expect(body.count).toBe(1);
    });

    it('throws, naming the field, when a declaration changed', async () => {
      await OpenSearchBackend({ client, fields, indexName, refresh: true }).createIndex();

      const changed = OpenSearchBackend({
        client,
        fields: { ...fields, name: { type: 'keyword' } },
        indexName,
        refresh: true,
      });

      await expect(changed.createIndex()).rejects.toThrow(`Index "${indexName}"`);
      await expect(changed.createIndex()).rejects.toThrow('"name"');
    });

    it('throws, naming the field, when the index holds a field no longer declared', async () => {
      await OpenSearchBackend({ client, fields, indexName, refresh: true }).createIndex();

      const fewer = OpenSearchBackend({ client, fields: { name: { type: 'text' } }, indexName, refresh: true });

      await expect(fewer.createIndex()).rejects.toThrow('"inLanguage"');
    });

    it('throws, naming the field, on an index created some other way', async () => {
      await client.indices.create({ index: indexName });

      await expect(OpenSearchBackend({ client, fields, indexName, refresh: true }).createIndex()).rejects.toThrow(
        '"id"',
      );
    });

    it('uses the entities index by default', async () => {
      const exists = vi.fn().mockResolvedValue({ body: false });
      const create = vi.fn().mockResolvedValue({ body: {} });
      const fakeClient = { indices: { exists, create } } as unknown as Client;

      await OpenSearchBackend({ client: fakeClient, fields }).createIndex();

      expect(exists).toHaveBeenCalledWith({ index: 'entities' });
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ index: 'entities' }));
    });

    const settingsOf = async () => {
      const { body } = await client.indices.getSettings({ index: indexName, flat_settings: true });

      return body[indexName].settings as Record<string, unknown>;
    };

    it('creates the index with the indexSettings', async () => {
      await OpenSearchBackend({
        client,
        fields,
        indexName,
        indexSettings: { 'index.max_result_window': 50_000, number_of_replicas: 0, refresh_interval: '5s' },
      }).createIndex();

      expect(await settingsOf()).toMatchObject({
        'index.max_result_window': '50000',
        'index.number_of_replicas': '0',
        'index.refresh_interval': '5s',
      });
    });

    it("keeps the indexSettings' own analysis beside the library's", async () => {
      await OpenSearchBackend({
        client,
        fields,
        indexName,
        indexSettings: {
          analysis: {
            filter: { short: { type: 'length', max: 5 } },
            analyzer: { mine: { type: 'custom', tokenizer: 'whitespace', filter: ['short'] } },
          },
        },
      }).createIndex();

      expect(await settingsOf()).toMatchObject({
        'index.analysis.filter.short.type': 'length',
        'index.analysis.analyzer.mine.tokenizer': 'whitespace',
        'index.analysis.filter.arocapi_split.type': 'word_delimiter_graph',
        'index.analysis.analyzer.arocapi_words.tokenizer': 'arocapi_standard',
      });
    });

    it('throws, naming the field, on an index whose text fields predate splitting at punctuation', async () => {
      await client.indices.create({
        index: indexName,
        body: {
          mappings: {
            dynamic: 'strict',
            properties: { id: { type: 'keyword' }, name: { type: 'text', fields: { exact: { type: 'keyword' } } } },
          },
        },
      });

      await expect(
        OpenSearchBackend({ client, fields: { name: { type: 'text' } }, indexName }).createIndex(),
      ).rejects.toThrow('"name"');
    });

    it('ignores the indexSettings of an existing index with the same max_result_window', async () => {
      await OpenSearchBackend({
        client,
        fields,
        indexName,
        indexSettings: { number_of_replicas: 0, refresh_interval: '5s' },
      }).createIndex();

      await expect(
        OpenSearchBackend({
          client,
          fields,
          indexName,
          indexSettings: { number_of_replicas: 1, refresh_interval: '30s', max_result_window: 10_000 },
        }).createIndex(),
      ).resolves.toBeUndefined();
      expect(await settingsOf()).toMatchObject({ 'index.number_of_replicas': '0', 'index.refresh_interval': '5s' });
    });

    it('throws, naming both values, when the max_result_window is smaller than the maxResultWindow', async () => {
      await OpenSearchBackend({ client, fields, indexName }).createIndex();

      const wider = OpenSearchBackend({ client, fields, indexName, indexSettings: { max_result_window: 50_000 } });

      await expect(wider.createIndex()).rejects.toThrow(
        `Index "${indexName}" exists with a max_result_window of 10000, smaller than the declared maxResultWindow of 50000`,
      );
    });

    const changeSettings = async (settings: Record<string, unknown>) => {
      await client.indices.close({ index: indexName });
      await client.indices.putSettings({ index: indexName, body: settings });
      await client.indices.open({ index: indexName });
    };

    it('throws, naming the setting and both values, when a library analysis setting differs', async () => {
      await OpenSearchBackend({ client, fields, indexName }).createIndex();
      await changeSettings({ analysis: { filter: { arocapi_split: { split_on_numerics: true } } } });

      await expect(OpenSearchBackend({ client, fields, indexName }).createIndex()).rejects.toThrow(
        `Index "${indexName}" exists with a different analysis setting ` +
          `"index.analysis.filter.arocapi_split.split_on_numerics" than the library's: "true" instead of "false"`,
      );
    });

    it('throws when the index has a library analysis setting the library does not', async () => {
      await OpenSearchBackend({ client, fields, indexName }).createIndex();
      await changeSettings({ analysis: { filter: { arocapi_split: { catenate_words: true } } } });

      await expect(OpenSearchBackend({ client, fields, indexName }).createIndex()).rejects.toThrow(
        '"index.analysis.filter.arocapi_split.catenate_words" than the library\'s: "true" instead of null',
      );
    });

    it('throws when the index lacks a library analysis setting', async () => {
      const create = vi.fn().mockResolvedValue({ body: {} });
      const exists = vi.fn().mockResolvedValue({ body: false });
      await OpenSearchBackend({
        client: { indices: { exists, create } } as unknown as Client,
        fields,
        indexName,
      }).createIndex();
      const { body } = structuredClone(create.mock.calls[0][0]);
      delete body.settings['index.analysis.tokenizer.arocapi_standard.max_token_length'];
      await client.indices.create({ index: indexName, body });

      await expect(OpenSearchBackend({ client, fields, indexName }).createIndex()).rejects.toThrow(
        '"index.analysis.tokenizer.arocapi_standard.max_token_length" than the library\'s: null instead of "4096"',
      );
    });

    it.each<[string, IndexSettings]>([
      ['flat with index.', { 'index.analysis.filter.arocapi_split.catenate_words': true }],
      ['flat without index.', { 'analysis.filter.arocapi_split.catenate_words': true }],
      ['partly flat', { 'analysis.filter': { arocapi_split: { type: 'word_delimiter_graph', catenate_words: true } } }],
      [
        'nested under index',
        { index: { analysis: { filter: { arocapi_split: { type: 'word_delimiter_graph', catenate_words: true } } } } },
      ],
    ])('replaces an arocapi_ analysis setting given %s, so the index is accepted again', async (_form, settings) => {
      const backend = OpenSearchBackend({ client, fields, indexName, indexSettings: settings });
      await backend.createIndex();

      await expect(backend.createIndex()).resolves.toBeUndefined();
    });

    it("keeps the indexSettings' own analysis given in different forms", async () => {
      await OpenSearchBackend({
        client,
        fields,
        indexName,
        indexSettings: {
          analysis: { normalizer: { lower: { type: 'custom', filter: ['lowercase'] } } },
          index: { analysis: { normalizer: { folded: { type: 'custom', filter: ['asciifolding'] } } } },
        },
      }).createIndex();

      expect(await settingsOf()).toMatchObject({
        'index.analysis.normalizer.lower.type': 'custom',
        'index.analysis.normalizer.folded.type': 'custom',
      });
    });

    it("ignores the indexSettings' own analysis on an existing index", async () => {
      const withFilter = (max: number) =>
        OpenSearchBackend({
          client,
          fields,
          indexName,
          indexSettings: { analysis: { filter: { short: { type: 'length', max } } } },
        });
      await withFilter(5).createIndex();

      await expect(withFilter(5).createIndex()).resolves.toBeUndefined();
      await expect(withFilter(10).createIndex()).resolves.toBeUndefined();
      await expect(OpenSearchBackend({ client, fields, indexName }).createIndex()).resolves.toBeUndefined();
    });

    it('accepts an existing index whose max_result_window is larger than the maxResultWindow', async () => {
      await OpenSearchBackend({
        client,
        fields,
        indexName,
        indexSettings: { max_result_window: 50_000 },
      }).createIndex();

      await expect(OpenSearchBackend({ client, fields, indexName }).createIndex()).resolves.toBeUndefined();
    });
  });

  describe('index', () => {
    it('throws, naming the entity, when OpenSearch rejects a search document', async () => {
      await client.indices.create({
        index: indexName,
        body: { mappings: { properties: { name: { type: 'long' } } } },
      });

      await expect(
        OpenSearchBackend({ client, fields, indexName, refresh: true }).index([
          { id: 'http://example.com/1', name: 'One' },
        ]),
      ).rejects.toThrow('"http://example.com/1"');
    });
  });

  describe('refresh', () => {
    const bulkWith = async (options: { refresh?: boolean | 'wait_for' }) => {
      const bulk = vi.fn().mockResolvedValue({ body: { items: [] } });
      const backend = OpenSearchBackend({ client: { bulk } as unknown as Client, fields, ...options });

      await backend.index([{ id: 'http://example.com/1' }]);
      await backend.remove(['http://example.com/1']);

      return bulk.mock.calls.map(([params]) => params.refresh);
    };

    it("doesn't refresh after a write by default", async () => {
      expect(await bulkWith({})).toEqual([false, false]);
    });

    it.each([true, 'wait_for'] as const)('passes refresh %s to each write', async (refresh) => {
      expect(await bulkWith({ refresh })).toEqual([refresh, refresh]);
    });
  });

  describe('remove', () => {
    it('does nothing before the index exists', async () => {
      await expect(
        OpenSearchBackend({ client, fields, indexName, refresh: true }).remove(['http://example.com/1']),
      ).resolves.toBe(undefined);
    });
  });

  describe('capabilities', () => {
    it('declares a maxResultWindow of 10,000 by default', () => {
      expect(OpenSearchBackend({ client, fields }).capabilities.maxResultWindow).toBe(10_000);
    });

    it.each([
      { max_result_window: 50_000 },
      { max_result_window: '50000' },
      { 'index.max_result_window': 50_000 },
      { index: { max_result_window: 50_000 } },
    ])('declares the maxResultWindow from %j', (indexSettings) => {
      expect(OpenSearchBackend({ client, fields, indexSettings }).capabilities.maxResultWindow).toBe(50_000);
    });

    it.each([
      { max_result_window: 0 },
      { max_result_window: -1 },
      { max_result_window: 1.5 },
      { max_result_window: 'lots' },
      { 'index.max_result_window': '' },
    ])('throws on the max_result_window in %j', (indexSettings) => {
      expect(() => OpenSearchBackend({ client, fields, indexSettings })).toThrow(/max_result_window.*positive integer/);
    });
  });

  describe('search', () => {
    const request = (overrides: Partial<SearchRequest> = {}) =>
      ({
        searchType: 'basic',
        query: '',
        filters: { terms: {}, ranges: {} },
        limit: 10,
        offset: 0,
        sort: 'relevance',
        order: 'asc',
        visibility: {},
        ...overrides,
      }) as SearchRequest;

    it('gives each relevance hit its score and the highlighted matches in searchExtra', async () => {
      const backend = OpenSearchBackend({ client, fields, indexName, refresh: true });
      await backend.createIndex();
      await backend.index([{ id: 'http://example.com/1', name: 'Red Kangaroo', inLanguage: 'kangaroo' }]);

      const { hits } = await backend.search(request({ query: 'kangaroo' }));

      expect(hits).toEqual([
        {
          id: 'http://example.com/1',
          searchExtra: { score: expect.any(Number), highlight: { name: ['Red <em>Kangaroo</em>'] } },
        },
      ]);
    });

    it('leaves out searchExtra for a hit with no score', async () => {
      const backend = OpenSearchBackend({
        client,
        fields: { ...fields, name: { type: 'text', sort: true } },
        indexName,
        refresh: true,
      });
      await backend.createIndex();
      await backend.index([{ id: 'http://example.com/1', name: 'Kangaroo' }]);

      const { hits } = await backend.search(request({ sort: 'name' }));

      expect(hits).toEqual([{ id: 'http://example.com/1' }]);
    });

    it('matches nothing for a basic query when no field is in basic search', async () => {
      const backend = OpenSearchBackend({ client, fields: { code: { type: 'keyword' } }, indexName, refresh: true });
      await backend.createIndex();
      await backend.index([{ id: 'http://example.com/1', code: 'kangaroo' }]);

      expect((await backend.search(request({ query: 'kangaroo' }))).total).toBe(0);
      expect((await backend.search(request({ query: ' ' }))).total).toBe(1);
    });

    it('throws a SearchQueryError for a query OpenSearch rejects', async () => {
      const backend = OpenSearchBackend({ client, fields: { pages: { type: 'number', filter: true } }, indexName });
      await backend.createIndex();

      const search = backend.search(request({ filters: { terms: { pages: ['many'] }, ranges: {} } }));

      await expect(search).rejects.toBeInstanceOf(SearchQueryError);
    });

    it('throws a SearchQueryError for an advanced query over the clause limit', async () => {
      const backend = OpenSearchBackend({
        client,
        fields: { code: { type: 'keyword', advanced: true } },
        indexName,
        refresh: true,
      });
      await backend.createIndex();
      const clauses = Array.from({ length: 5000 }, (_, n) => ({
        type: 'match' as const,
        field: 'code',
        value: `c${n}`,
        phrase: false,
      }));

      const search = backend.search(request({ searchType: 'advanced', query: { type: 'or', clauses } }));

      await expect(search).rejects.toBeInstanceOf(SearchQueryError);
      await expect(search).rejects.toThrow(/clause/i);
    });

    it('rethrows any other OpenSearch error', async () => {
      const search = OpenSearchBackend({ client, fields, indexName, refresh: true }).search(request());

      await expect(search).rejects.toThrow();
      await expect(search).rejects.not.toBeInstanceOf(SearchQueryError);
    });
  });
});
