import { type Sql, sqltag as sql } from '@prisma/client/runtime/client';
import { type FieldDeclarations, type FieldType, type Scalar, toWire } from '../fields.js';

export const TEXT_SEARCH_CONFIG = sql`'simple'::regconfig`;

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
