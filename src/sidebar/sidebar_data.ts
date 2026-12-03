import {
  describeOpenApiSchemaType,
  getOpenApiOperationDefinition,
  getOpenApiSchemaProperties,
  getOpenApiSchemas,
  OpenApiDocument,
  OpenApiOperationSummary,
  OpenApiSummary,
} from '../openapi/openapi';

export interface SidebarOperationParameterItem {
  name: string;
  location: string;
  type: string;
  required: boolean;
  description?: string;
  example?: string;
}

export interface SidebarRequestBodyItem {
  required: boolean;
  type: string;
  contentTypes: string[];
  schemaNames: string[];
  example?: string;
  generatedExample?: string;
}

export interface SidebarResponseExampleItem {
  contentType: string;
  name?: string;
  summary?: string;
  value: string;
  source: 'documented' | 'generated';
}

export interface SidebarResponseItem {
  status: string;
  type: string;
  description?: string;
  contentTypes: string[];
  schemaNames: string[];
  examples: SidebarResponseExampleItem[];
}

export interface SidebarOperationReferenceItem {
  key: string;
  method: string;
  path: string;
  summary?: string;
}

export interface SidebarOperationItem extends SidebarOperationReferenceItem {
  operationId?: string;
  description?: string;
  tags: string[];
  parameters: SidebarOperationParameterItem[];
  requestBody?: SidebarRequestBodyItem;
  responses: SidebarResponseItem[];
  schemaNames: string[];
  requiresAuth: boolean;
  searchText: string;
}

export interface SidebarSchemaPropertyItem {
  name: string;
  type: string;
  required: boolean;
  description?: string;
}

export interface SidebarSchemaItem {
  name: string;
  type: string;
  description?: string;
  properties: SidebarSchemaPropertyItem[];
  enumValues: string[];
  referencedSchemas: string[];
  referencedBySchemas: string[];
  usedByOperations: SidebarOperationReferenceItem[];
  searchText: string;
}

export interface SidebarOpenApiData {
  title: string;
  apiVersion: string;
  specificationVersion: string;
  operations: SidebarOperationItem[];
  schemas: SidebarSchemaItem[];
  methods: string[];
  tags: string[];
}

export function getOperationSelectionKey(operation: OpenApiOperationSummary): string {
  return `${operation.method.toUpperCase()} ${operation.path}`;
}

