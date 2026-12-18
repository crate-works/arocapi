## [6.0.0](https://github.com/crate-works/arocapi/compare/v5.1.0...v6.0.0) (2026-12-18)

### ⚠ BREAKING CHANGES

* OpenSearchBackend's text fields use a new analyser, so createIndex() throws on
  an index created by an earlier version. Delete the index, recreate it with createIndex() and
  index every document again. PostgresBackend users must index every document again for stored
  documents to be split.

### Bug Fixes

* find words joined by punctuation, such as `Mary` in `Interview with Mary.mp3` ([#174](https://github.com/crate-works/arocapi/issues/174)) ([970b107](https://github.com/crate-works/arocapi/commit/970b10765963cd70b23f98f8c92822c22108d242))
* throw from createIndex() on an existing index whose arocapi_ analysis settings differ ([#176](https://github.com/crate-works/arocapi/issues/176)) ([c40177d](https://github.com/crate-works/arocapi/commit/c40177ddc403b9b0823e91d0b903f5dac8b7ccae))

## [5.1.0](https://github.com/crate-works/arocapi/compare/v5.0.0...v5.1.0) (2026-12-04)

### Features

* support RO-Crate API 0.6.0, declaring sorts for each endpoint ([#170](https://github.com/crate-works/arocapi/issues/170)) ([c1758eb](https://github.com/crate-works/arocapi/commit/c1758eb829a384b9260bf0d4119822318928a335))

## [5.0.0](https://github.com/crate-works/arocapi/compare/v4.0.1...v5.0.0) (2026-12-03)

### ⚠ BREAKING CHANGES

* @ocfl/ocfl-fs's peer range is now ^1.0.0-beta.67. An OCFL
  object id the storage layout can't place is now a 404 rather than a 500,
  since @ocfl/ocfl-fs reports it as OBJECT_NOT_FOUND. A storage root with no
  ocfl_layout.json throws LAYOUT_NOT_DECLARED, and a missing root throws
  STORAGE_ROOT_NOT_FOUND.

  The OCFL backend's missing codes and the tests' expected codes are typed as
  OcflErrorCode, so a code @ocfl/ocfl-fs drops fails the type check. The docs
  link to the @ocfl/ocfl-fs errors guide rather than restating its codes.
* @prisma/client 6 is no longer supported; upgrade to 7.10 or later.
* `fileHandler` and `roCrateHandler` are replaced by the
  required `storage` option: `fileHandler` becomes `storage.content` and
  `roCrateHandler` becomes `storage.metadata`. Each half is a single function
  replacing the separate `head` and `get`, and returns `null` where a handler
  returned `false`. The `file` result is now a `path` delivery, and `accelPath`
  (`X-Accel-Redirect`) is gone. The `FileHandler`, `RoCrateHandler`,
  `GetFileHandler`, `HeadFileHandler`, `GetRoCrateHandler`, `HeadRoCrateHandler`,
  `FileResult`, `FileRedirectResult`, `FileStreamResult`, `FilePathResult` and
  `FileMetadata` exports are removed.
* `GET /capabilities` reports `apiVersion` 0.5.0, adding
  `search.sorts`, `search.searchTypes` and `search.geo`.
* `GET` and `HEAD /entity/:id/rocrate` have been renamed to
  `/entity/:id/metadata`. Clients must use the new path; the old path now
  returns 404.
* `POST /search` only accepts the filter keys and sorts
  the backend declares; the fixed `id`, `name`, `createdAt` and
  `updatedAt` sorts are replaced by declared `sort` fields. Facets are
  keyed by field name and present for every declared facet, and
  `searchExtra` is whatever the backend returns.
* `searchVisibilityFilter` OpenSearch query → the shared
  search visibility filter language (`SearchVisibilityWhere`).
* a Cache-Control set by the app's own hooks on any arocapi route but /capabilities
  is replaced, unless it contains no-store.
* a field declaration no longer takes facet: { size }; it throws naming the field
  and the facetSize option. Declare facet: true and set facetSize: { default, max } on the backend.
  Custom search backends must honour SearchRequest.facetSizes and report incompleteFacets when they
  declare facetSize, and accept limit: 0.
* a stream delivery's open now receives an inclusive
  ByteRange { start, end } and must return exactly those bytes; without a
  Range it is the whole item. A custom open that ignores its argument still
  type-checks but sends the wrong bytes on a ranged request.
* AccessFunction is called with (entity, context, row).
  Code that calls an access function itself, such as one wrapping
  LicenceAccess, must pass the entity's EntityRow.
* accessTransformer and fileAccessTransformer are replaced
  by `access: (entity: BaseEntity, context) => { metadata, content,
  metadataAuthorizationUrl?, contentAuthorizationUrl? }`. A file's access is
  its file entity's access. Replace AllPublicAccessTransformer and
  AllPublicFileAccessTransformer with AllPublicAccess. Requests a handler
  used to serve while the access flag was false are now Denied before the
  handler runs.
* arocapi no longer sets CORS headers and the
  `disableCors` option is removed. To keep the previous behaviour, register
  @fastify/cors on the root instance before arocapi:

      fastify.register(cors);
      fastify.register(arocapi, options);
* arocapi requires PostgreSQL 18 or later; MySQL and
  MariaDB are no longer supported. Consumers must switch their Prisma
  datasource to postgresql and use @prisma/adapter-pg. MySQL users stay on
  4.x.
* comma-separated entityType values on GET /entities are
  no longer split. Repeat the parameter for each type instead:
  ?entityType=A&entityType=B.
* consumers must install fastify ^5.12.7 themselves.
* EntityTransformer is called with (entity, context, row).
  Code that calls a transformer itself must pass the entity's EntityRow.
* entityVisibilityFilter and searchVisibilityFilter are now
  required; use AllVisibleEntityFilter and AllVisibleSearchFilter to keep
  every entity visible.
* FileTransformer is called with (file, context, row).
  Code that calls a file transformer itself must pass the FileRow.
* hiddenResponse is replaced by isAuthenticated(context) and
  promptLoginForHidden. For the anonymous login prompt use
  `promptLoginForHidden: true` with `isAuthenticated`; a hidden entity can no longer get a 403.
* import `OpenSearchBackend` from `arocapi/search/opensearch` and `PostgresBackend` from
  `arocapi/search/postgres`. Consumers of `OpenSearchBackend` must install
  `@opensearch-project/opensearch`.
* OcflStorage returns stream deliveries, not path deliveries, and its
  Last-Modified is the version's created date rather than the file's mtime.
* OcflStorage's objectRoot option is removed. A storage root must have an
  ocfl_layout.json naming 0002, 0003, 0004 or 000N-path-direct; anything else is refused at startup.
* OcflStorage's startup errors are OcflErrors (INVALID_STORAGE_ROOT,
  UNSUPPORTED_LAYOUT) rather than arocapi's own messages.
* POST /search answers malformed queries with 422
  VALIDATION_ERROR instead of INVALID_REQUEST, and unexpected errors answer
  { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } }
  instead of { error: 'Internal Server Error', message }.
* install `@ocfl/ocfl-fs` 1.0 with `pnpm add @ocfl/ocfl-fs` and move any OCFL code of your own to 1.0.
* the `arocapi/express` entry point has been removed and
  `express` is no longer a dependency. To mount the API in Express, register
  the plugin on a Fastify instance and forward requests with
  `fastify.routing(req, res)`.
* the `opensearch`, `queryBuilderClass` and
  `queryBuilderOptions` options are removed; pass
  `search: OpenSearchBackend({ client, fields })` instead, declaring your
  search fields and creating the index with `createIndex()`. The
  `OpensearchQueryBuilder` export and its `QueryBuilderOptions`,
  `FilterCapability`, `FacetCapability` and `SearchCapability` types are
  removed; use field declarations, `BackendSearchCapability` and
  `capabilitiesFromFields`, or write your own `SearchBackend`.
* TransformerContext and FileHandlerContext are replaced by
  RequestContext, which has the same { request, fastify } shape.

### Features

* add a labelled search field type with labelled Facet values ([#160](https://github.com/crate-works/arocapi/issues/160)) ([107ea0c](https://github.com/crate-works/arocapi/commit/107ea0c9bb6188d56a92db9d9b462dcde68a8256))
* add field declarations and OpenSearchBackend indexing ([06ec6d0](https://github.com/crate-works/arocapi/commit/06ec6d09589b514270475a30ed371bc714c882e0))
* add OpenSearch indexSettings and maxResultWindow ([#157](https://github.com/crate-works/arocapi/issues/157)) ([42d6e9a](https://github.com/crate-works/arocapi/commit/42d6e9af5aa33bb8f563d204cdd34dec55d7908e)), closes [#143](https://github.com/crate-works/arocapi/issues/143)
* add the EntitySearch model and PostgresBackend indexing ([4b3a80a](https://github.com/crate-works/arocapi/commit/4b3a80a56c3f36efe02d5327dea71049cb9463c5))
* advanced queries on PostgresBackend ([b3bc5bb](https://github.com/crate-works/arocapi/commit/b3bc5bba309dc0aad8fd67bd89aeb145403653c6))
* deliver Metadata and Content through a StorageBackend ([a2544d0](https://github.com/crate-works/arocapi/commit/a2544d00f819f290bb8cdfe2b9fa16b6d17c3d3e))
* enforce access on Metadata and Content through one access function ([d5688fa](https://github.com/crate-works/arocapi/commit/d5688fa0f8d784f905c17b42540379d8274f010e)), closes [#41](https://github.com/crate-works/arocapi/issues/41)
* export checkSearchVisibility and VisibilityCondition for custom backends ([f878471](https://github.com/crate-works/arocapi/commit/f878471709b656353b302c86ebdca817f5921734))
* export search backends from arocapi/opensearch and arocapi/postgres ([5a86ece](https://github.com/crate-works/arocapi/commit/5a86ecef6fac8b146d21ae838623a3fe53b0eac3))
* export the error handler and error helpers ([d85784f](https://github.com/crate-works/arocapi/commit/d85784f4aaaa5ea2d5158041e1f013ff5141b16c)), closes [#43](https://github.com/crate-works/arocapi/issues/43)
* give entity transformers the entity row ([#138](https://github.com/crate-works/arocapi/issues/138)) ([f66ede3](https://github.com/crate-works/arocapi/commit/f66ede34cdebaaf19c23b7792430660a86cbd44e))
* give file transformers the file row ([#140](https://github.com/crate-works/arocapi/issues/140)) ([2e9fee1](https://github.com/crate-works/arocapi/commit/2e9fee1426c3726de447d9f7725e43815dd121d8))
* give the access function the entity row ([#139](https://github.com/crate-works/arocapi/issues/139)) ([05f0e03](https://github.com/crate-works/arocapi/commit/05f0e0309ccd5381a321b46dc1a904c56f55263a))
* hide entities with visibility filters ([1e1f6de](https://github.com/crate-works/arocapi/commit/1e1f6defda6e6a327c35eb7b36665066aac44dc8)), references [#39](https://github.com/crate-works/arocapi/issues/39)
* keep access.metadata on /files rows ([#147](https://github.com/crate-works/arocapi/issues/147)) ([009be06](https://github.com/crate-works/arocapi/commit/009be06321c786b8cadefd4edb92d31e621138c0))
* limit Facet values with a backend facetSize option ([#158](https://github.com/crate-works/arocapi/issues/158)) ([1b34d7d](https://github.com/crate-works/arocapi/commit/1b34d7d26ea69db47e9fffe2da2c56fb03c5efe7))
* make fastify a peer dependency ([0973892](https://github.com/crate-works/arocapi/commit/09738924c2eb81216db7df2c9148e12e143cb88e))
* match an entity's id exactly in basic search ([#159](https://github.com/crate-works/arocapi/issues/159)) ([f18047a](https://github.com/crate-works/arocapi/commit/f18047ae2192fc99cc479c571069e46ff94c4c65))
* move OcflStorage to @ocfl/ocfl-fs 1.0.0-beta.59 ([e10a000](https://github.com/crate-works/arocapi/commit/e10a00005af1461073276de475e93ac0180f4c81))
* move search backends to arocapi/search/* subpaths ([60a8457](https://github.com/crate-works/arocapi/commit/60a84576d722b674437f38a38a125c249299b8b0))
* parse advanced queries into a tree for the search backend ([65ef05a](https://github.com/crate-works/arocapi/commit/65ef05a5c494cbcdb55f71484c44c530afb93891)), closes [#102](https://github.com/crate-works/arocapi/issues/102)
* range filters, year date facets, geo and highlights ([d2a21b1](https://github.com/crate-works/arocapi/commit/d2a21b11528648bbe7afebce30a8e2b15c559199))
* ranges, date facets and geo on PostgresBackend ([3c4f235](https://github.com/crate-works/arocapi/commit/3c4f2359e8931a3c4e4fd427d7e18af9b84ab825)), closes [#107](https://github.com/crate-works/arocapi/issues/107)
* refresh option on OpenSearchBackend, default false ([32fdfea](https://github.com/crate-works/arocapi/commit/32fdfeab4eaab5366dd392571846c4ce7f22beff))
* reject only a smaller existing max_result_window, and check its value ([db1c9ff](https://github.com/crate-works/arocapi/commit/db1c9ff62e60e9cd07399221fc353a500ba8e032))
* remove Express adapter ([5b0799a](https://github.com/crate-works/arocapi/commit/5b0799aa4b369a295773ffcf1d0204535784be88))
* require @ocfl/ocfl-fs 1.0.0-beta.67 ([a96155d](https://github.com/crate-works/arocapi/commit/a96155df30f661f40de993f20d32b68aa2342b14))
* resolve OCFL standard storage layouts 0002, 0003 and 0004 in OcflStorage ([7087bf5](https://github.com/crate-works/arocapi/commit/7087bf513b3b432a2676fced148e5f4a20d60299)), references [#129](https://github.com/crate-works/arocapi/issues/129)
* run on Postgres 18 only ([72b1947](https://github.com/crate-works/arocapi/commit/72b19476bbd0cefbb7307004bda24538f3e1b5aa))
* search labelled fields in advanced and basic search ([#162](https://github.com/crate-works/arocapi/issues/162)) ([164646f](https://github.com/crate-works/arocapi/commit/164646f3da6b9f6a0ac96bd47650d16d11405cf5))
* search through a SearchBackend ([0eccedf](https://github.com/crate-works/arocapi/commit/0eccedf770e1307dbcf1383c0a2c3c572881150d))
* search visibility filter language ([07fef2d](https://github.com/crate-works/arocapi/commit/07fef2d095013ef9db25c5b1a8965aa07c26cff7))
* search with PostgresBackend ([70f87d4](https://github.com/crate-works/arocapi/commit/70f87d4e300ec43b446cb4dc65cd434942ba3443))
* send Cache-Control: private on responses that depend on the requesting user ([#151](https://github.com/crate-works/arocapi/issues/151)) ([607b77c](https://github.com/crate-works/arocapi/commit/607b77c9c91c895a9e5aaeecb9919c567ad8de6e))
* serve GET /capabilities ([294d4e1](https://github.com/crate-works/arocapi/commit/294d4e1f331a3ffed9142b14afc6c8e9235b3a4f)), closes [#37](https://github.com/crate-works/arocapi/issues/37)
* serve Metadata and Content from S3 with S3Storage ([d7f8adb](https://github.com/crate-works/arocapi/commit/d7f8adbfb1d7ef3b986ddba7f24858e72eeb9075))
* serve Metadata from Entity.meta with EntityMetaMetadata ([453e4bb](https://github.com/crate-works/arocapi/commit/453e4bb88e6dce5d1679556cc28e4c60e8587ae9))
* serve OCFL storage roots on LDaCA's layout with OcflStorage ([b1729ad](https://github.com/crate-works/arocapi/commit/b1729ad168670b4395efd7f7d38634f5e6ca3c61))
* serve OCFL storage through @ocfl/ocfl-fs 1.0 as streams ([bc7b5e4](https://github.com/crate-works/arocapi/commit/bc7b5e4ad25185a506e1930a7bfc1a31b2897322)), closes [#144](https://github.com/crate-works/arocapi/issues/144)
* serve Range, If-Range and 304 on Content and Metadata ([#45](https://github.com/crate-works/arocapi/issues/45)) ([b0241d1](https://github.com/crate-works/arocapi/commit/b0241d17bc9e97be0cbe361a8e9a533b8966dca5))
* sort labelled search fields by label ([#161](https://github.com/crate-works/arocapi/issues/161)) ([ed44cab](https://github.com/crate-works/arocapi/commit/ed44cabfe504d0b90e3c894b6f6537d4c42aebef))
* stop registering CORS ([67b6f61](https://github.com/crate-works/arocapi/commit/67b6f618789278e363f23073f7ee3b68e375f846))

### Bug Fixes

* accept only true or false for noRedirect on GET /file ([cc32294](https://github.com/crate-works/arocapi/commit/cc32294f693a756f47478e26e591f13d8ed4c7f8)), closes [#67](https://github.com/crate-works/arocapi/issues/67)
* accept repeated entityType parameters on GET /entities ([596f272](https://github.com/crate-works/arocapi/commit/596f2728674da09b0f46725b9ed5647ac9dc5ec9)), closes [#42](https://github.com/crate-works/arocapi/issues/42)
* declare the supported Node.js version ([6ca7cb1](https://github.com/crate-works/arocapi/commit/6ca7cb181065998e74968c6785795833cefcd4d4))
* **deps:** adjust knip config for knip 6.49 ([32ca72b](https://github.com/crate-works/arocapi/commit/32ca72bfb269db4b2eda8b466e378badd995a8c1))
* **deps:** bump biome config schema to 2.6.9 ([2d990fb](https://github.com/crate-works/arocapi/commit/2d990fb3074f32b507e7e465cf6923b679678ce3))
* **deps:** format Markdown for biome 2.6.5 list spacing ([c86b976](https://github.com/crate-works/arocapi/commit/c86b97669574c2ffceaf45c70d8069d339fc48fb))
* **deps:** require fastify 5.12.8 ([247b14c](https://github.com/crate-works/arocapi/commit/247b14ca8070ce7b09bea645d344219ae7ce6255))
* **deps:** update @ocfl/ocfl-fs to 1.0.0 ([f25ed7d](https://github.com/crate-works/arocapi/commit/f25ed7d84e6b928979ad391f24057df89da9fdae))
* don't crash the error handler on errors with a non-string code ([fa51e02](https://github.com/crate-works/arocapi/commit/fa51e02d94db6357e6dd2561743199f36d1265ae))
* encode Content-Disposition filenames on GET /file ([61d257d](https://github.com/crate-works/arocapi/commit/61d257d07fe29f8e3adc54d928f7709cc615c42c)), closes [#66](https://github.com/crate-works/arocapi/issues/66)
* harden search visibility checking and cap geohash grids ([d050c9e](https://github.com/crate-works/arocapi/commit/d050c9e3485dddabdbae88de248397e6babf04e1))
* keep error headers and status in the error handler ([fca25bd](https://github.com/crate-works/arocapi/commit/fca25bd7f3c5ebfe9f9043f7be815ecc7b66da06))
* omit a Facet value's label when it equals its name ([#164](https://github.com/crate-works/arocapi/issues/164)) ([a2002ee](https://github.com/crate-works/arocapi/commit/a2002ee8deb88a6f71cd6f90547c3a46adff108a))
* read OCFL content before the headers so unreadable content is a clean 500 ([0bd1a60](https://github.com/crate-works/arocapi/commit/0bd1a6057d85f0099679b3260cc002347c6b797a))
* reject a prisma option that isn't a Prisma 7 client with the arocapi models ([f767660](https://github.com/crate-works/arocapi/commit/f7676608896add6acd82beb0df1de8d00e281d32))
* rename /rocrate endpoint to /metadata ([19b65fc](https://github.com/crate-works/arocapi/commit/19b65fc415e64163f832d84f7657c14eccddd609))
* rename endpoint rocrate to metadata ([af3fd91](https://github.com/crate-works/arocapi/commit/af3fd91f2d8891dbfeb2a6f2b8b64ce82c995fc6))
* require Prisma 7 as the @prisma/client peer ([089d4bc](https://github.com/crate-works/arocapi/commit/089d4bc1109645dbdcac4490761a1eb10942bdc5))
* sandbox the Content and Metadata the library delivers ([#134](https://github.com/crate-works/arocapi/issues/134)) ([27ff49e](https://github.com/crate-works/arocapi/commit/27ff49eb6978c05d60e837aa1e07061e12dccb3e))
* search edge cases across the route and both backends ([2e924ef](https://github.com/crate-works/arocapi/commit/2e924efdfde88d814be7b767ce1150e99b96da38))
* ship only the library in the package ([651cd84](https://github.com/crate-works/arocapi/commit/651cd84b2f8370ab68237988cddb02a83938019e))
* ship the generated Prisma declarations and type the prisma option structurally ([2f29088](https://github.com/crate-works/arocapi/commit/2f290889a59ec398a5d01c82b44bac961de72794)), closes [#92](https://github.com/crate-works/arocapi/issues/92)
* trust only safe 4xx errors and let routes rely on errorHandler ([c8fcf46](https://github.com/crate-works/arocapi/commit/c8fcf46dfb4b05728a004c94b5064a5068b0094f)), references [#50](https://github.com/crate-works/arocapi/issues/50)

### Code Refactoring

* rename TransformerContext to RequestContext ([bb44756](https://github.com/crate-works/arocapi/commit/bb4475675eb08ed49fc2376a95552fe5644540aa))
* replace hiddenResponse with isAuthenticated and promptLoginForHidden ([0da1892](https://github.com/crate-works/arocapi/commit/0da1892fc756fbed38c7c380eefc38981034faaa))

## [4.0.1](https://github.com/Language-Research-Technology/arocapi/compare/v4.0.0...v4.0.1) (2026-05-10)

### Bug Fixes

- add type ReadableStream to supported file stream ([#22](https://github.com/Language-Research-Technology/arocapi/issues/22)) ([3178ac7](https://github.com/Language-Research-Technology/arocapi/commit/3178ac737694ad9cab25baea75dfba644f189f75))

## [4.0.0](https://github.com/Language-Research-Technology/arocapi/compare/v3.0.0...v4.0.0) (2026-04-29)

### ⚠ BREAKING CHANGES

- arocapi no longer decorates fastify.prisma or
  fastify.opensearch; consumers must close over their own client
  references. Arocapi no longer calls
  prisma.$connect()/$disconnect() or opensearch.ping()/close() —
  consumers now own connecting before registration and closing on
  shutdown.

### Features

- replace decoration with options-based dependency injection ([#20](https://github.com/Language-Research-Technology/arocapi/issues/20)) ([aa5c6b7](https://github.com/Language-Research-Technology/arocapi/commit/aa5c6b706f039db49e882ce5b0d1ff952dfc6678))

### Bug Fixes

- **files:** filter by entity.memberOf instead of entity.id ([#21](https://github.com/Language-Research-Technology/arocapi/issues/21)) ([a6f27bd](https://github.com/Language-Research-Technology/arocapi/commit/a6f27bd37357fbe0e77ace102c4059ade02e6e0a))

## [3.0.0](https://github.com/Language-Research-Technology/arocapi/compare/v2.1.0...v3.0.0) (2026-03-31)

### ⚠ BREAKING CHANGES

- Entity and File primary keys change from auto-increment
  integers to string-based IDs. Entity.rocrateId is renamed to Entity.id,
  File.fileId is renamed to File.id. File now has an entityId foreign key
  to Entity instead of Entity having a fileId. Redundant fields removed
  from File (memberOf, rootCollection, contentLicenseId).

Also includes:

- findFirst replaced with findUnique for primary key lookups
- Promise.all for parallel count+findMany queries
- Simplified transformer types (removed discriminated unions)

* Existing databases must run the migration to rename
  tables from Entity/File to entity/file.
* update to prisma 7.x

### Features

- make geohashPrecision optional in search aggregations ([#14](https://github.com/Language-Research-Technology/arocapi/issues/14)) ([9e4a546](https://github.com/Language-Research-Technology/arocapi/commit/9e4a546b50b0681ebcd0aba3ec3a053806a46e16))
- return 422 for malformed OpenSearch query syntax ([#15](https://github.com/Language-Research-Technology/arocapi/issues/15)) ([38280cb](https://github.com/Language-Research-Technology/arocapi/commit/38280cbd1c5e26fe47fd330d5bc30bab5bbb3903))
- update to prisma 7.x ([117efa0](https://github.com/Language-Research-Technology/arocapi/commit/117efa0286278ab587ffd3d318e09cde6691018f))
- use string primary keys and normalise Entity/File schema ([#19](https://github.com/Language-Research-Technology/arocapi/issues/19)) ([a864503](https://github.com/Language-Research-Technology/arocapi/commit/a864503c61665f82bc3912beeb91794320ee1482))

### Bug Fixes

- rename database tables to lowercase ([#18](https://github.com/Language-Research-Technology/arocapi/issues/18)) ([921fe65](https://github.com/Language-Research-Technology/arocapi/commit/921fe65c0f72bb088102b3fd0e401de8175b85c9))
- typescript error ([d078263](https://github.com/Language-Research-Technology/arocapi/commit/d078263bb2bec19fb12b7ed670b2542740ddf323))

## [2.1.0](https://github.com/Language-Research-Technology/arocapi/compare/v2.0.4...v2.1.0) (2026-03-18)

### Features

- refactor the search endpoint to allow for customisation ([#10](https://github.com/Language-Research-Technology/arocapi/issues/10)) ([66c9ac8](https://github.com/Language-Research-Technology/arocapi/commit/66c9ac827525aa45dc26d57d4cd1e97a9452c380))

## [2.0.4](https://github.com/Language-Research-Technology/arocapi/compare/v2.0.3...v2.0.4) (2026-02-12)

### Bug Fixes

- remove MySQL-specific prefix length from File unique constraint ([4c8d1c1](https://github.com/Language-Research-Technology/arocapi/commit/4c8d1c168d1f66b91da09b5cf8a61ca262979dc9))

## [2.0.3](https://github.com/Language-Research-Technology/arocapi/compare/v2.0.2...v2.0.3) (2026-02-10)

### Bug Fixes

- loosen the id schema so that any URI is acceptable ([a187d20](https://github.com/Language-Research-Technology/arocapi/commit/a187d204e8ad002f056464822ace0e737e32d0af))

## [2.0.2](https://github.com/Language-Research-Technology/arocapi/compare/v2.0.1...v2.0.2) (2026-02-09)

### Bug Fixes

- make sure search returns everything on an empty search ([c6204e6](https://github.com/Language-Research-Technology/arocapi/commit/c6204e61b5134ceb28b57d314f99fed42b72f677))

## [2.0.1](https://github.com/Language-Research-Technology/arocapi/compare/v2.0.0...v2.0.1) (2026-01-22)

### Bug Fixes

- **search:** use keyword subfield for term aggregations ([80930a8](https://github.com/Language-Research-Technology/arocapi/commit/80930a82551fa2d3ef8ae50a8084ccc5fdce2eb3))
- update to latest oni ([4d8d1f9](https://github.com/Language-Research-Technology/arocapi/commit/4d8d1f9cd377e51f491d19f80b9149b0c54c3f26))

## [2.0.0](https://github.com/Language-Research-Technology/arocapi/compare/v1.2.2...v2.0.0) (2025-12-11)

### ⚠ BREAKING CHANGES

- The rocrate JSON column has been removed from the Entity table.
  RO-Crate metadata is now served exclusively via the roCrateHandler from external
  sources (filesystem, S3, etc.) rather than being stored in the database.

Changes:

- Remove rocrate column from Prisma schema
- Add migration to drop the column
- Update seed script and loadEntities to not store rocrate
- Remove rocrate from OpenSearch index mapping
- Update all test files to remove rocrate from mock data
- Update documentation to clarify rocrate is not stored in DB

The /entity/:id/rocrate endpoint continues to work using the configured
roCrateHandler to serve RO-Crate data from external storage.

- memberOf and rootCollection fields now return objects
  with {id, name} instead of string IDs. When the referenced parent entity
  doesn't exist, the field returns null.

* Add EntityReference type for memberOf/rootCollection fields
* Add BaseEntity type for intermediate transformation state
* Add resolveEntityReferences helper for batch-fetching parent entities
* Update StandardEntity type to use EntityReference | null

This provides richer entity data without requiring additional API calls
to resolve parent entity names.

### Features

- remove rocrate column from Entity table ([942914e](https://github.com/Language-Research-Technology/arocapi/commit/942914e5668ee716dad3bfb99246398c3047cb83))
- transform memberOf and rootCollection to objects with id and name ([f2cae2a](https://github.com/Language-Research-Technology/arocapi/commit/f2cae2a2bc35d2acedccf2b68766eb716fb4128b))

## [1.2.2](https://github.com/Language-Research-Technology/arocapi/compare/v1.2.1...v1.2.2) (2025-12-03)

### Bug Fixes

- bump for release ([f8e4c00](https://github.com/Language-Research-Technology/arocapi/commit/f8e4c006b51c2238acc078ace3befbb674b3ae98))

## [1.2.1](https://github.com/Language-Research-Technology/arocapi/compare/v1.2.0...v1.2.1) (2025-12-03)

### Bug Fixes

- errors with error type console logs ([d54fd05](https://github.com/Language-Research-Technology/arocapi/commit/d54fd05e3f30c9735e92ac8e9b8dd987f471b58c))

## [1.2.0](https://github.com/Language-Research-Technology/arocapi/compare/v1.1.0...v1.2.0) (2025-10-30)

### Features

- add development server with file handler and Oni UI integration ([0dba3e4](https://github.com/Language-Research-Technology/arocapi/commit/0dba3e4e6efb0cc8ee848e1f41d85d4dc246e868))
- add entity transformer system ([7c639de](https://github.com/Language-Research-Technology/arocapi/commit/7c639dec3e2d42cc211f5d2a49b64c8444239a58))
- add file and RO-Crate handler system with streaming support ([cffe023](https://github.com/Language-Research-Technology/arocapi/commit/cffe0239029cec06d4fb9fdee29e53b1e22a8561))
- add support for File entity type ([edab2bb](https://github.com/Language-Research-Technology/arocapi/commit/edab2bb90395562529b3a574ca6c999267394964))
- add tests ([dde7485](https://github.com/Language-Research-Technology/arocapi/commit/dde748553da3486f6e8d3216616511ac05ab6a0c))
- create dummy data for development ([747c774](https://github.com/Language-Research-Technology/arocapi/commit/747c774b1de9cc9bb857bdeefe4210d065dd2ef8))
- refactor in line with latest API changes ([7bc19d8](https://github.com/Language-Research-Technology/arocapi/commit/7bc19d8e6a379715874fb12549e13ccd72f28163))
- switch entityType to a string so we don't restrict upstream types ([24b9e72](https://github.com/Language-Research-Technology/arocapi/commit/24b9e72d7a437248fc043a87fec4dc570e1d6ec2))

### Bug Fixes

- add migration for entityType ([56c1dc5](https://github.com/Language-Research-Technology/arocapi/commit/56c1dc538b15beae3600e05091a1d755f5138750))
- broken types from test additions ([e12d7a0](https://github.com/Language-Research-Technology/arocapi/commit/e12d7a0242b241436bf4da69cead8bfaa9bcbcd7))
- fixes after testing against oni ([32b1b87](https://github.com/Language-Research-Technology/arocapi/commit/32b1b87a7a3b183f738e48f47e510f6d9b67e21a))
- issues picked up in review ([f0587b1](https://github.com/Language-Research-Technology/arocapi/commit/f0587b1a7ddf51021e759bbfc504af26a0ca1fed))
- make changes for upcoming prisma v7 ([bfce95a](https://github.com/Language-Research-Technology/arocapi/commit/bfce95a84df6776195306b3d7e70987da9d710ee))
- recordType is now a scalar ([8b064cc](https://github.com/Language-Research-Technology/arocapi/commit/8b064ccc738724ae5dca4598449704c23ea98cb0))
- vite 4 uses esbuild and needs v8 ignore comments preserved ([29de4ad](https://github.com/Language-Research-Technology/arocapi/commit/29de4ad30ea4bc1d16a0fa4634e7be49c2a6deef))
- vite4 has better coverage detection - fill in the blanks ([8f3829e](https://github.com/Language-Research-Technology/arocapi/commit/8f3829e63bcf92bd82caf394afe06e6db39b3706))

## [1.1.0](https://github.com/Language-Research-Technology/arocapi/compare/v1.0.5...v1.1.0) (2025-08-27)

### Features

- make the API mountable ([edf1c24](https://github.com/Language-Research-Technology/arocapi/commit/edf1c24952a1e11f39ffd2c0ca1d63365333b32c))

### Bug Fixes

- finalise move to prisma multi-model ([0681330](https://github.com/Language-Research-Technology/arocapi/commit/0681330bc51508dccbb4fb2258e2dc17b411a641))

## [1.0.5](https://github.com/Language-Research-Technology/arocapi/compare/v1.0.4...v1.0.5) (2025-08-26)

### Bug Fixes

- migrate to per file prisma models ([c9cad6c](https://github.com/Language-Research-Technology/arocapi/commit/c9cad6cec4d1a49e6c9833643fee22fe25d8396f))

## [1.0.4](https://github.com/Language-Research-Technology/arocapi/compare/v1.0.3...v1.0.4) (2025-08-26)

### Bug Fixes

- add @prisma/config as a dependency for generate to work postinstall ([a180dfd](https://github.com/Language-Research-Technology/arocapi/commit/a180dfd151ab801ce67ecc37de14e6c105f4e824))

## [1.0.3](https://github.com/Language-Research-Technology/arocapi/compare/v1.0.2...v1.0.3) (2025-08-26)

### Bug Fixes

- add repository.url to package.json for provenance ([2cc35b9](https://github.com/Language-Research-Technology/arocapi/commit/2cc35b9d8c79ecc6037f77cf2ca00f29529ede0d))

## [1.0.2](https://github.com/Language-Research-Technology/arocapi/compare/v1.0.1...v1.0.2) (2025-08-26)

### Bug Fixes

- update zod ([69115f8](https://github.com/Language-Research-Technology/arocapi/commit/69115f83275805d2707ce241752edb54807443fb))

## [1.0.1](https://github.com/Language-Research-Technology/arocapi/compare/v1.0.0...v1.0.1) (2025-08-26)

### Bug Fixes

- publish to npm with semantic release ([e5f6418](https://github.com/Language-Research-Technology/arocapi/commit/e5f6418254b223286e17a9901e7624f08e545bfb))
- update package.json keywords ([bf286a3](https://github.com/Language-Research-Technology/arocapi/commit/bf286a3a79c6e6afe1d5632150496ba7536f7a30))

## 1.0.0 (2025-08-26)

### Features

- add CORS support ([93924b6](https://github.com/Language-Research-Technology/arocapi/commit/93924b6bec506358996b261ec72e811e433e7827))
- add mysql to docker ([f50fc95](https://github.com/Language-Research-Technology/arocapi/commit/f50fc957f898452013c1107155efc8971b8a20ec))
- bootstrap fastlify ([90660ac](https://github.com/Language-Research-Technology/arocapi/commit/90660ac9c88af8e79d2ffdf20cac324c3944c02f))
- implement rocrate path ([e50e86a](https://github.com/Language-Research-Technology/arocapi/commit/e50e86a22c4e2d06b122c5703c776d9d476a2b17))
- implement search api ([f7b0197](https://github.com/Language-Research-Technology/arocapi/commit/f7b0197d23988f21c6f2c52e1e494762bcd6b6de))
- Make the API mountable ([527b24e](https://github.com/Language-Research-Technology/arocapi/commit/527b24e70dd814fd92e3ceeeda52782afd8d293f))
- start on entities ([08c6d9b](https://github.com/Language-Research-Technology/arocapi/commit/08c6d9b1742f29650597491a11c9dd6955a050a6))

### Bug Fixes

- catch errors ([f860c67](https://github.com/Language-Research-Technology/arocapi/commit/f860c67c9f12e30edbd127c99ee1be333a2561d3))
- clean up the dist dir before dev ([690200a](https://github.com/Language-Research-Technology/arocapi/commit/690200a90cfbbab0e4ea7da0cdcd7d3ca6cee31c))
- database URL loading ([b0d6a1a](https://github.com/Language-Research-Technology/arocapi/commit/b0d6a1aa48b71fffcbbd64d957be860ec8705fa7))
- move to node type stripping instead of tsx ([c944bac](https://github.com/Language-Research-Technology/arocapi/commit/c944bac29ff222021629864cc9a41a03e3d57bd6))
- package.json name and description ([2227bde](https://github.com/Language-Research-Technology/arocapi/commit/2227bdead279bb818492830c2d9a056206da8adc))
- remove unneeded entries from tsconfig.json ([4b489da](https://github.com/Language-Research-Technology/arocapi/commit/4b489daded817ff8e75e8b54381069bd49958b6d))
- switch back to mysql 8 to avoide buffer errors ([59e8672](https://github.com/Language-Research-Technology/arocapi/commit/59e86721edd2dd57045937d46c66bb0bd3be6cd7))
- update pnpm lock ([254a2b5](https://github.com/Language-Research-Technology/arocapi/commit/254a2b55036500d33f2f75a5b97d0d10fd3c32d4))
