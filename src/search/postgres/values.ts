import { type Sql, sqltag as sql } from '@prisma/client/runtime/client';
import { type FieldDeclarations, type FieldType, type Scalar, toWire } from '../fields.js';

const TEXT_SEARCH_CONFIG = sql`'simple'::regconfig`;

// Postgres keeps `song.wav` or `NT1-009` as one word, so words are split at ASCII punctuation, in values and queries
const PUNCTUATION = '[!-/:-@[-`{-~]+';
const PUNCTUATION_RUNS = new RegExp(PUNCTUATION, 'g');

const splitWords = (text: string) => text.replace(PUNCTUATION_RUNS, ' ').trim();

export const stringsAt = (path: string) => `${path} ? (@.type() == "string")`;

/** The words of the strings a `stringsAt` path finds in a search document's values, split at punctuation */
export const wordsAt = (path: Sql) => sql`to_tsvector(${TEXT_SEARCH_CONFIG}, (
  SELECT coalesce(jsonb_agg(regexp_replace(item.value #>> '{}', ${PUNCTUATION}::text, ' ', 'g') ORDER BY item.n), '[]')
  FROM jsonb_path_query(docs."values", (${path})::jsonpath) WITH ORDINALITY AS item(value, n)
))`;

// Quoted, so a word split into parts stays a phrase; a quote left open runs to the end, as Postgres reads it
const websearchWords = (query: string) =>
  query.replace(/-?"[^"]*"?|[^\s"]+/g, (piece) => {
    const [, not, quoted, word] = /^(-?)(")?(.*)$/s.exec(piece) as RegExpExecArray;
    if (quoted) {
      return `${not}"${splitWords(word.replaceAll('"', ''))}"`;
    }
    const parts = splitWords(word);

    return parts === word ? piece : parts && `${not}"${parts}"`;
  });

/**
 * A text query, parsed as `websearch_to_tsquery` (`websearch`), `plainto_tsquery` (`plain`) or `phraseto_tsquery`
 * (`phrase`) would, with each word that has punctuation in it a phrase of its parts
 * Postgres parses it once while planning, so it can use the text indexes
 */
export const textQuery = (parser: 'websearch' | 'plain' | 'phrase', text: string) => {
  if (parser === 'phrase') {
    return sql`phraseto_tsquery(${TEXT_SEARCH_CONFIG}, ${splitWords(text)}::text)`;
  }
  const query =
    parser === 'websearch'
      ? websearchWords(text)
      : text
          .split(/\s+/)
          .map(splitWords)
          .filter(Boolean)
          .map((word) => `"${word}"`)
          .join(' ');

  return sql`websearch_to_tsquery(${TEXT_SEARCH_CONFIG}, ${query}::text)`;
};

const isLabelled = (fields: FieldDeclarations, field: string) => fields[field]?.type === 'labelled';

/** A JSON path to a field's values in a search row: none when missing, one per array item */
export const valuesPath = (field: string) => `$."${field}"[*]`;

/** A JSON path to the values filters compare: a labelled field's `value`s */
export const matchPath = (fields: FieldDeclarations, field: string) =>
  isLabelled(fields, field) ? `${valuesPath(field)}."value"` : valuesPath(field);

/** A search row condition: a field's compared value equals one of the JSON `literals`, which the `values` index serves */
export const valueEquals = (fields: FieldDeclarations, field: string, literals: string[]) =>
  sql`search."values" @? ${`${matchPath(fields, field)} ? (${literals.map((literal) => `@ == ${literal}`).join(' || ')})`}::jsonpath`;

/** A JSON path to the strings whose words a field's text search covers: a labelled field's `label`s */
export const textPath = (fields: FieldDeclarations, field: string) =>
  isLabelled(fields, field) ? `${valuesPath(field)}."label"` : `$."${field}"`;

/**
 * A `FROM` item of a search row's values for a field, as `field.value` text
 */
export const valuesOf = (field: string) =>
  sql`LATERAL (SELECT jsonb_path_query(search."values", ${valuesPath(field)}::jsonpath) #>> '{}' AS value) AS field`;

/**
 * Text as the field's type, comparing as OpenSearch does: strings in code point order
 */
const typed = (type: FieldType, text: Sql) => {
  switch (type) {
    case 'number':
      return sql`(${text})::float8`;
    case 'date':
      return sql`(${text})::timestamptz`;
    case 'boolean':
      return sql`(${text})::boolean`;
    default:
      return sql`(${text}) COLLATE "C"`;
  }
};

/** A search row's sort key for a field: a labelled field's `label` */
export const sortKey = (fields: FieldDeclarations, field: string) =>
  typed(
    fields[field].type,
    isLabelled(fields, field)
      ? sql`search."values" -> ${field}::text ->> 'label'`
      : sql`search."values" ->> ${field}::text`,
  );

export const fieldValue = (type: FieldType) => typed(type, sql`field.value`);

export const parameter = (type: FieldType, value: Scalar) => typed(type, sql`${String(toWire(value))}::text`);