export function buildSidebarOpenApiData(
  document: OpenApiDocument,
  summary: OpenApiSummary,
): SidebarOpenApiData {
  const paths = isRecord(document.paths) ? document.paths : {};
  const schemas = getOpenApiSchemas(document);
  const schemaSearchTerms = new Map<string, string[]>();
  for (const [name, schema] of Object.entries(schemas)) {
    const properties = getOpenApiSchemaProperties(schema, document);
    const description = isRecord(schema) && typeof schema.description === 'string' ? schema.description : undefined;
    schemaSearchTerms.set(name, [
      name,
      description,
      describeOpenApiSchemaType(schema),
      ...properties.flatMap((property) => [property.name, property.type, property.description]),
      ...collectSchemaReferenceNames(document, schema, false),
    ].filter((value): value is string => typeof value === 'string' && value.length > 0));
  }
  const operations = summary.operations
    .map((operation): SidebarOperationItem => {
      const definition = getOpenApiOperationDefinition(document, operation);
      const rawPathItem = paths[operation.path];
      const pathItem = isRecord(rawPathItem) ? rawPathItem : {};
      const parameters = getOperationParameters(document, pathItem, definition);
      const requestBody = getOperationRequestBody(document, definition, parameters);
      const responses = getOperationResponses(document, definition);
      const schemaNames = collectSchemaReferenceNames(document, [pathItem, definition], false);
      const schemaTerms = [
        ...collectInlineSearchTerms([pathItem, definition]),
        ...schemaNames.flatMap((name) => schemaSearchTerms.get(name) ?? [name]),
      ];
      const description = definition && typeof definition.description === 'string' && definition.description.trim()
        ? definition.description.trim()
        : undefined;
      const requiresAuth = operationRequiresAuth(document, definition);
      const searchText = [
        operation.method,
        operation.path,
        operation.summary,
        operation.operationId,
        description,
        ...operation.tags,
        ...parameters.flatMap((parameter) => [parameter.name, parameter.location, parameter.type, parameter.description]),
        ...(requestBody ? [requestBody.type, ...requestBody.contentTypes, ...requestBody.schemaNames] : []),
        ...responses.flatMap((response) => [response.status, response.type, response.description, ...response.schemaNames]),
        ...schemaNames,
        ...schemaTerms,
      ].filter((value): value is string => typeof value === 'string' && value.length > 0).join(' ').toLowerCase();

      return {
        key: getOperationSelectionKey(operation),
        method: operation.method,
        path: operation.path,
        ...(operation.summary ? { summary: operation.summary } : {}),
        ...(operation.operationId ? { operationId: operation.operationId } : {}),
        ...(description ? { description } : {}),
        tags: [...operation.tags],
        parameters,
        ...(requestBody ? { requestBody } : {}),
        responses,
        schemaNames,
        requiresAuth,
        searchText,
      };
    })
    .sort((left, right) => {
      const leftTag = left.tags[0] ?? '';
      const rightTag = right.tags[0] ?? '';
      return leftTag.localeCompare(rightTag)
        || left.path.localeCompare(right.path)
        || left.method.localeCompare(right.method);
    });

  const schemaBase = Object.keys(schemas)
    .sort((left, right) => left.localeCompare(right))
    .map((name) => {
      const schema = schemas[name];
      const properties = getOpenApiSchemaProperties(schema, document);
      const description = isRecord(schema) && typeof schema.description === 'string'
        ? schema.description
        : undefined;
      const enumValues = isRecord(schema) && Array.isArray(schema.enum)
        ? schema.enum.map(formatScalarValue)
        : [];
      const referencedSchemas = collectSchemaReferenceNames(document, schema, false)
        .filter((referencedName) => referencedName !== name);
      return {
        name,
        schema,
        properties,
        description,
        enumValues,
        referencedSchemas,
      };
    });

  const referencedBy = new Map<string, string[]>();
  for (const schema of schemaBase) {
    for (const referenced of schema.referencedSchemas) {
      const values = referencedBy.get(referenced) ?? [];
      values.push(schema.name);
      referencedBy.set(referenced, values);
    }
  }

  const schemaItems = schemaBase.map((schema): SidebarSchemaItem => {
    const usedByOperations = operations
      .filter((operation) => operation.schemaNames.includes(schema.name))
      .map((operation): SidebarOperationReferenceItem => ({
        key: operation.key,
        method: operation.method,
        path: operation.path,
        ...(operation.summary ? { summary: operation.summary } : {}),
      }));
    const referencedBySchemas = [...new Set(referencedBy.get(schema.name) ?? [])]
      .sort((left, right) => left.localeCompare(right));
    const searchText = [
      schema.name,
      schema.description,
      describeOpenApiSchemaType(schema.schema),
      ...schema.enumValues,
      ...schema.properties.flatMap((property) => [property.name, property.type, property.description]),
      ...schema.referencedSchemas,
      ...referencedBySchemas,
      ...usedByOperations.flatMap((operation) => [operation.method, operation.path, operation.summary]),
    ].filter((value): value is string => typeof value === 'string' && value.length > 0).join(' ').toLowerCase();

    return {
      name: schema.name,
      type: describeOpenApiSchemaType(schema.schema),
      ...(schema.description ? { description: schema.description } : {}),
      properties: schema.properties,
      enumValues: schema.enumValues,
      referencedSchemas: schema.referencedSchemas,
      referencedBySchemas,
      usedByOperations,
      searchText,
    };
  });

  const methods = [...new Set(operations.map((operation) => operation.method))]
    .sort((left, right) => left.localeCompare(right));
  const tags = [...new Set(operations.flatMap((operation) => operation.tags))]
    .sort((left, right) => left.localeCompare(right));

  return {
    title: summary.title,
    apiVersion: summary.apiVersion,
    specificationVersion: summary.specificationVersion,
    operations,
    schemas: schemaItems,
    methods,
    tags,
  };
}

