import type { BackendSearchCapability } from './backend.js';

export type FieldType = 'text' | 'keyword' | 'labelled' | 'date' | 'number' | 'boolean' | 'geo';

export type FieldDeclaration = {
  type: FieldType;
  label?: string;
  /** Text and labelled fields only: 1–4, default 1 */
  weight?: number;
  /** Default true for text fields, false for others */
  basic?: boolean;
  advanced?: boolean;
  filter?: boolean;
  /** Implies `filter`. The backend's `facetSize` option limits its Facet values */
  facet?: boolean;
  sort?: boolean;
};

export type FieldDeclarations = Record<string, FieldDeclaration>;

const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED: readonly string[] = ['id', 'AND', 'OR', 'NOT'];
const FIELD_TYPES: readonly string[] = ['text', 'keyword', 'labelled', 'date', 'number', 'boolean', 'geo'];
const STRING_TYPES: readonly FieldType[] = ['text', 'keyword', 'labelled'];

export const isPositiveInteger = (value: unknown) => Number.isInteger(value) && (value as number) > 0;

const checkDeclaration = (name: string, declaration: FieldDeclaration) => {
  if (!FIELD_NAME.test(name)) {
    return `must match ${FIELD_NAME}`;
  }
  if (RESERVED.includes(name)) {
    return 'is reserved';
  }

  const { type, weight, facet } = declaration;
  if (!FIELD_TYPES.includes(type)) {
    return `has unknown type "${type}"`;
  }
  if (type === 'geo') {
    const role = (['basic', 'advanced', 'filter', 'facet', 'sort'] as const).find((r) => declaration[r]);
    if (role) {
      return `is a geo field, which can't have the ${role} role`;
    }
  }
  if (name === 'relevance' && declaration.sort) {
    return "can't be a sort field, as relevance is always a sort";
  }
  if (weight !== undefined && ((type !== 'text' && type !== 'labelled') || !isPositiveInteger(weight) || weight > 4)) {
    return 'has a bad weight: only a text or labelled field has one, from 1 to 4';
  }
  if (facet !== undefined && typeof facet !== 'boolean') {
    return facet !== null && typeof facet === 'object'
      ? "sets a facet size: facet sizes are set by the search backend's facetSize option"
      : `has a bad facet ${JSON.stringify(facet)}: it is true, false or absent`;
  }
  if (facet && type === 'number') {
    return "is a number field, which can't be a facet";
  }
  if (declaration.basic && !STRING_TYPES.includes(type)) {
    return `is a ${type} field, which can't be in basic search`;
  }

  return undefined;
};

/**
 * Throw on a field declaration a search backend can't hold
 */
const validateFields = (fields: FieldDeclarations) => {
  let geoField: string | undefined;

  for (const [name, declaration] of Object.entries(fields)) {
    const problem = checkDeclaration(name, declaration);
    if (problem) {
      throw new Error(`Search field "${name}" ${problem}`);
    }

    if (declaration.type === 'geo') {
      if (geoField) {
        throw new Error(`Search field "${name}" is a second geo field, after "${geoField}": only one is allowed`);
      }
      geoField = name;
    }
  }
};

const filterType = (type: FieldType) =>
  STRING_TYPES.includes(type) ? 'string' : (type as 'date' | 'number' | 'boolean');

/** The scalar type a field's values compare as: a labelled field's `value` is a keyword */
export const comparedType = (type: FieldType) => (type === 'labelled' ? 'keyword' : type);

/**
 * Derive a search backend's `/capabilities`-shaped capabilities from its field declarations
 */
export const capabilitiesFromFields = (fields: FieldDeclarations): BackendSearchCapability => {
  validateFields(fields);

  const declared = Object.entries(fields);
  const publish = <Published extends object>(
    hasRole: (declaration: FieldDeclaration) => unknown,
    describe: (declaration: FieldDeclaration) => Published = () => ({}) as Published,
  ) =>
    Object.fromEntries(
      declared
        .filter(([, declaration]) => hasRole(declaration))
        .map(([name, declaration]) => [
          name,
          { ...describe(declaration), ...(declaration.label !== undefined && { label: declaration.label }) },
        ]),
    );

  const advanced = publish(({ advanced }) => advanced);

  return {
    filters: publish(
      ({ filter, facet }) => filter || facet,
      ({ type }) => ({ type: filterType(type) }),
    ),
    facets: publish(({ facet }) => facet),
    sorts: publish(({ sort }) => sort),
    searchTypes: { basic: {}, ...(Object.keys(advanced).length > 0 && { advanced: { fields: advanced } }) },
    geo: { supported: declared.some(([, { type }]) => type === 'geo') },
  };
};

