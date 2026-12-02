import type { QueryContainer } from '@opensearch-project/opensearch/api/_types/_common.query_dsl.js';
import { matchedDateSpan } from '../advanced.js';
import type { AdvancedQuery } from '../backend.js';
import type { FieldDeclarations } from '../fields.js';
import { exactField, nestedFor, textField } from './paths.js';

const textMatch = (field: string, value: string, phrase: boolean): QueryContainer =>
  phrase ? { match_phrase: { [field]: value } } : { match: { [field]: { query: value, operator: 'and' } } };

/**
 * Translate an advanced query tree to OpenSearch DSL: text matches all words or the phrase, other types match exactly
 * A labelled field matches either way: its label's words, or its whole value exactly
 */
export const advancedQueryFor = (query: AdvancedQuery, fields: FieldDeclarations): QueryContainer => {
  switch (query.type) {
    case 'and':
      return { bool: { must: query.clauses.map((clause) => advancedQueryFor(clause, fields)) } };
    case 'or':
      return {
        bool: { should: query.clauses.map((clause) => advancedQueryFor(clause, fields)), minimum_should_match: 1 },
      };
    case 'not':
      return { bool: { must_not: [advancedQueryFor(query.clause, fields)] } };
    case 'match': {
      const { field, value, phrase } = query;
      const { type } = fields[field];
      if (type === 'date') {
        const { first, last } = matchedDateSpan(field, value);

        return { range: { [field]: { gte: first.toISOString(), lte: last.toISOString() } } };
      }
      if (type === 'text') {
        return textMatch(textField(fields, field), value, phrase);
      }
      const term: QueryContainer = { term: { [exactField(fields, field)]: value } };
      if (type !== 'labelled') {
        return term;
      }

      return nestedFor(fields, field, {
        bool: { should: [textMatch(textField(fields, field), value, phrase), term], minimum_should_match: 1 },
      });
    }
    default:
      return { match_all: {} };
  }
};