function getOperationParameters(
  document: OpenApiDocument,
  pathItem: Record<string, unknown>,
  definition: Record<string, unknown> | undefined,
): SidebarOperationParameterItem[] {
  const merged = new Map<string, SidebarOperationParameterItem>();
  const rawParameters = [
    ...asUnknownArray(pathItem.parameters),
    ...asUnknownArray(definition?.parameters),
  ];

  for (const rawParameter of rawParameters) {
    const parameter = resolveRecord(document, rawParameter);
    if (!parameter) continue;
    const name = typeof parameter.name === 'string' ? parameter.name : '';
    const location = typeof parameter.in === 'string' ? parameter.in : 'parameter';
    if (!name || location === 'body') continue;
    const schema = parameter.schema ?? getFirstContentSchema(parameter.content) ?? parameter;
    const description = typeof parameter.description === 'string' && parameter.description.trim()
      ? parameter.description.trim()
      : undefined;
    const example = firstDefinedExample(parameter, schema);
    merged.set(`${location}:${name}`, {
      name,
      location,
      type: describeOpenApiSchemaType(schema),
      required: location === 'path' || parameter.required === true,
      ...(description ? { description } : {}),
      ...(example !== undefined ? { example: formatInputExample(example) } : {}),
    });
  }

  return [...merged.values()].sort((left, right) => {
    const locationOrder = parameterLocationOrder(left.location) - parameterLocationOrder(right.location);
    return locationOrder || left.name.localeCompare(right.name);
  });
}

function getOperationRequestBody(
  document: OpenApiDocument,
  definition: Record<string, unknown> | undefined,
  parameters: SidebarOperationParameterItem[],
): SidebarRequestBodyItem | undefined {
  if (!definition) return undefined;

  // OpenAPI 3 requestBody.
  const requestBody = resolveRecord(document, definition.requestBody);
  if (requestBody) {
    const schemas = getContentSchemas(requestBody.content);
    const schemaNames = collectSchemaReferenceNames(document, requestBody, false);
    const types = uniqueStrings(schemas.map((schema) => describeOpenApiSchemaType(schema)));
    const explicitSample = getRequestBodyExplicitExample(requestBody.content, schemas[0]);
    const generatedSample = schemas.length > 0
      ? generateSchemaExample(document, schemas[0], 0, new Set<string>(), false)
      : undefined;
    const initialSample = explicitSample ?? generatedSample;
    return {
      required: requestBody.required === true,
      type: types.join(' | ') || (schemaNames.join(' | ') || 'body'),
      contentTypes: isRecord(requestBody.content) ? Object.keys(requestBody.content) : [],
      schemaNames,
      ...(initialSample !== undefined ? { example: formatBodyExample(initialSample) } : {}),
      ...(generatedSample !== undefined ? { generatedExample: formatBodyExample(generatedSample) } : {}),
    };
  }

  // Swagger 2 body parameter.
  for (const rawParameter of asUnknownArray(definition.parameters)) {
    const parameter = resolveRecord(document, rawParameter);
    if (!parameter || parameter.in !== 'body') continue;
    const schema = parameter.schema;
    const schemaNames = collectSchemaReferenceNames(document, schema, false);
    const explicitSample = firstDefinedExample(parameter, schema);
    const generatedSample = generateSchemaExample(document, schema, 0, new Set<string>(), false);
    const initialSample = explicitSample ?? generatedSample;
    return {
      required: parameter.required === true,
      type: describeOpenApiSchemaType(schema),
      contentTypes: getSwagger2Consumes(document, definition),
      schemaNames,
      ...(initialSample !== undefined ? { example: formatBodyExample(initialSample) } : {}),
      ...(generatedSample !== undefined ? { generatedExample: formatBodyExample(generatedSample) } : {}),
    };
  }

  // OpenAPI 2 formData parameters still represent a request payload. Summarize
  // them as a synthetic body so browsing remains useful.
  const formData = asUnknownArray(definition.parameters)
    .map((raw) => resolveRecord(document, raw))
    .filter((parameter): parameter is Record<string, unknown> => Boolean(parameter) && parameter?.in === 'formData');
  if (formData.length > 0) {
    return {
      required: formData.some((parameter) => parameter.required === true),
      type: `${formData.length} form field${formData.length === 1 ? '' : 's'}`,
      contentTypes: getSwagger2Consumes(document, definition),
      schemaNames: [],
    };
  }

  // Keep the parameters argument in the signature so the request body helper
  // can evolve without changing its public call site; it also documents that
  // body parameters are intentionally excluded from the parameter list above.
  void parameters;
  return undefined;
}

