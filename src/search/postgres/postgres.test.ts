import type { Sql } from '@prisma/client/runtime/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { isolatedPrisma } from '../../test/helpers/postgresSchema.js';
import { describeSearchBackendWrites } from '../../test/helpers/searchBackendWrite.js';
import { type AdvancedQuery, SearchQueryError } from '../backend.js';
import type { FieldDeclarations } from '../fields.js';
import { PostgresBackend } from './postgres.js';

let prisma: PrismaClient;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ prisma, drop } = await isolatedPrisma('postgres_backend_test'));
});

afterAll(() => drop());

const entity = (id: string) => ({
  id,
  name: id,
  description: '',
  entityType: 'http://schema.org/CreativeWork',
  metadataLicenseId: 'https://creativecommons.org/licenses/by/4.0/',
  contentLicenseId: 'https://creativecommons.org/licenses/by/4.0/',
});

const reset = async (ids: string[]) => {
  await prisma.entity.deleteMany({});
  await prisma.entity.createMany({ data: ids.map(entity) });
};

type Row = { values: Record<string, unknown>; lat: number | null; lng: number | null; geohash: string | null };

const readRow = async (id: string) => {
  const [row] = await prisma.$queryRaw<Row[]>`
    SELECT "values", point[1] AS lat, point[0] AS lng, geohash FROM entity_search WHERE id = ${id}
  `;

  return row;
};

describeSearchBackendWrites('PostgresBackend', {
  create: (fields, options) => PostgresBackend({ prisma, fields, ...options }),
  prepare: () => reset(['http://example.com/1', 'http://example.com/2', 'http://example.com/bad']),
  read: async (id) => {
    const row = await readRow(id);
    if (!row) {
      return undefined;
    }
    const { values, lat, lng } = row;

    return { id, ...values, ...(lat !== null && { location: { lat, lng } }) };
  },
});

