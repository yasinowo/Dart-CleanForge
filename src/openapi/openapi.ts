import { JSON_SCHEMA, load } from 'js-yaml';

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
    // JSON_SCHEMA keeps YAML scalar values close to JSON semantics (for example,
    // date-looking strings remain strings instead of becoming JavaScript Dates).
    parsed = load(sourceText, { schema: JSON_SCHEMA });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not parse the Swagger / OpenAPI document: ${detail}`);
  }

  if (!isRecord(parsed)) {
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