function getOperationResponses(
  document: OpenApiDocument,
  definition: Record<string, unknown> | undefined,
): SidebarResponseItem[] {
  if (!definition || !isRecord(definition.responses)) return [];

  return Object.entries(definition.responses)
    .map(([status, rawResponse]): SidebarResponseItem => {
      const response = resolveRecord(document, rawResponse) ?? {};
      const contentSchemas = getContentSchemas(response.content);
      const swaggerSchema = response.schema;
      const schemas = contentSchemas.length > 0 ? contentSchemas : (swaggerSchema !== undefined ? [swaggerSchema] : []);
      const schemaNames = collectSchemaReferenceNames(document, response, false);
      const types = uniqueStrings(schemas.map((schema) => describeOpenApiSchemaType(schema)));
      const description = typeof response.description === 'string' && response.description.trim()
        ? response.description.trim()
        : undefined;
      const contentTypes = isRecord(response.content)
        ? Object.keys(response.content)
        : isRecord(response.examples)
          ? Object.keys(response.examples)
          : getSwagger2Produces(document, definition);
      return {
        status,
        type: types.join(' | ') || (schemaNames.join(' | ') || 'no body'),
        ...(description ? { description } : {}),
        contentTypes,
        schemaNames,
        examples: getResponseExamples(document, response, contentTypes),
      };
    })
    .sort((left, right) => responseStatusOrder(left.status) - responseStatusOrder(right.status)
      || left.status.localeCompare(right.status));
}

function getResponseExamples(
  document: OpenApiDocument,
  response: Record<string, unknown>,
  fallbackContentTypes: string[],
): SidebarResponseExampleItem[] {
  const result: SidebarResponseExampleItem[] = [];
  const content = isRecord(response.content) ? response.content : undefined;

  if (content) {
    for (const [contentType, rawMedia] of Object.entries(content)) {
      if (!isRecord(rawMedia)) continue;
      const documented = getMediaTypeExamples(document, rawMedia, contentType);
      if (documented.length > 0) {
        result.push(...documented);
        continue;
      }

      const schema = rawMedia.schema;
      const explicitSchemaExample = getExplicitSchemaExample(document, schema);
      if (explicitSchemaExample !== undefined) {
        result.push({
          contentType,
          name: 'Schema example',
          value: formatResponseExample(explicitSchemaExample, contentType),
          source: 'documented',
        });
        continue;
      }

      if (isJsonMediaType(contentType)) {
        const generated = generateSchemaExample(document, schema, 0, new Set<string>(), true);
        if (generated !== undefined) {
          result.push({
            contentType,
            name: 'Generated preview',
            value: formatResponseExample(generated, contentType),
            source: 'generated',
          });
        }
      }
    }
    return result.slice(0, 5);
  }

  // Swagger 2 stores response samples in a media-type keyed `examples` map.
  if (isRecord(response.examples)) {
    for (const [contentType, value] of Object.entries(response.examples)) {
      result.push({
        contentType,
        name: 'Documented example',
        value: formatResponseExample(value, contentType),
        source: 'documented',
      });
    }
    if (result.length > 0) return result.slice(0, 5);
  }

  // Swagger 2 places the response schema directly on the response object.
  if (response.schema !== undefined) {
    const contentTypes = fallbackContentTypes.length > 0 ? fallbackContentTypes : ['application/json'];
    const explicitSchemaExample = getExplicitSchemaExample(document, response.schema);
    for (const contentType of contentTypes) {
      if (explicitSchemaExample !== undefined) {
        result.push({
          contentType,
          name: 'Schema example',
          value: formatResponseExample(explicitSchemaExample, contentType),
          source: 'documented',
        });
      } else if (isJsonMediaType(contentType)) {
        const generated = generateSchemaExample(document, response.schema, 0, new Set<string>(), true);
        if (generated !== undefined) {
          result.push({
            contentType,
            name: 'Generated preview',
            value: formatResponseExample(generated, contentType),
            source: 'generated',
          });
        }
      }
    }
  }

  return result.slice(0, 5);
}

