import type { BackendSearchCapability, FacetBucket } from './backend.js';
import type { Violation } from './requestFilters.js';

type FacetSize = BackendSearchCapability['facetSize'];

const isPositiveInteger = (value: unknown) => Number.isInteger(value) && (value as number) > 0;

/**
 * A reference backend's `facetSize` capability from its option, throwing on a bad one
 */
export const facetSizeCapability = (facetSize: FacetSize): { facetSize?: FacetSize } => {
  if (facetSize === undefined) {
    return {};
  }
  if (!isPositiveInteger(facetSize.default) || !isPositiveInteger(facetSize.max) || facetSize.max < facetSize.default) {
    throw new Error('facetSize needs default and max as positive integers, with max at least default');
  }

  return { facetSize: { default: facetSize.default, max: facetSize.max } };
};

const isStringFacet = ({ facets, filters }: BackendSearchCapability, name: string) =>
  Object.hasOwn(facets, name) && Object.hasOwn(filters, name) && filters[name].type === 'string';

/**
 * Why a request's `facetSize` doesn't fit the backend's capabilities
 */
export const facetSizeViolations = (
  capabilities: BackendSearchCapability,
  requested: Record<string, number> | undefined,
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
 * Each `string` facet's size: the requested one, else the default; undefined when the backend declares no `facetSize`
 */
export const resolveFacetSizes = (capabilities: BackendSearchCapability, requested: Record<string, number> = {}) => {
  const { facetSize } = capabilities;
  if (!facetSize) {
    return undefined;
  }

  return Object.fromEntries(
    Object.keys(capabilities.facets)
      .filter((name) => isStringFacet(capabilities, name))
      .map((name) => [name, Object.hasOwn(requested, name) ? requested[name] : facetSize.default]),
  );
};

/**
 * Cut each facet to its size, given Facet values fetched up to one past it, listing the facets that had more
 */
export const limitFacets = (facets: Record<string, FacetBucket[]>, facetSizes: Record<string, number> = {}) => {
  const sizeOf = (name: string) => (Object.hasOwn(facetSizes, name) ? facetSizes[name] : undefined);

  return {
    facets: Object.fromEntries(Object.entries(facets).map(([name, buckets]) => [name, buckets.slice(0, sizeOf(name))])),
    incompleteFacets: Object.keys(facets).filter((name) => facets[name].length > (sizeOf(name) ?? Infinity)),
  };
};