describe('PostgresBackend', () => {
  const fields = {
    name: { type: 'text', weight: 4 },
    inLanguage: { type: 'keyword', facet: true },
  } satisfies FieldDeclarations;

  const read = async (id: string) => (await readRow(id))?.values;

  beforeEach(() => reset(['http://example.com/1']));

  describe('index with a transaction', () => {
    it('commits the search document with the entity', async () => {
      const backend = PostgresBackend({ prisma, fields });

      await prisma.$transaction(async (tx) => {
        await tx.entity.create({ data: entity('http://example.com/new') });
        await backend.index([{ id: 'http://example.com/new', name: 'New' }], { tx });
      });

      expect(await read('http://example.com/new')).toEqual({ name: 'New' });
    });

    it('rolls back the search document with the entity', async () => {
      const backend = PostgresBackend({ prisma, fields });

      await expect(
        prisma.$transaction(async (tx) => {
          await tx.entity.create({ data: entity('http://example.com/new') });
          await backend.index([{ id: 'http://example.com/new', name: 'New' }], { tx });
          throw new Error('Deposit failed');
        }),
      ).rejects.toThrow('Deposit failed');

      expect(await prisma.entity.findUnique({ where: { id: 'http://example.com/new' } })).toBeNull();
      expect(await read('http://example.com/new')).toBeUndefined();
    });

    it('leaves the transaction usable after naming missing entities', async () => {
      const backend = PostgresBackend({ prisma, fields });

      await prisma.$transaction(async (tx) => {
        await expect(backend.index([{ id: 'http://example.com/missing' }], { tx })).rejects.toThrow(
          '"http://example.com/missing"',
        );
        await backend.index([{ id: 'http://example.com/1', name: 'One' }], { tx });
      });

      expect(await read('http://example.com/1')).toEqual({ name: 'One' });
    });
  });

  it('throws naming the missing entities, and stores nothing from the batch', async () => {
    const backend = PostgresBackend({ prisma, fields });

    const indexing = backend.index([
      { id: 'http://example.com/1', name: 'One' },
      { id: 'http://example.com/missing-a' },
      { id: 'http://example.com/missing-b' },
    ]);

    await expect(indexing).rejects.toThrow(
      'Search documents reference entities that don\'t exist: "http://example.com/missing-a", "http://example.com/missing-b"',
    );
    expect(await read('http://example.com/1')).toBeUndefined();
  });

  describe('when an entity is deleted between the check and the write', () => {
    const foreignKeyViolation = Object.assign(new Error('violates foreign key constraint'), {
      meta: { driverAdapterError: { cause: { originalCode: '23503' } } },
    });
    const racing = () => {
      let calls = 0;

      return {
        $queryRaw: <T>(query: Sql) =>
          calls++ === 0 ? Promise.reject(foreignKeyViolation) : prisma.$queryRaw<T>(query),
        $executeRaw: (query: Sql) => prisma.$executeRaw(query),
      };
    };

    it('throws naming the entities that no longer exist', async () => {
      const backend = PostgresBackend({ prisma: racing(), fields });

      const indexing = backend.index([{ id: 'http://example.com/1' }, { id: 'http://example.com/gone' }]);

      await expect(indexing).rejects.toThrow(
        'Search documents reference entities that don\'t exist: "http://example.com/gone"',
      );
    });

    it('rethrows the violation when every entity exists again', async () => {
      const backend = PostgresBackend({ prisma: racing(), fields });

      await expect(backend.index([{ id: 'http://example.com/1' }])).rejects.toBe(foreignKeyViolation);
    });
  });

  it('removes the search document when its entity is deleted', async () => {
    const backend = PostgresBackend({ prisma, fields });
    await backend.index([{ id: 'http://example.com/1', name: 'One' }]);

    await prisma.entity.delete({ where: { id: 'http://example.com/1' } });

    expect(await read('http://example.com/1')).toBeUndefined();
  });

  it('keeps the last of a repeated id in a batch', async () => {
    const backend = PostgresBackend({ prisma, fields });

    await backend.index([
      { id: 'http://example.com/1', name: 'First' },
      { id: 'http://example.com/1', name: 'Last' },
    ]);

    expect(await read('http://example.com/1')).toEqual({ name: 'Last' });
  });

  it('stores the full-length geohash of the point', async () => {
    const backend = PostgresBackend({ prisma, fields: { location: { type: 'geo' } } });

    await backend.index([{ id: 'http://example.com/1', location: { lat: 57.64911, lng: 10.40744 } }]);

    expect((await readRow('http://example.com/1'))?.geohash).toMatch(/^u4pruydqqvj[0-9b-hjkmnp-z]$/);
  });

  it.each([
    ['a phrase with punctuation in it', '"with Mary.mp3"', ['http://example.com/1']],
    ['a phrase left open', '"Mary.mp3', ['http://example.com/1']],
    ['a negated word with punctuation in it', 'wav -song.wav', ['http://example.com/2']],
    ['a negated word without', 'wav -mary', ['http://example.com/2']],
    ['a negated phrase', 'wav -"NT1 009"', []],
    ['a negated phrase with punctuation in it', '-"with Mary.mp3" wav', ['http://example.com/2']],
    ['a word that is or once split, not the operator', 'Mary (or) NT1-009', []],
    ['either word', 'Mary.mp3 or NT1-009', ['http://example.com/1', 'http://example.com/2']],
    ['a word of only punctuation, ignored', 'Mary - .', ['http://example.com/1']],
  ])('keeps the web search syntax around words split at punctuation: %s', async (_case, query, expected) => {
    await reset(['http://example.com/1', 'http://example.com/2']);
    const backend = PostgresBackend({ prisma, fields });
    await backend.index([
      { id: 'http://example.com/1', name: 'Interview with Mary.mp3' },
      { id: 'http://example.com/2', name: 'NT1-009-A.wav' },
    ]);

    const { hits } = await backend.search({
      searchType: 'basic',
      query,
      filters: { terms: {}, ranges: {} },
      limit: 10,
      offset: 0,
      sort: 'relevance',
      order: 'desc',
      visibility: {},
    });

    expect(hits.map(({ id }) => id).sort()).toEqual(expected);
  });

  it('throws a SearchQueryError for a query deeper than Postgres can run', async () => {
    const advanced = { name: { type: 'text', advanced: true } } satisfies FieldDeclarations;
    let query: AdvancedQuery = { type: 'match', field: 'name', value: 'one', phrase: false };
    for (let depth = 0; depth < 2000; depth++) {
      query = { type: 'not', clause: query };
    }

    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL max_stack_depth = '100kB'`;
      const searching = PostgresBackend({ prisma: tx, fields: advanced }).search({
        searchType: 'advanced',
        query,
        filters: { terms: {}, ranges: {} },
        limit: 10,
        offset: 0,
        sort: 'relevance',
        order: 'desc',
        visibility: {},
      });

      await expect(searching).rejects.toBeInstanceOf(SearchQueryError);
      await expect(searching).rejects.toThrow('stack depth limit exceeded');
    });
  });

  it('passes through a database error that is not about the query', async () => {
    const down = new Error('Connection refused');
    const unreachable = { $queryRaw: () => Promise.reject(down), $executeRaw: () => Promise.reject(down) };

    const searching = PostgresBackend({ prisma: unreachable, fields }).search({
      searchType: 'basic',
      query: '',
      filters: { terms: {}, ranges: {} },
      limit: 10,
      offset: 0,
      sort: 'relevance',
      order: 'desc',
      visibility: {},
    });

    await expect(searching).rejects.toBe(down);
    await expect(PostgresBackend({ prisma: unreachable, fields }).index([{ id: 'http://example.com/1' }])).rejects.toBe(
      down,
    );
  });

  it('publishes capabilities from the field declarations', () => {
    expect(PostgresBackend({ prisma, fields }).capabilities).toEqual({
      filters: { inLanguage: { type: 'string' } },
      facets: { inLanguage: {} },
      sorts: {},
      searchTypes: { basic: {} },
      geo: { supported: false },
      facetSize: { default: 20, max: 1000 },
    });
  });
});