export const isBasic = ({ type, basic }: FieldDeclaration) => (type === 'text' ? basic !== false : Boolean(basic));

/**
 * The declarations with their defaults applied, as a search backend builds its queries from them
 */
export const resolveFields = (fields: FieldDeclarations) => {
  const declared = Object.entries(fields);

  return {
    basic: declared
      .filter(([, declaration]) => isBasic(declaration))
      .map(([name, { type, weight = 1 }]) => ({ name, type, weight })),
    facets: declared.filter(([, { facet }]) => facet).map(([name, { type }]) => ({ name, type })),
    geoField: declared.find(([, { type }]) => type === 'geo')?.[0],
  };
};

/**
 * The declarations with the implicit `id` field, which a search visibility filter can also use
 */
export const withId = (fields: FieldDeclarations): FieldDeclarations => ({ ...fields, id: { type: 'keyword' } });

export type GeoPoint = { lat: number; lng: number };

/** A labelled field's value: filters and Facets use `value`, clients show `label` */
export type LabelledValue = { value: string; label: string };

type ScalarOf<Type extends FieldType> = Type extends 'number'
  ? number
  : Type extends 'boolean'
    ? boolean
    : Type extends 'geo'
      ? GeoPoint
      : Type extends 'labelled'
        ? LabelledValue
        : string;

type ValueOf<Declaration extends FieldDeclaration> = Declaration['type'] extends 'geo'
  ? GeoPoint
  : Declaration extends { sort: true }
    ? ScalarOf<Declaration['type']>
    : ScalarOf<Declaration['type']> | ScalarOf<Declaration['type']>[];

/**
 * One entity's values for the declared fields, as a consumer supplies it to a search backend
 */
export type SearchDocument<Fields extends FieldDeclarations = FieldDeclarations> = { id: string } & {
  -readonly [Name in keyof Fields]?: ValueOf<Fields[Name]>;
};

export type Scalar = string | number | boolean | Date;

/** A value as JSON, with dates as ISO strings */
export const toWire = <Value extends Scalar | LabelledValue>(value: Value) =>
  value instanceof Date ? value.toISOString() : (value as Exclude<Value, Date>);

/**
 * A validated search document: dates are their first UTC instant, missing fields are left out and the geo field's
 * value is the point
 */
type StoredValue = Scalar | LabelledValue;

type StoredSearchDocument = { id: string; values: Record<string, StoredValue | StoredValue[]>; point?: GeoPoint };

