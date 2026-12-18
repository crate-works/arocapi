# 3. Search goes through a pluggable search backend

Date: 2026-10-20

## Status

Accepted, for 5.0

## Context

arocapi searched only through OpenSearch. raspbocrate runs Oni and arocapi on
a Raspberry Pi with 4–8 GB of memory, which can't sensibly run OpenSearch, so
a second search backend is needed. Postgres full-text search is fast enough
there: on a Pi 5 a full response (page, exact total and five facets) takes up
to 72 ms at 10k entities and 280 ms at 50k.

The clients are Oni (basic and advanced search, filters, facets, date ranges,
geo, configured sorts), downloader and cockatiel (basic search, exact-term
filters, facets, paging). No consumer subclasses the OpenSearch query builder.

The OpenSearch implementation also had faults that a second backend would
copy:

- Advanced queries went to `query_string`, which reaches every indexed field,
  so a request could search inside Metadata or Content it would be Denied.
- Filter and facet keys could disagree (`field` vs `field.keyword`).
- Undeclared filter keys and bad ranges weren't rejected.
- The index name was fixed.

RO-Crate API v0.4.0 gives an implementation no way to say it lacks advanced
search, geo or relevance sorting, so a lightweight backend couldn't describe
itself honestly.

## Decision

### The contract

- A search backend is a plain object satisfying the exported `SearchBackend`
  interface: `capabilities`, `search(request, context)`, `index(docs, options?)`
  and `remove(ids)`. A required `search` option takes it. The `opensearch`,
  `queryBuilderClass` and `queryBuilderOptions` options and the
  `OpensearchQueryBuilder` export are removed.
- Reference backends are exported factories, `OpenSearchBackend({...})` from
  `arocapi/search/opensearch` and `PostgresBackend({...})` from
  `arocapi/search/postgres`, so `@opensearch-project/opensearch` is an optional
  peer dependency that only OpenSearch consumers install. They are customised through
  options only, with no subclassing or protected hooks, so their internals can
  change without a major release. A consumer's own backend is an object
  literal typed `SearchBackend`.
- The consumer owns any client and connection; the contract has no lifecycle.

### Who does what

- arocapi validates and normalises the request, so a backend only ever
  receives valid requests. It fills in defaults, rejects undeclared filter
  keys, undeclared sorts and ranges on string or boolean filters with a 400
  `VALIDATION_ERROR`, splits filters into exact terms or ranges, converts date
  bounds to UTC instants and handles paging.
- When the backend declares `facetSize`, arocapi validates the request's
  `facetSize` against it (400 for an undeclared or non-`string` facet, or a
  size outside 1 to `max`), resolves each `string` facet's size into
  `facetSizes`, and always sends `incompleteFacets`. Backends never apply
  defaults. `limit: 0` is valid: no hits, but the total and facets.
- The backend searches and returns ordered hit ids with the spec's
  `searchExtra`, an exact `total`, and spec-shaped `facets` and `geohashGrid`.
  It applies the request's `visibility` to the hits, the total and the facets
  (ADR 0001).
- arocapi then loads the Records from the database, re-applying
  `entityVisibilityFilter` and dropping any hit it can't load, decides access,
  runs the transformers and times `searchTime` around the call.
- A backend throws the exported `SearchQueryError` for a query it can't run,
  including its own engine limits; arocapi answers 422 `VALIDATION_ERROR`
  with its message. Any other error is a 500.

### Field declarations

- The reference backends take a `fields` option: a map of field name to
  `{ type, label?, …roles }`. Types are `text`, `keyword`, `labelled`,
  `date`, `number`, `boolean` and `geo`; roles are `basic`, `advanced`,
  `filter`, `facet` and `sort`. `facet` is `true` or absent, and implies
  `filter`; a declaration with a facet size throws.
- Every `text` field is in basic search unless `basic: false`, with a
  `weight` of 1–4 (default 1). A `labelled` field takes a `weight` too, and
  joins basic search on its label's words only with `basic: true`; in an
  advanced query it matches its label's words or its exact value. The other
  roles are opt-in, so no field is searchable in an advanced query unless
  declared. A field with no role is stored only for the search visibility
  filter and is never published.
- The filter, facet and sort key is always the field name. Exact forms such
  as `.keyword` are private to the backend.
