import { describe, expect, it } from 'vitest';
import { capabilitiesFromFields } from './fields.js';

describe('capabilitiesFromFields', () => {
  it('publishes each role under the field name, with text and keyword as string', () => {
    const capabilities = capabilitiesFromFields({
      name: { type: 'text', label: 'Title', advanced: true, sort: true },
      description: { type: 'text', advanced: true },
      inLanguage: { type: 'keyword', label: 'Language', facet: true },
      mediaType: { type: 'keyword', facet: true },
      originatedOn: { type: 'date', label: 'Date', filter: true, sort: true },
      pages: { type: 'number', filter: true },
      hasContent: { type: 'boolean', facet: true },
      location: { type: 'geo' },
    });

    expect(capabilities).toEqual({
      filters: {
        inLanguage: { type: 'string', label: 'Language' },
        mediaType: { type: 'string' },
        originatedOn: { type: 'date', label: 'Date' },
        pages: { type: 'number' },
        hasContent: { type: 'boolean' },
      },
      facets: {
        inLanguage: { label: 'Language' },
        mediaType: {},
        hasContent: {},
      },
      sorts: {
        name: { label: 'Title' },
        originatedOn: { label: 'Date' },
      },
      searchTypes: {
        basic: {},
        advanced: {
          fields: {
            name: { label: 'Title' },
            description: {},
          },
        },
      },
      geo: { supported: true },
    });
  });

  it('omits advanced search and geo when no field supports them', () => {
    expect(capabilitiesFromFields({ name: { type: 'text' } })).toEqual({
      filters: {},
      facets: {},
      sorts: {},
      searchTypes: { basic: {} },
      geo: { supported: false },
    });
  });

  it('never publishes a field with no role', () => {
    const capabilities = capabilitiesFromFields({
      name: { type: 'text', basic: false },
      draft: { type: 'boolean' },
      rootCollection: { type: 'keyword', filter: false, facet: false, sort: false, advanced: false },
    });

    expect(JSON.stringify(capabilities)).not.toMatch(/name|draft|rootCollection/);
  });

  it('publishes a text field filtered on as a string filter', () => {
    expect(capabilitiesFromFields({ name: { type: 'text', filter: true } }).filters).toEqual({
      name: { type: 'string' },
    });
  });

  it.each([null, 'yes', 1])('rejects the facet %j as not a boolean', (facet) => {
    expect(() => capabilitiesFromFields({ code: { type: 'keyword', facet: facet as unknown as boolean } })).toThrow(
      `"code" has a bad facet ${JSON.stringify(facet)}`,
    );
  });
});

describe('labelled fields', () => {
  it('publishes a labelled filter and facet as a string filter', () => {
    const capabilities = capabilitiesFromFields({
      licence: { type: 'labelled', label: 'Licence', filter: true },
      inLanguage: { type: 'labelled', facet: true },
    });

    expect(capabilities.filters).toEqual({
      licence: { type: 'string', label: 'Licence' },
      inLanguage: { type: 'string' },
    });
    expect(capabilities.facets).toEqual({ inLanguage: {} });
  });

  it('publishes a labelled advanced field and accepts one in basic search with a weight', () => {
    const capabilities = capabilitiesFromFields({
      inLanguage: { type: 'labelled', label: 'Language', advanced: true },
      licence: { type: 'labelled', basic: true, weight: 3 },
    });

    expect(capabilities.searchTypes).toEqual({
      basic: {},
      advanced: { fields: { inLanguage: { label: 'Language' } } },
    });
  });

  it.each(['keyword', 'date', 'number', 'boolean'] as const)('rejects a weight on a %s field', (type) => {
    expect(() => capabilitiesFromFields({ code: { type, weight: 2 } })).toThrow('"code"');
  });
});

describe('labelled sort', () => {
  it('publishes a labelled sort field in sorts', () => {
    expect(
      capabilitiesFromFields({ collection: { type: 'labelled', facet: true, sort: true, label: 'Collection' } }).sorts,
    ).toEqual({ collection: { label: 'Collection' } });
  });
});