const DATE = /^(\d{4})(?:-(\d{2})(?:-(\d{2})(?:[Tt ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?([Zz]|[+-]\d{2}:\d{2})?)?)?)?$/;

const parseDate = (value: string) => {
  const match = DATE.exec(value);
  if (!match) {
    return undefined;
  }

  const [, year, month = '01', day = '01', hour = '00', minute = '00', second = '00', fraction = '', offset = 'Z'] =
    match;
  const parts = [year, month, day, hour, minute, second].map(Number);

  const date = new Date(0);
  date.setUTCFullYear(parts[0], parts[1] - 1, parts[2]);
  date.setUTCHours(parts[3], parts[4], parts[5], Number(fraction.padEnd(3, '0').slice(0, 3)));

  const stored = [
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
  ];
  if (stored.some((part, index) => part !== parts[index])) {
    return undefined;
  }

  if (offset.toUpperCase() !== 'Z') {
    const [offsetHours, offsetMinutes] = offset.slice(1).split(':').map(Number);
    if (offsetHours > 23 || offsetMinutes > 59) {
      return undefined;
    }
    const sign = offset.startsWith('-') ? -1 : 1;
    date.setTime(date.getTime() - sign * (offsetHours * 60 + offsetMinutes) * 60_000);
  }

  return date;
};

/**
 * The UTC instants a date covers, as a match value: a year, month or day is the whole period, a date-time its instant
 */
export const dateSpan = (value: string) => {
  const first = parseDate(value);
  if (!first) {
    return undefined;
  }

  const [, , month, day, hour] = DATE.exec(value) as RegExpExecArray;
  if (hour !== undefined) {
    return { first, last: first };
  }

  const next = new Date(first);
  if (day !== undefined) {
    next.setUTCDate(next.getUTCDate() + 1);
  } else if (month !== undefined) {
    next.setUTCMonth(next.getUTCMonth() + 1);
  } else {
    next.setUTCFullYear(next.getUTCFullYear() + 1);
  }

  return { first, last: new Date(next.getTime() - 1) };
};

/** The longest string an exact form holds: OpenSearch's keyword term limit of 32766 bytes, at up to 4 per character */
export const MAX_EXACT_LENGTH = 8191;

const isLabelPart = (part: unknown) => typeof part === 'string' && part !== '' && part.length <= MAX_EXACT_LENGTH;

const isLabelledValue = (value: unknown): value is LabelledValue => {
  if (typeof value !== 'object' || value === null || Object.keys(value).length !== 2) {
    return false;
  }
  const { value: name, label } = value as Partial<LabelledValue>;

  return isLabelPart(name) && isLabelPart(label);
};

const isGeoPoint = (value: unknown): value is GeoPoint => {
  if (typeof value !== 'object' || value === null || Object.keys(value).length !== 2) {
    return false;
  }
  const { lat, lng } = value as Partial<GeoPoint>;

  return typeof lat === 'number' && typeof lng === 'number' && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
};

export const DATE_FORMS = 'a YYYY, YYYY-MM, YYYY-MM-DD or RFC 3339 date';

/**
 * Check a value against a field type, with a date as its first UTC instant
 */
export const storeScalar = (
  type: FieldType,
  value: unknown,
): { value: Scalar | LabelledValue | GeoPoint } | { problem: string } => {
  switch (type) {
    case 'text':
    case 'keyword':
      return typeof value === 'string' ? { value } : { problem: 'must be a string' };
    case 'labelled':
      return isLabelledValue(value)
        ? { value }
        : {
            problem: `must be { value, label } with value and label as non-empty strings of at most ${MAX_EXACT_LENGTH} characters`,
          };
    case 'date': {
      const date = typeof value === 'string' ? parseDate(value) : undefined;
      return date ? { value: date } : { problem: `must be ${DATE_FORMS}` };
    }
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? { value } : { problem: 'must be a finite number' };
    case 'boolean':
      return typeof value === 'boolean' ? { value } : { problem: 'must be a boolean' };
    case 'geo':
      return isGeoPoint(value)
        ? { value }
        : { problem: 'must be { lat, lng } with lat from -90 to 90 and lng from -180 to 180' };
  }
};

/**
 * Validate a batch of search documents against the field declarations, throwing on the first bad one
 */
export const storeDocuments = (fields: FieldDeclarations, docs: SearchDocument[]): StoredSearchDocument[] =>
  docs.map(({ id, ...rest }) => {
    if (typeof id !== 'string' || id === '') {
      throw new Error('Search document has no id');
    }

    const fail = (key: string, problem: string) => {
      throw new Error(`Search document "${id}": "${key}" ${problem}`);
    };

    const stored: StoredSearchDocument = { id, values: {} };
    for (const [key, value] of Object.entries(rest)) {
      const declaration = Object.hasOwn(fields, key) ? fields[key] : undefined;
      if (!declaration) {
        return fail(key, "isn't a declared field");
      }
      if (Array.isArray(value) && (declaration.sort || declaration.type === 'geo')) {
        return fail(key, 'takes a single value, not an array');
      }

      const items = (Array.isArray(value) ? value : [value]).map((item) => {
        const result = storeScalar(declaration.type, item);
        return 'value' in result ? result.value : fail(key, `${result.problem}, not ${JSON.stringify(item)}`);
      });
      if (declaration.type === 'geo') {
        stored.point = items[0] as GeoPoint;
      } else {
        stored.values[key] = Array.isArray(value) ? (items as StoredValue[]) : (items[0] as StoredValue);
      }
    }

    return stored;
  });
