import type { SortOrder } from '@opensearch-project/opensearch/api/_types/_common.js';
import type { QueryContainer } from '@opensearch-project/opensearch/api/_types/_common.query_dsl.js';
import type { FieldDeclarations } from '../fields.js';

// A labelled field's value and label pairs are nested documents, so queries and sorts on it go through `nested`
const isLabelled = (fields: FieldDeclarations, name: string) => fields[name]?.type === 'labelled';

/** A query on a field's paths, inside `nested` for a labelled field */
export const nestedFor = (fields: FieldDeclarations, name: string, query: QueryContainer): QueryContainer =>
  isLabelled(fields, name) ? { nested: { path: name, query, score_mode: 'max' } } : query;

/** The field holding a field's exact form, as filters, sorts and facets compare it */
export const exactField = (fields: FieldDeclarations, name: string) => {
  switch (fields[name]?.type) {
    case 'text':
      return `${name}.exact`;
    case 'labelled':
      return `${name}.value`;
    default:
      return name;
  }
};

/** The field whose presence means a field has a value */
export const presenceField = (fields: FieldDeclarations, name: string) =>
  isLabelled(fields, name) ? exactField(fields, name) : name;

/** The field a field's words are matched on: a labelled field's label */
export const textField = (fields: FieldDeclarations, name: string) =>
  isLabelled(fields, name) ? `${name}.label.text` : name;

/** A sort on a field, with missing values last: a labelled field sorts by its label */
export const sortOn = (fields: FieldDeclarations, name: string, order: SortOrder) =>
  isLabelled(fields, name)
    ? { [`${name}.label`]: { order, missing: '_last' as const, nested: { path: name } } }
    : { [exactField(fields, name)]: { order, missing: '_last' as const } };