- The contract's `capabilities` is shaped like `/capabilities` (`filters`,
  `facets`, `sorts`, `searchTypes`, `geo`), and arocapi validates requests
  from it alone. The exported `capabilitiesFromFields(fields)` derives it, and
  a custom backend may write it directly. Weights and text vs keyword stay
  out of the contract. Facet value limits are in it, as the optional
  `facetSize: { default, max }` for `string` facets; absent, every facet
  returns every Facet value. Facet sizes are a backend option, not a field
  declaration: one limit per backend, which clients raise per request. The
  reference backends always declare it, `{ default: 20, max: 1000 }` unless
  configured, so no request can ask for an unbounded facet.
- `basic` search is required of every backend; `advanced` and `geo` are
  optional. At most one `geo` field is allowed, holding a single
  `{ lat, lng }`.
- A partial date is stored as its first UTC instant, and a date-time with no
  offset is UTC. A `date` facet has one bucket per UTC year, named `"YYYY"`.
  Other facet buckets are named by the value as a string and ordered by
  count, then name. Every declared facet is present in every response.
- A `labelled` field's values are `{ value, label }`. It is a `string`
  filter; filters and the search visibility filter match `value`. Its Facet
  values are `{ name: value, label, count }`, counting entities, with the
  label most matching entities give the value (ties to the first in code
  point order), so `FacetBucket` has an optional `label`. The `/search`
  route drops a Facet value's `label` that equals its `name`, whatever the
  backend, as RO-Crate API recommends. A labelled sort
  field holds one pair and sorts by `label`. OpenSearch stores it `nested`;
  Postgres keeps the pairs in the search document's JSON.
- Field names match `^[A-Za-z_][A-Za-z0-9_]*$`; `id` is reserved and
  `relevance` can't be a sort field. The factories throw on a bad declaration.

### Search visibility

- `searchVisibilityFilter(context)` is a required top-level option beside
  `entityVisibilityFilter`. It returns, or resolves to, a filter over `id`
  and the declared fields, typed from the backend's field declarations, so an
  unknown field or a wrong value type fails to compile. arocapi calls it on
  every search and passes the result to the backend as `request.visibility`.
  Backends never call consumer code.
- A field condition is a value (shorthand for `equals`) or an object of
  `equals`, `not`, `in` and `notIn`, on every type but `geo`, plus `lt`,
  `lte`, `gt` and `gte` on `date` and `number`. A `text` field compares its
  exact form. `AND`, `OR` and `NOT` take arrays of filters, and several keys
  in one object mean `AND`.
- A field matches when any of its values matches. `not` and `notIn` match
  when no value matches, including when the field is missing. `null` matches
  a missing value and `{ not: null }` a present one, unlike Prisma's SQL
  nulls.
- Public repositories opt in explicitly with `AllVisibleSearchFilter`, which
  returns `{}`.
- The backend checks the filter on every search, since only it knows the
  fields with no role. On an undeclared field, an operator that doesn't fit
  the field's type or a bad value, it throws a plain `Error` naming the
  field, and arocapi answers 500 and logs it. Custom backends must do the
  same, and the shared contract tests cover the language in both reference
  backends.

```ts
searchVisibilityFilter: async ({ request }) => {
  const hidden = await hiddenCollections(request);
  return {
    draft: { not: true },
    id: { notIn: hidden },
    rootCollection: { notIn: hidden },
  };
},
```

### Queries

- A basic query is a raw string each backend interprets in its own way
  (OpenSearch `multi_match`, Postgres `websearch_to_tsquery`). The reference
  backends also match a query equal to an entity's `id` exactly, ranked first
  by relevance, within the search visibility filter. There's no option.
- arocapi parses advanced queries into a tree and passes the tree to the
  backend; nothing is passed through raw. The grammar is the spec's
  `field: value` with `AND`/`OR` and brackets, plus quoted phrases, unary
  `NOT` and field groups (`field: (a OR b)`). Precedence is `NOT`, then `AND`,
  then `OR`, and operators are uppercase only. Wildcards, fuzzy matching,
  regexes, ranges and boosts aren't supported and are treated as ordinary
  characters.
- On a `text` field, a value matches when the field contains all its words,
  or the exact phrase if quoted; other types match exactly. Every declared
  text field is matchable on its own in every backend.
- An empty query matches every visible entity, for both search types.
- A syntax error, an undeclared field in an advanced query, or a breach of a
  fixed cap is a 422 `VALIDATION_ERROR` on `query`. The caps are constants in
  arocapi: 1024 characters for any query, and for advanced queries 10 levels
  of nesting and 64 leaf clauses, counted after field groups are expanded.
  They are documented, not published in the spec or `/capabilities`.

