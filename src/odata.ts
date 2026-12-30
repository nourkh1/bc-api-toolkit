/**
 * OData helpers: query strings, safe literals and keys.
 *
 * Building `$filter` by string concatenation is the most common source of
 * broken or injectable requests. Use {@link filter} (a tagged template) or the
 * {@link literal} helpers so values are always quoted and escaped.
 */

/** Query options supported by the Business Central API. */
export interface ODataQuery {
  /** `$filter` expression. Build it with {@link filter} to escape values. */
  filter?: string;
  /** Fields to return. */
  select?: string | readonly string[];
  /** Related entities to include, for example `salesOrderLines`. */
  expand?: string | readonly string[];
  /** Sort order, for example `number desc`. */
  orderBy?: string | readonly string[];
  /** Maximum number of records to return. */
  top?: number;
  /** Number of records to skip. Prefer `listAll`, which follows server paging. */
  skip?: number;
  /** Ask the server to include `@odata.count`. */
  count?: boolean;
  /** Any other query parameters, passed through as-is (values are URL-encoded). */
  extra?: Record<string, string | number | boolean>;
}

/** Turn an {@link ODataQuery} into a query string, including the leading `?`, or "" when empty. */
export function buildQuery(query: ODataQuery | undefined): string {
  if (!query) return "";
  const parts: string[] = [];
  const add = (key: string, value: string): void => {
    // Keep `$` readable; encode everything else.
    parts.push(`${key}=${encodeURIComponent(value)}`);
  };

  if (query.filter) add("$filter", query.filter);
  if (query.select !== undefined) add("$select", join(query.select));
  if (query.expand !== undefined) add("$expand", join(query.expand));
  if (query.orderBy !== undefined) add("$orderby", join(query.orderBy));
  if (query.top !== undefined) add("$top", String(nonNegativeInt(query.top, "top")));
  if (query.skip !== undefined) add("$skip", String(nonNegativeInt(query.skip, "skip")));
  if (query.count) add("$count", "true");
  if (query.extra) {
    for (const [key, value] of Object.entries(query.extra)) {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
    }
  }
  return parts.length ? `?${parts.join("&")}` : "";
}

/** A value that is already valid OData syntax and must not be quoted again. */
export class ODataRaw {
  constructor(readonly value: string) {}
  toString(): string {
    return this.value;
  }
}

/** Mark text as raw OData. Only use it for values you control, never for user input. */
export function raw(value: string): ODataRaw {
  return new ODataRaw(value);
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when the text is a GUID such as `5d115c9c-44e3-ea11-bb43-000d3a2feca1`. */
export function isGuid(value: string): boolean {
  return GUID.test(value);
}

/** Helpers that turn JavaScript values into OData literals. */
export const literal = {
  /** `'text'`, with single quotes doubled. */
  string(value: string): string {
    return `'${value.replace(/'/g, "''")}'`;
  },
  /** A GUID, unquoted as OData v4 expects. Throws on anything that is not a GUID. */
  guid(value: string): string {
    if (!isGuid(value)) throw new TypeError(`Not a GUID: ${JSON.stringify(value)}`);
    return value.toLowerCase();
  },
  /** A finite number. */
  number(value: number): string {
    if (!Number.isFinite(value)) throw new TypeError(`Not a finite number: ${value}`);
    return String(value);
  },
  /** `true` or `false`. */
  boolean(value: boolean): string {
    return value ? "true" : "false";
  },
  /** A date without time, `2026-01-31`. Uses the date's UTC calendar day. */
  date(value: Date | string): string {
    if (typeof value === "string") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new TypeError(`Not a yyyy-mm-dd date: ${value}`);
      return value;
    }
    assertValidDate(value);
    return value.toISOString().slice(0, 10);
  },
  /** A UTC timestamp, `2026-01-31T09:30:00Z`. */
  dateTime(value: Date): string {
    assertValidDate(value);
    return value.toISOString().replace(/\.\d{3}Z$/, "Z");
  },
};

/**
 * Build a `$filter` expression with every interpolated value escaped.
 *
 * Strings are quoted, GUID strings are left bare, numbers and booleans are
 * written as-is, `Date` becomes a UTC timestamp, and `null` becomes `null`.
 * Use {@link raw} for a pre-built fragment.
 *
 * @example
 * filter`displayName eq ${name} and balanceDue gt ${1000}`
 * // displayName eq 'O''Brien Ltd' and balanceDue gt 1000
 */
export function filter(strings: TemplateStringsArray, ...values: unknown[]): string {
  let out = strings[0] ?? "";
  values.forEach((value, i) => {
    out += toLiteral(value) + (strings[i + 1] ?? "");
  });
  return out;
}

function toLiteral(value: unknown): string {
  if (value instanceof ODataRaw) return value.value;
  if (value === null) return "null";
  if (typeof value === "string") return isGuid(value) ? value.toLowerCase() : literal.string(value);
  if (typeof value === "number") return literal.number(value);
  if (typeof value === "boolean") return literal.boolean(value);
  if (value instanceof Date) return literal.dateTime(value);
  throw new TypeError(`Cannot use ${typeof value} in an OData filter`);
}

/**
 * Format an entity key for a URL segment such as `customers(<key>)`.
 * GUIDs and numbers stay bare; other strings are quoted and escaped.
 */
export function formatKey(key: string | number): string {
  if (typeof key === "number") return literal.number(key);
  if (isGuid(key)) return key.toLowerCase();
  return encodeURIComponent(literal.string(key)).replace(/%27/g, "'");
}

function join(value: string | readonly string[]): string {
  return typeof value === "string" ? value : value.join(",");
}

function nonNegativeInt(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 0) throw new TypeError(`${name} must be a non-negative integer`);
  return value;
}

function assertValidDate(value: Date): void {
  if (Number.isNaN(value.getTime())) throw new TypeError("Invalid Date");
}
