# Glossary

## What is protected

An entity's data comes in three levels, each with its own guard.

**Record**: The summary of an entity returned in listings, search results and
direct entity requests: its name, description, type, membership and licences.
Guarded only by visibility: a request sees the whole Record or nothing.
_Avoid_: summary, entity metadata.

**Metadata**: An entity's full RO-Crate metadata document. Guarded by access,
under the entity's metadata licence. _Avoid_: crate, record.

**Content**: The bytes of a file. Only file entities have Content. Guarded by
access, under the file entity's content licence. _Avoid_: data, media.

**Row**: The stored database row of an entity or file, as the consumer's
indexer wrote it. May include `meta`, which can be large and private, so it is
handed to consumer callbacks but never sent as-is. Distinct from Record, which
is what a response carries. _Avoid_: stored entity, raw entity.

## How it is protected

**Visible**: An entity that exists for a given request. Only visible entities
appear in listings, search results, totals and facets, or can be fetched
directly. Decided by the consumer's visibility filters.

**Hidden**: An entity that isn't visible to a given request. Direct requests
for it get a 404, like a missing entity, unless the consumer prompts anonymous
requests to log in, which get a 401. _Avoid_: private, restricted (these
describe why something might be hidden, not the behaviour).

**Anonymous**: A request without valid credentials. Refusing an anonymous
request is a 401, so the client can prompt a login; refusing any other is a
403. In a repository without logins, no request is anonymous.

**Accessible**: Whether a request may read a visible entity's Metadata, and
its Content if it is a file. Decided by the consumer, who can also supply an
authorisation URL for requesting access. An entity can be visible but not
accessible.

**Denied**: The result of a request for Metadata or Content that isn't
accessible to it. It gets a 401 if the request is anonymous and a 403
otherwise, never 404, because the entity is visible. _Avoid_: restricted,
hidden.

## How it is searched

**Search backend**: What stores a repository's search documents and answers
its searches, applying visibility itself. The library ships OpenSearch and
Postgres ones, and a consumer may supply its own. _Avoid_: search engine,
search provider, query builder.

**Search document**: What a consumer supplies to make one entity searchable:
its id and values for the declared fields. Separate from the Record and the
Metadata, which the library never derives it from. _Avoid_: index document,
search record.

**Field declaration**: A consumer's statement of one field a search backend
holds: its type and its roles in basic search, advanced search, filters,
facets and sorting. A field with no role serves only visibility.
_Avoid_: mapping, schema, index field.

**Role**: A use a field declaration opts a field into: `basic`, `advanced`,
`filter`, `facet` or `sort`. Roles decide what `/capabilities` publishes.
_Avoid_: capability, flag.

**Labelled field**: A field whose values each have a label to show, such as
a collection's ID and its name. Filters and Facets use the value; sorts and
text search use the label; an advanced query matches the label's words or
the exact value. _Avoid_: display field, lookup field.

**Facet value**: One entry in a facet: `name`, the value a filter matches,
an optional `label` to show, and `count`, the matching entities that have
it. _Avoid_: bucket, facet item.

**Search visibility filter**: The consumer's rule for which search documents
are visible to a request, written over `id` and declared fields in one
language every search backend applies. Separate from the entity visibility
filter, a Prisma `where` over the database. _Avoid_: search query, access
filter.

## How it is stored

**Storage backend**: What delivers an entity's Metadata and a file's Content
to a request, by streaming the bytes, pointing at a file on disk or
redirecting elsewhere. It has a Metadata half and a Content half, which may
come from different places. The library ships local directory, S3 and OCFL
ones, and a consumer may supply its own. Metadata needn't be stored at all:
it may be kept in the database or generated on request. _Avoid_: file
handler, storage adapter, file system.

**Storage key**: Where a stored entity's Metadata or a file's Content sits in
its storage backend: a path below a root, a key in a bucket, or an OCFL
object id and logical path. Chosen by the consumer, never derived from the
entity id. _Avoid_: file path.

**Delivery**: How a storage backend hands one request its bytes: a stream, a
path on disk the library opens, a redirect, or, for Metadata only, a JSON
value the library serialises. HEAD and GET get the same delivery. _Avoid_:
result, response.