function getMediaTypeExamples(
  document: OpenApiDocument,
  media: Record<string, unknown>,
  contentType: string,
): SidebarResponseExampleItem[] {
  if (media.example !== undefined) {
    return [{
      contentType,
      name: 'Example',
      value: formatResponseExample(media.example, contentType),
      source: 'documented',
    }];
  }

  if (!isRecord(media.examples)) return [];
  const result: SidebarResponseExampleItem[] = [];
  for (const [name, rawExample] of Object.entries(media.examples).slice(0, 5)) {
    const example = resolveRecord(document, rawExample);
    const value = example && Object.prototype.hasOwnProperty.call(example, 'value')
      ? example.value
      : (!isRecord(rawExample) ? rawExample : undefined);
    if (value === undefined) continue;
    const summary = example && typeof example.summary === 'string' ? example.summary : undefined;
    result.push({
      contentType,
      name,
      ...(summary ? { summary } : {}),
      value: formatResponseExample(value, contentType),
      source: 'documented',
    });
  }
  return result;
}

function getExplicitSchemaExample(
  document: OpenApiDocument,
  input: unknown,
  visitedRefs = new Set<string>(),
): unknown {
  if (!isRecord(input)) return undefined;
  const direct = firstDefinedExample(input);
  if (direct !== undefined) return direct;
  if (Array.isArray(input.examples) && input.examples.length > 0) return input.examples[0];

  if (typeof input.$ref === 'string') {
    if (visitedRefs.has(input.$ref)) return undefined;
    visitedRefs.add(input.$ref);
    return getExplicitSchemaExample(document, resolveReference(document, input.$ref), visitedRefs);
  }

  for (const composition of ['allOf', 'oneOf', 'anyOf']) {
    const parts = input[composition];
    if (!Array.isArray(parts)) continue;
    for (const part of parts) {
      const example = getExplicitSchemaExample(document, part, new Set(visitedRefs));
      if (example !== undefined) return example;
    }
  }
  return undefined;
}

function isJsonMediaType(contentType: string): boolean {
  return /(?:^|\+)json(?:\s*;|$)/i.test(contentType) || /json/i.test(contentType);
}

function formatResponseExample(value: unknown, contentType: string): string {
  if (!isJsonMediaType(contentType) && typeof value === 'string') return value;
  try {
    const formatted = JSON.stringify(value, null, 2);
    return formatted === undefined ? String(value) : formatted;
  } catch {
    return String(value);
  }
}

function getFirstContentSchema(content: unknown): unknown {
  return getContentSchemas(content)[0];
}

function getContentSchemas(content: unknown): unknown[] {
  if (!isRecord(content)) return [];
  const schemas: unknown[] = [];
  for (const mediaType of Object.values(content)) {
    const media = isRecord(mediaType) ? mediaType : undefined;
    if (media?.schema !== undefined) schemas.push(media.schema);
  }
  return schemas;
}

function getSwagger2Consumes(document: OpenApiDocument, definition: Record<string, unknown>): string[] {
  const consumes = Array.isArray(definition.consumes) ? definition.consumes : document.consumes;
  return Array.isArray(consumes) ? consumes.filter((value): value is string => typeof value === 'string') : [];
}

