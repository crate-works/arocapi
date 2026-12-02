import type { QueryContainer } from '@opensearch-project/opensearch/api/_types/_common.query_dsl.js';
import { type FieldDeclarations, toWire } from '../fields.js';
import type { VisibilityCondition } from '../visibility.js';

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

/**
 * Translate a checked search visibility filter to an OpenSearch filter, comparing each field's exact form
 */
export const visibilityQuery = (condition: VisibilityCondition, fields: FieldDeclarations): QueryContainer => {
  const isLabelled = (field: string) => fields[field]?.type === 'labelled';
  const onField = (field: string, query: QueryContainer): QueryContainer =>
    isLabelled(field) ? { nested: { path: field, query } } : query;

  const translate = (node: VisibilityCondition): QueryContainer => {
    switch (node.type) {
      case 'and':
        return { bool: { filter: node.clauses.map(translate) } };
      case 'or':
        return node.clauses.length === 0
          ? { match_none: {} }
          : { bool: { should: node.clauses.map(translate), minimum_should_match: 1 } };
      case 'not':
        return { bool: { must_not: [translate(node.clause)] } };
      case 'in':
        return onField(node.field, { terms: { [exactField(fields, node.field)]: node.values.map(toWire) } });
      case 'present':
        return onField(node.field, {
          exists: { field: isLabelled(node.field) ? exactField(fields, node.field) : node.field },
        });
      case 'range':
        return {
          range: {
            [node.field]: Object.fromEntries(
              Object.entries(node.bounds).map(([bound, value]) => [bound, toWire(value)]),
            ),
          },
        };
    }
  };

  return translate(condition);
};
