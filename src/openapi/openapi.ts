export type OpenApiSpecificationKind = 'swagger' | 'openapi';

export interface OpenApiOperationSummary {
  method: string;
  path: string;
  operationId?: string;
  summary?: string;
  tags: string[];
}

export interface OpenApiSummary {
  title: string;
  apiVersion: string;
  specificationVersion: string;
  specificationKind: OpenApiSpecificationKind;
  pathCount: number;
  operationCount: number;
  schemaCount: number;
  schemaNames: string[];
  operations: OpenApiOperationSummary[];
}

export interface OpenApiSchemaPropertySummary {
  name: string;
  type: string;
  required: boolean;
  description?: string;
}

export type OpenApiDocument = Record<string, unknown>;

/**
 * Extract candidate specification/config URLs from Swagger UI HTML, initializer
 * JavaScript, or swagger-config JSON. Candidates are resolved against the
 * fetched page URL so relative Swashbuckle/Springdoc paths work automatically.
 */
export function extractOpenApiSourceUrls(sourceText: string, baseUrl: string): string[] {
  const candidates: string[] = [];
  const seen = new Set<string>();

  const add = (rawValue: unknown): void => {
    if (typeof rawValue !== 'string') return;
    const normalized = decodeSourceUrlLiteral(rawValue.trim());
    if (!normalized || normalized.startsWith('#')) return;

    try {
      const resolved = new URL(normalized, baseUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
      const value = resolved.toString();
      if (!seen.has(value)) {
        seen.add(value);
        candidates.push(value);
      }
    } catch {
      // Ignore malformed candidates; the caller will report the source page.
    }
  };

  try {
    const sourceUrl = new URL(baseUrl);
    add(sourceUrl.searchParams.get('configUrl'));
    add(sourceUrl.searchParams.get('url'));
  } catch {
    // baseUrl is validated by the connection layer.
  }

  // Springdoc's /swagger-config endpoint is JSON and commonly exposes either
  // `url` or `urls: [{ url, name }]`.
  try {
    const parsed = JSON.parse(sourceText) as unknown;
    collectConfiguredUrls(parsed, add, new Set<object>());
  } catch {
    // HTML / JavaScript is handled below.
  }

  // SwaggerUIBundle({...}) initializers use url/configUrl fields. The same
  // pattern also catches entries inside `urls: [...]`.
  const configuredUrlPattern = /\b(?:url|configUrl)\s*:\s*["'`]([^"'`]+)["'`]/g;
  for (const match of sourceText.matchAll(configuredUrlPattern)) {
    add(match[1]);
  }

  // Some generated initializers/config objects quote the property name.
  const quotedConfiguredUrlPattern = /["'](?:url|configUrl)["']\s*:\s*["'`]([^"'`]+)["'`]/g;
  for (const match of sourceText.matchAll(quotedConfiguredUrlPattern)) {
    add(match[1]);
  }

  // Modern Swagger UI distributions often keep the actual URL in
  // swagger-initializer.js rather than directly in index.html.
  const scriptPattern = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;
  for (const match of sourceText.matchAll(scriptPattern)) {
    const src = match[1] ?? '';
    if (/swagger[-_.]?(?:initializer|config)|openapi[-_.]?(?:initializer|config)/i.test(src)) {
      add(src);
    }
  }

  return candidates.sort((left, right) => candidateScore(right) - candidateScore(left));
}

export function looksLikeHtmlDocument(sourceText: string): boolean {
  const trimmed = sourceText.trimStart().slice(0, 2048).toLowerCase();
  return trimmed.startsWith('<!doctype html')
    || trimmed.startsWith('<html')
    || /<html\b/.test(trimmed)
    || /<swagger-ui\b/.test(trimmed);
}

function collectConfiguredUrls(
  value: unknown,
  add: (value: unknown) => void,
  visited: Set<object>,
): void {
  if (Array.isArray(value)) {
    for (const item of value) collectConfiguredUrls(item, add, visited);
    return;
  }
  if (!isRecord(value) || visited.has(value)) return;
  visited.add(value);

  for (const [key, child] of Object.entries(value)) {
    if (key === 'url' || key === 'configUrl') add(child);
    if (key === 'urls' || key === 'configUrls') collectConfiguredUrls(child, add, visited);
  }
}

function decodeSourceUrlLiteral(value: string): string {
  return value
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&')
    .replace(/&#x2F;/gi, '/')
    .replace(/&#47;/g, '/');
}

function candidateScore(value: string): number {
  const lower = value.toLowerCase();
  let score = 0;
  if (/\.json(?:$|[?#])/.test(lower)) score += 8;
  if (/\.ya?ml(?:$|[?#])/.test(lower)) score += 8;
  if (/swagger\.json|openapi\.json|api-docs/.test(lower)) score += 7;
  if (/swagger|openapi/.test(lower)) score += 4;
  if (/initializer|config/.test(lower)) score += 2;
  return score;
}


interface JsYamlModule {
  JSON_SCHEMA: unknown;
  load(source: string, options?: { schema?: unknown }): unknown;
}

/**
 * Keep JSON parsing dependency-free so the extension can always activate.
 * YAML support is loaded lazily because VS Code reads command contributions before
 * extension activation; a missing production dependency must never make every
 * command appear as "not found".
 */
function parseJsonOrYaml(sourceText: string): unknown {
  const trimmed = sourceText.trim();

  // JSON can legally have any root type (including a JSON-encoded string), so
  // try it first instead of only checking for { / [. YAML is the fallback.
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    // Not JSON; continue with YAML parsing.
  }

  let yaml: JsYamlModule;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    yaml = require('js-yaml') as JsYamlModule;
  } catch (error) {
    const code = isRecord(error) && typeof error.code === 'string' ? error.code : undefined;
    if (code === 'MODULE_NOT_FOUND') {
      throw new Error(
        'YAML support is unavailable because the packaged js-yaml runtime dependency is missing. ' +
        'Reinstall Dart CleanForge from the packaged VSIX, or use the JSON Swagger/OpenAPI endpoint.',
      );
    }
    throw error;
  }

  // JSON_SCHEMA keeps YAML scalar values close to JSON semantics (for example,
  // date-looking strings remain strings instead of becoming JavaScript Dates).
  return yaml.load(sourceText, { schema: yaml.JSON_SCHEMA });
}

const HTTP_METHODS = [
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'options',
  'head',
  'trace',
] as const;

/** Parse and validate a Swagger 2.0 or OpenAPI 3.x JSON/YAML document. */
export function parseOpenApiDocument(sourceText: string): OpenApiDocument {
  if (!sourceText.trim()) {
    throw new Error('The Swagger / OpenAPI document is empty.');
  }

  let parsed: unknown;
  try {
    parsed = parseJsonOrYaml(sourceText);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not parse the Swagger / OpenAPI document: ${detail}`);
  }

  // Some gateways return the OpenAPI JSON as a JSON-encoded string. Unwrap one
  // layer so a valid specification still works instead of surfacing a root-type error.
  if (typeof parsed === 'string') {
    const nested = parsed.trim();
    if (nested.startsWith('{') || nested.startsWith('[')) {
      try {
        parsed = JSON.parse(nested) as unknown;
      } catch {
        // Keep the original scalar so the descriptive error below is used.
      }
    }
  }

  if (!isRecord(parsed)) {
    if (looksLikeHtmlDocument(sourceText)) {
      throw new Error(
        'The provided URL returned an HTML Swagger UI page instead of the OpenAPI document.',
      );
    }
    if (Array.isArray(parsed)) {
      throw new Error('The Swagger / OpenAPI document root is an array. A valid specification must be a JSON/YAML object.');
    }
    throw new Error('The Swagger / OpenAPI document must have an object at its root.');
  }

  const swaggerVersion = parsed.swagger;
  const openApiVersion = parsed.openapi;
  const isSwagger2 = swaggerVersion === '2.0';
  const isOpenApi3 = typeof openApiVersion === 'string' && /^3\.\d+(?:\.\d+)?(?:[-+].*)?$/.test(openApiVersion);

  if (!isSwagger2 && !isOpenApi3) {
    throw new Error(
      'Unsupported specification. Provide Swagger 2.0 or OpenAPI 3.x (JSON or YAML).',
    );
  }

  if (!isRecord(parsed.paths)) {
    throw new Error('The specification is missing a valid "paths" object.');
  }

  return parsed;
}

/** Extract a lightweight overview without changing or flattening the source schema. */
export function getOpenApiSummary(document: OpenApiDocument): OpenApiSummary {
  const isSwagger2 = document.swagger === '2.0';
  const info = isRecord(document.info) ? document.info : {};
  const paths = isRecord(document.paths) ? document.paths : {};
  const schemas = getOpenApiSchemas(document);
  const operations: OpenApiOperationSummary[] = [];

  for (const [path, pathItem] of Object.entries(paths)) {
    if (!isRecord(pathItem)) {
      continue;
    }

    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];
      if (!isRecord(operation)) {
        continue;
      }

      const operationId = nonEmptyString(operation.operationId);
      const summary = nonEmptyString(operation.summary);
      const tags = Array.isArray(operation.tags)
        ? operation.tags.filter((tag): tag is string => typeof tag === 'string')
        : [];

      operations.push({
        method: method.toUpperCase(),
        path,
        ...(operationId ? { operationId } : {}),
        ...(summary ? { summary } : {}),
        tags,
      });
    }
  }

  const title = nonEmptyString(info.title) ?? 'Untitled API';
  const apiVersion = nonEmptyString(info.version) ?? 'Unknown';
  const specificationVersion = isSwagger2
    ? `Swagger ${String(document.swagger)}`
    : `OpenAPI ${String(document.openapi)}`;

  return {
    title,
    apiVersion,
    specificationVersion,
    specificationKind: isSwagger2 ? 'swagger' : 'openapi',
    pathCount: Object.keys(paths).length,
    operationCount: operations.length,
    schemaCount: Object.keys(schemas).length,
    schemaNames: Object.keys(schemas).sort((left, right) => left.localeCompare(right)),
    operations,
  };
}

/** Return the schema dictionary without changing any original schema objects. */
/** Collect schema names and property names, including inline, nested and referenced schemas. */
export function collectOpenApiSchemaSearchTerms(document: OpenApiDocument, value: unknown): string[] {
  const terms = new Set<string>();
  const visitedObjects = new Set<object>();
  const visitedRefs = new Set<string>();

  const visit = (current: unknown): void => {
    if (Array.isArray(current)) {
      for (const item of current) visit(item);
      return;
    }
    if (!isRecord(current) || visitedObjects.has(current)) return;
    visitedObjects.add(current);

    if (typeof current.$ref === 'string' && !visitedRefs.has(current.$ref)) {
      visitedRefs.add(current.$ref);
      const name = current.$ref.split('/').pop()?.replace(/~1/g, '/').replace(/~0/g, '~');
      if (name) {
        terms.add(name);
        const referenced = resolveOpenApiReference(document, current.$ref);
        if (referenced) visit(referenced);
      }
    }

    if (isRecord(current.properties)) {
      for (const [name, property] of Object.entries(current.properties)) {
        terms.add(name);
        visit(property);
      }
    }

    for (const key of ['schema', 'requestBody', 'responses', 'content', 'parameters', 'headers', 'items', 'additionalProperties', 'allOf', 'oneOf', 'anyOf']) {
      const child = current[key];
      if (child === undefined) continue;
      if ((key === 'responses' || key === 'content' || key === 'headers') && isRecord(child)) {
        for (const entry of Object.values(child)) visit(entry);
      } else {
        visit(child);
      }
    }
  };

  visit(value);
  return [...terms].sort((left, right) => left.localeCompare(right));
}

/** Return schema dictionary for Swagger 2 or OpenAPI 3 documents. */
export function getOpenApiSchemas(document: OpenApiDocument): Record<string, unknown> {
  if (document.swagger === '2.0') {
    return isRecord(document.definitions) ? document.definitions : {};
  }

  const components = isRecord(document.components) ? document.components : {};
  return isRecord(components.schemas) ? components.schemas : {};
}

/** Return the source operation for a summary item selected in the browser. */
export function getOpenApiOperationDefinition(
  document: OpenApiDocument,
  operation: OpenApiOperationSummary,
): Record<string, unknown> | undefined {
  const paths = isRecord(document.paths) ? document.paths : {};
  const pathItem = paths[operation.path];
  if (!isRecord(pathItem)) {
    return undefined;
  }

  const definition = pathItem[operation.method.toLowerCase()];
  return isRecord(definition) ? definition : undefined;
}

/** Produce a compact, readable type label for a schema or property. */
export function describeOpenApiSchemaType(schema: unknown): string {
  if (!isRecord(schema)) {
    return 'unknown';
  }

  if (typeof schema.$ref === 'string') {
    return schema.$ref.split('/').pop()?.replace(/~1/g, '/').replace(/~0/g, '~') ?? 'reference';
  }

  if (Array.isArray(schema.type)) {
    return schema.type.filter((item): item is string => typeof item === 'string').join(' | ') || 'unknown';
  }

  if (typeof schema.type === 'string') {
    if (schema.type === 'array') {
      const itemType = describeOpenApiSchemaType(schema.items);
      return `array<${itemType}>`;
    }
    return schema.format ? `${schema.type} (${String(schema.format)})` : schema.type;
  }

  if (Array.isArray(schema.enum)) {
    return `enum (${schema.enum.length} values)`;
  }
  if (Array.isArray(schema.oneOf)) {
    return `oneOf (${schema.oneOf.length} variants)`;
  }
  if (Array.isArray(schema.anyOf)) {
    return `anyOf (${schema.anyOf.length} variants)`;
  }
  if (Array.isArray(schema.allOf)) {
    return `allOf (${schema.allOf.length} parts)`;
  }
  if (schema.additionalProperties !== undefined
    && (!isRecord(schema.properties) || Object.keys(schema.properties).length === 0)) {
    return 'map';
  }
  if (isRecord(schema.properties)) {
    return 'object';
  }

  return 'unknown';
}

/** Return direct and composed properties of a schema for browsing and search. */
export function getOpenApiSchemaProperties(
  schema: unknown,
  document?: OpenApiDocument,
): OpenApiSchemaPropertySummary[] {
  const collected = new Map<string, OpenApiSchemaPropertySummary>();
  collectSchemaProperties(schema, document, new Set<string>(), collected);
  return [...collected.values()].sort((left, right) => left.name.localeCompare(right.name));
}

function collectSchemaProperties(
  schema: unknown,
  document: OpenApiDocument | undefined,
  visitedRefs: Set<string>,
  collected: Map<string, OpenApiSchemaPropertySummary>,
): void {
  if (!isRecord(schema)) return;

  if (typeof schema.$ref === 'string' && document && !visitedRefs.has(schema.$ref)) {
    visitedRefs.add(schema.$ref);
    const referenced = resolveOpenApiReference(document, schema.$ref);
    collectSchemaProperties(referenced, document, visitedRefs, collected);
  }

  const required = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((name): name is string => typeof name === 'string')
      : [],
  );
  if (isRecord(schema.properties)) {
    for (const [name, property] of Object.entries(schema.properties)) {
      const previous = collected.get(name);
      collected.set(name, {
        name,
        type: describeOpenApiSchemaType(property),
        required: required.has(name) || Boolean(previous?.required),
        ...(isRecord(property) && nonEmptyString(property.description)
          ? { description: nonEmptyString(property.description) }
          : previous?.description ? { description: previous.description } : {}),
      });
    }
  }

  for (const composition of ['allOf', 'oneOf', 'anyOf'] as const) {
    if (Array.isArray(schema[composition])) {
      for (const part of schema[composition]) {
        collectSchemaProperties(part, document, visitedRefs, collected);
      }
    }
  }
}

function resolveOpenApiReference(document: OpenApiDocument, reference: string): unknown {
  if (!reference.startsWith('#/')) return undefined;
  const segments = reference.slice(2).split('/').map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'));
  let current: unknown = document;
  for (const segment of segments) {
    if (!isRecord(current)) return undefined;
    current = current[segment];
  }
  return current;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
