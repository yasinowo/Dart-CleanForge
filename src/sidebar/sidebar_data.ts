import {
  collectOpenApiSchemaSearchTerms,
  describeOpenApiSchemaType,
  getOpenApiOperationDefinition,
  getOpenApiSchemaProperties,
  getOpenApiSchemas,
  OpenApiDocument,
  OpenApiOperationSummary,
  OpenApiSummary,
} from '../openapi/openapi';

export interface SidebarOperationItem {
  key: string;
  method: string;
  path: string;
  summary?: string;
  operationId?: string;
  tags: string[];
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
  searchText: string;
}

export interface SidebarOpenApiData {
  title: string;
  apiVersion: string;
  specificationVersion: string;
  operations: SidebarOperationItem[];
  schemas: SidebarSchemaItem[];
}

export function getOperationSelectionKey(operation: OpenApiOperationSummary): string {
  return `${operation.method.toUpperCase()} ${operation.path}`;
}

export function buildSidebarOpenApiData(
  document: OpenApiDocument,
  summary: OpenApiSummary,
): SidebarOpenApiData {
  const paths = isRecord(document.paths) ? document.paths : {};
  const operations = summary.operations
    .map((operation): SidebarOperationItem => {
      const definition = getOpenApiOperationDefinition(document, operation);
      const rawPathItem = paths[operation.path];
      const pathItem = isRecord(rawPathItem) ? rawPathItem : {};
      const parameters = [
        ...asRecordArray(pathItem.parameters),
        ...asRecordArray(definition?.parameters),
      ];
      const parameterNames = parameters
        .map((parameter) => typeof parameter.name === 'string' ? parameter.name : '')
        .filter(Boolean);
      const schemaTerms = collectOpenApiSchemaSearchTerms(document, [pathItem, definition]);
      const searchText = [
        operation.method,
        operation.path,
        operation.summary,
        operation.operationId,
        ...operation.tags,
        ...parameterNames,
        ...schemaTerms,
      ].filter((value): value is string => typeof value === 'string' && value.length > 0).join(' ').toLowerCase();

      return {
        key: getOperationSelectionKey(operation),
        method: operation.method,
        path: operation.path,
        ...(operation.summary ? { summary: operation.summary } : {}),
        ...(operation.operationId ? { operationId: operation.operationId } : {}),
        tags: [...operation.tags],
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

  const schemas = getOpenApiSchemas(document);
  const schemaItems = Object.keys(schemas)
    .sort((left, right) => left.localeCompare(right))
    .map((name): SidebarSchemaItem => {
      const schema = schemas[name];
      const properties = getOpenApiSchemaProperties(schema, document);
      const description = isRecord(schema) && typeof schema.description === 'string'
        ? schema.description
        : undefined;
      const searchText = [
        name,
        description,
        describeOpenApiSchemaType(schema),
        ...properties.flatMap((property) => [property.name, property.type, property.description]),
      ].filter((value): value is string => typeof value === 'string' && value.length > 0).join(' ').toLowerCase();

      return {
        name,
        type: describeOpenApiSchemaType(schema),
        ...(description ? { description } : {}),
        properties,
        searchText,
      };
    });

  return {
    title: summary.title,
    apiVersion: summary.apiVersion,
    specificationVersion: summary.specificationVersion,
    operations,
    schemas: schemaItems,
  };
}

function asRecordArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