function getSwagger2Produces(document: OpenApiDocument, definition: Record<string, unknown>): string[] {
  const produces = Array.isArray(definition.produces) ? definition.produces : document.produces;
  return Array.isArray(produces) ? produces.filter((value): value is string => typeof value === 'string') : [];
}

function collectSchemaReferenceNames(
  document: OpenApiDocument,
  value: unknown,
  followReferences: boolean,
): string[] {
  const names = new Set<string>();
  const visitedObjects = new Set<object>();
  const visitedRefs = new Set<string>();

  const visit = (current: unknown): void => {
    if (Array.isArray(current)) {
      for (const item of current) visit(item);
      return;
    }
    if (!isRecord(current) || visitedObjects.has(current)) return;
    visitedObjects.add(current);

    if (typeof current.$ref === 'string') {
      const name = getReferenceName(current.$ref);
      if (name && isSchemaReference(current.$ref)) names.add(name);
      if (followReferences && !visitedRefs.has(current.$ref)) {
        visitedRefs.add(current.$ref);
        visit(resolveReference(document, current.$ref));
      }
    }

    for (const child of Object.values(current)) visit(child);
  };

  visit(value);
  return [...names].sort((left, right) => left.localeCompare(right));
}

function collectInlineSearchTerms(value: unknown): string[] {
  const terms = new Set<string>();
  const visited = new Set<object>();

  const visit = (current: unknown): void => {
    if (Array.isArray(current)) {
      for (const item of current) visit(item);
      return;
    }
    if (!isRecord(current) || visited.has(current)) return;
    visited.add(current);

    if (typeof current.$ref === 'string') {
      const name = getReferenceName(current.$ref);
      if (name) terms.add(name);
      return; // Deliberately do not walk the referenced schema here.
    }
    if (typeof current.type === 'string') terms.add(current.type);
    if (typeof current.format === 'string') terms.add(current.format);
    if (typeof current.description === 'string') terms.add(current.description);
    if (isRecord(current.properties)) {
      for (const [name, child] of Object.entries(current.properties)) {
        terms.add(name);
        visit(child);
      }
    }
    for (const [key, child] of Object.entries(current)) {
      if (key === 'properties' || key === '$ref') continue;
      visit(child);
    }
  };

  visit(value);
  return [...terms];
}


function operationRequiresAuth(
  document: OpenApiDocument,
  definition: Record<string, unknown> | undefined,
): boolean {
  if (definition && Array.isArray(definition.security)) return definition.security.length > 0;
  return Array.isArray(document.security) && document.security.length > 0;
}

function firstDefinedExample(...values: unknown[]): unknown {
  for (const value of values) {
    if (!isRecord(value)) continue;
    if (value.example !== undefined) return value.example;
    if (value.default !== undefined) return value.default;
    if (Array.isArray(value.enum) && value.enum.length > 0) return value.enum[0];
  }
  return undefined;
}

function getRequestBodyExplicitExample(content: unknown, schema: unknown): unknown {
  if (isRecord(content)) {
    for (const mediaValue of Object.values(content)) {
      if (!isRecord(mediaValue)) continue;
      if (mediaValue.example !== undefined) return mediaValue.example;
      if (isRecord(mediaValue.examples)) {
        for (const rawExample of Object.values(mediaValue.examples)) {
          const example = resolveExampleValue(rawExample);
          if (example !== undefined) return example;
        }
      }
    }
  }
  return firstDefinedExample(schema);
}

function resolveExampleValue(value: unknown): unknown {
  if (!isRecord(value)) return value;
  if (value.value !== undefined) return value.value;
  return undefined;
}

function formatInputExample(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return String(value);
  try { return JSON.stringify(value); } catch { return String(value); }
}