### The index

- Each backend owns its index. The consumer supplies one search document per
  entity: its id and values keyed by declared fields, including full text.
  arocapi never derives a search document from the entity.
- `index` upserts a batch idempotently and throws, naming the entity and key,
  on an undeclared key or a bad value. `remove` is idempotent. A rebuild is
  the consumer looping `index`. A read-only backend throws from both.
- An entity must exist before its search document is indexed. The Postgres
  backend throws an error naming the missing ids; `OpenSearchBackend` doesn't
  check.
- The Postgres backend accepts an optional Prisma transaction (`{ tx }`) so
  an entity and its search document commit together.
- `OpenSearchBackend` builds its mapping from the field declarations through
  the exported `createIndex()`, which errors on an existing index whose
  mapping differs. It takes an `indexName` option, defaulting to `entities`,
  and a `refresh` option for its bulk writes, defaulting to `false`.
- `OpenSearchBackend` takes `indexSettings`, OpenSearch's own index settings,
  passed with the library's `arocapi_` analysis added (which splits text at
  punctuation) when `createIndex()` creates the index and otherwise
  ignored, except that `createIndex()` throws on an existing index whose
  `max_result_window` is smaller than the declared `maxResultWindow`, or
  whose `arocapi_` analysis settings differ from the library's, since an
  index analysed one way and searched another quietly misses results; the
  consumer deletes the index and indexes again.
  arocapi checks only that `max_result_window` is a positive integer;
  OpenSearch's errors reach the consumer.
- The Postgres backend's search table, `EntitySearch`, ships in the shared
  `prisma/models` with a relation to `Entity` that cascades on delete. It
  holds the values as JSON, a weighted tsvector over the basic fields and
  one tsvector over every text field whose lexemes are prefixed with the
  field name, so each field is matchable on its own and phrases stay within
  a field, all three behind GIN. It also holds a point behind GiST and a stored
  geohash, and needs no extensions. The backend queries it with raw SQL,
  since Prisma can't express full-text search.

### The database

- arocapi 5.0 supports Postgres 18 and later only; MySQL is dropped and
  SQLite isn't supported. Shared models may use Postgres-only features, and
  string columns are `text`.
- The integration tests run on Postgres with each reference backend, and one
  shared set of search tests holds both to the same contract.

### The spec

- arocapi implements RO-Crate API v0.6.0, whose `/capabilities` requires
  `search.searchTypes` (with the fields an advanced query may name),
  `search.geo` and `search.sorts`, all from the search backend. `relevance`
  is always available and means best match first, stable for an empty query.
- `/entities` and `/files` read the database, not the search backend, so
  arocapi declares their fixed sorts itself, as `entities.sorts` and
  `files.sorts`.
- `maxResultWindow` is an optional capability: the largest `offset + limit`
  a backend serves. The route rejects a request past it with a 400 before
  calling the backend. `OpenSearchBackend` declares it from `max_result_window`
  in its `indexSettings`, default 10,000; `PostgresBackend` declares none.

## Consequences

- Upgrading to 5.0 is a breaking change. Consumers replace the OpenSearch
  options with a `search` backend, declare their fields, rewrite
  `searchVisibilityFilter` in the shared filter language, and move from MySQL
  to Postgres. MySQL users stay on 4.x.
- Consumers write their own search documents and call `index` and `remove`
  until a deposit API calls them. Any field a visibility rule uses must be
  declared and included in the documents.
- Search results depend on both `searchVisibilityFilter` and
  `entityVisibilityFilter`; keeping them in agreement is the consumer's job,
  and a mismatch gives a short page, not a leak.
- A search visibility filter carries over unchanged when switching backends.
- An invalid search visibility filter fails closed, as a 500 on every search,
  rather than at startup.
- Customising search beyond the factory options means writing a backend.
- Every consumer carries the `EntitySearch` table; with `OpenSearchBackend`
  it stays empty.
- Relevance and basic-search matching differ between backends; the shared
  tests only hold them to the same filters, facets, sorts, totals and errors.
- Oni's advanced search loses Lucene features such as wildcards, and Oni
  should read search types, geo and sorts from `/capabilities`.
- Rebuilding an index without downtime (e.g. an OpenSearch alias swap) isn't
  supported, and can be added later without a breaking change.
