import type { BackendSearchCapability, FacetBucket, FacetSize, FacetSizes } from './backend.js';
import { isPositiveInteger } from './fields.js';
import type { Violation } from './requestFilters.js';

const DEFAULT_FACET_SIZE: FacetSize = { default: 20, max: 1000 };

/**
 * A reference backend's `facetSize` capability from its option, the built-in facet size when omitted, throwing on a
 * bad one
 */
export const facetSizeCapability = (facetSize: FacetSize = DEFAULT_FACET_SIZE): FacetSize => {
  if (!isPositiveInteger(facetSize.default) || !isPositiveInteger(facetSize.max) || facetSize.max < facetSize.default) {
    throw new Error('facetSize needs default and max as positive integers, with max at least default');
  }

  return { default: facetSize.default, max: facetSize.max };
};

const isStringFacet = ({ facets, filters }: BackendSearchCapability, name: string) =>
  Object.hasOwn(facets, name) && Object.hasOwn(filters, name) && filters[name].type === 'string';

/**
 * Why a request's `facetSize` doesn't fit the backend's capabilities
 */
export const facetSizeViolations = (
  capabilities: BackendSearchCapability,
  requested: FacetSizes | undefined,
): Violation[] => {
  if (requested === undefined) {
    return [];
  }

  const { facetSize } = capabilities;
  if (!facetSize) {
    return [{ field: '/facetSize', message: "facetSize isn't supported", value: requested }];
  }

  return Object.entries(requested).flatMap(([name, size]): Violation[] => {
    const field = `/facetSize/${name}`;
    if (!isStringFacet(capabilities, name)) {
      return [{ field, message: `${name} isn't a declared string facet`, value: size }];
    }
    if (size < 1 || size > facetSize.max) {
      return [{ field, message: `${name} must be from 1 to ${facetSize.max}`, value: size }];
    }

    return [];
  });
};

/**
 * A resolver of each `string` facet's size: the requested one, else the default; undefined when the backend declares
 * no `facetSize`
 */
export const facetSizeResolver = (capabilities: BackendSearchCapability) => {
  const { facetSize } = capabilities;
  const stringFacets = Object.keys(capabilities.facets).filter((name) => isStringFacet(capabilities, name));

  return (requested: FacetSizes = {}) =>
    facetSize &&
    Object.fromEntries(
      stringFacets.map((name) => [name, Object.hasOwn(requested, name) ? requested[name] : facetSize.default]),
    );
};

const sizeOf = (facetSizes: FacetSizes = {}, name: string) =>
  Object.hasOwn(facetSizes, name) ? facetSizes[name] : undefined;

/**
 * How many Facet values a backend fetches for a facet: one past its size, so `limitFacets` can tell it had more;
 * undefined, for every value, when it has no size
 */
export const facetFetchSize = (facetSizes: FacetSizes | undefined, name: string) => {
  const size = sizeOf(facetSizes, name);

  return size === undefined ? undefined : size + 1;
};

/**
 * Cut each facet to its size, given Facet values fetched up to one past it, listing the facets that had more
 */
export const limitFacets = (facets: Record<string, FacetBucket[]>, facetSizes?: FacetSizes) => ({
  facets: Object.fromEntries(
    Object.entries(facets).map(([name, buckets]) => [name, buckets.slice(0, sizeOf(facetSizes, name))]),
  ),
  incompleteFacets: Object.keys(facets).filter((name) => facets[name].length > (sizeOf(facetSizes, name) ?? Infinity)),
});