function formatBodyExample(value: unknown): string {
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

function generateSchemaExample(
  document: OpenApiDocument,
  schema: unknown,
  depth = 0,
  visitedRefs = new Set<string>(),
  preferExplicit = true,
): unknown {
  if (depth > 3 || schema === undefined) return undefined;
  if (!isRecord(schema)) return undefined;

  const direct = preferExplicit ? firstDefinedExample(schema) : undefined;
  if (direct !== undefined) return direct;

  if (typeof schema.$ref === 'string') {
    if (visitedRefs.has(schema.$ref)) return undefined;
    visitedRefs.add(schema.$ref);
    return generateSchemaExample(document, resolveReference(document, schema.$ref), depth + 1, visitedRefs, preferExplicit);
  }

  if (Array.isArray(schema.allOf)) {
    const merged: Record<string, unknown> = {};
    for (const part of schema.allOf) {
      const value = generateSchemaExample(document, part, depth + 1, new Set(visitedRefs), preferExplicit);
      if (isRecord(value)) Object.assign(merged, value);
    }
    return Object.keys(merged).length > 0 ? merged : undefined;
  }

  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    return generateSchemaExample(document, schema.oneOf[0], depth + 1, visitedRefs, preferExplicit);
  }
  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
    return generateSchemaExample(document, schema.anyOf[0], depth + 1, visitedRefs, preferExplicit);
  }

  if (schema.type === 'array' || schema.items !== undefined) {
    const item = generateSchemaExample(document, schema.items, depth + 1, new Set(visitedRefs), preferExplicit);
    return item === undefined ? [] : [item];
  }

  if (isRecord(schema.properties)) {
    const result: Record<string, unknown> = {};
    for (const [name, property] of Object.entries(schema.properties).slice(0, 20)) {
      const value = generateSchemaExample(document, property, depth + 1, new Set(visitedRefs), preferExplicit);
      if (value !== undefined) result[name] = value;
    }
    return result;
  }

  if (schema.additionalProperties !== undefined) {
    const value = isRecord(schema.additionalProperties)
      ? generateSchemaExample(document, schema.additionalProperties, depth + 1, new Set(visitedRefs), preferExplicit)
      : 'value';
    return value === undefined ? {} : { key: value };
  }

  switch (schema.type) {
    case 'object': return {};
    case 'integer': return 0;
    case 'number': return 0;
    case 'boolean': return false;
    case 'string':
      if (schema.format === 'date-time') return '2026-01-01T00:00:00Z';
      if (schema.format === 'date') return '2026-01-01';
      if (schema.format === 'email') return 'user@example.com';
      if (schema.format === 'uuid') return '00000000-0000-4000-8000-000000000001';
      if (schema.format === 'uri' || schema.format === 'url') return 'https://example.com/resource';
      return 'string';
    default: return undefined;
  }
}

function resolveRecord(document: OpenApiDocument, value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.$ref === 'string') {
    const resolved = resolveReference(document, value.$ref);
    return isRecord(resolved) ? resolved : value;
  }
  return value;
}

function resolveReference(document: OpenApiDocument, reference: string): unknown {
  if (!reference.startsWith('#/')) return undefined;
  const segments = reference.slice(2).split('/').map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'));
  let current: unknown = document;
  for (const segment of segments) {
    if (!isRecord(current)) return undefined;
    current = current[segment];
  }
  return current;
}

function isSchemaReference(reference: string): boolean {
  return reference.startsWith('#/components/schemas/') || reference.startsWith('#/definitions/');
}

function getReferenceName(reference: string): string | undefined {
  return reference.split('/').pop()?.replace(/~1/g, '/').replace(/~0/g, '~');
}

function asUnknownArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function parameterLocationOrder(location: string): number {
  const order: Record<string, number> = { path: 0, query: 1, header: 2, cookie: 3, formData: 4 };
  return order[location] ?? 10;
}

function responseStatusOrder(status: string): number {
  if (/^2\d\d$/.test(status)) return Number(status);
  if (/^3\d\d$/.test(status)) return 1000 + Number(status);
  if (/^4\d\d$/.test(status)) return 2000 + Number(status);
  if (/^5\d\d$/.test(status)) return 3000 + Number(status);
  if (status.toLowerCase() === 'default') return 9999;
  return 9000;
}

function formatScalarValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
