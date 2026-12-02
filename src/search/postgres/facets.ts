import { sqltag as sql } from '@prisma/client/runtime/client';
import { fieldValue, valuesOf, valuesPath } from './values.js';

/**
 * A facet's buckets over the `matched` rows: the `size` commonest values, or every value, most matches first
 */
export const valueBuckets = (name: string, size: number | null) => sql`(
  SELECT coalesce(jsonb_agg(
    jsonb_build_object('name', bucket.name, 'count', bucket.count) ORDER BY bucket.count DESC, bucket.name COLLATE "C"
  ), '[]')
  FROM (
    SELECT value.name, count(*)::int AS count
    FROM matched AS search, LATERAL (SELECT DISTINCT field.value AS name FROM ${valuesOf(name)}) AS value
    GROUP BY value.name
    ORDER BY count DESC, value.name COLLATE "C"
    LIMIT ${size}::int
  ) AS bucket
)`;

/**
 * A labelled facet's buckets over the `matched` rows, as `valueBuckets`, each with the label most entities give it,
 * ties to the first in code point order
 */
export const labelledBuckets = (name: string, size: number | null) => sql`(
  WITH pair AS (
    SELECT DISTINCT search.id, item ->> 'value' AS name, item ->> 'label' AS label
    FROM matched AS search, jsonb_path_query(search."values", ${valuesPath(name)}::jsonpath) AS item
  ),
  bucket AS (
    SELECT entity.name, count(*)::int AS count
    FROM (SELECT DISTINCT pair.id, pair.name FROM pair) AS entity
    GROUP BY entity.name
    ORDER BY count DESC, entity.name COLLATE "C"
    LIMIT ${size}::int
  ),
  label AS (
    SELECT DISTINCT ON (pair.name) pair.name, pair.label
    FROM pair
    WHERE pair.name IN (SELECT bucket.name FROM bucket)
    GROUP BY pair.name, pair.label
    ORDER BY pair.name, count(*) DESC, pair.label COLLATE "C"
  )
  SELECT coalesce(jsonb_agg(
    jsonb_build_object('name', bucket.name, 'label', label.label, 'count', bucket.count)
    ORDER BY bucket.count DESC, bucket.name COLLATE "C"
  ), '[]')
  FROM bucket JOIN label ON label.name = bucket.name
)`;

/**
 * A date facet's buckets over the `matched` rows: one per UTC year with matches, named `YYYY`, in year order
 */
export const yearBuckets = (name: string) => sql`(
  SELECT coalesce(jsonb_agg(
    jsonb_build_object('name', to_char(bucket.year, 'YYYY'), 'count', bucket.count) ORDER BY bucket.year
  ), '[]')
  FROM (
    SELECT value.year, count(*)::int AS count
    FROM matched AS search, LATERAL (
      SELECT DISTINCT date_trunc('year', ${fieldValue('date')} AT TIME ZONE 'UTC') AS year FROM ${valuesOf(name)}
    ) AS value
    GROUP BY value.year
  ) AS bucket
)`;
