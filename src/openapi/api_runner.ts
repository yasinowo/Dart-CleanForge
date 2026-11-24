import {
  getOpenApiOperationDefinition,
  type OpenApiDocument,
  type OpenApiOperationSummary,
} from './openapi';
import type { OpenApiSource } from './connection';

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_PREVIEW_BYTES = 5 * 1024 * 1024;
const MAX_VALIDATION_ISSUES = 20;

export interface ApiRunnerParameterValue {
  name: string;
  location: string;
  value: string;
}

export interface ExecuteOpenApiOperationOptions {
  document: OpenApiDocument;
  source: OpenApiSource;
  operation: OpenApiOperationSummary;
  baseUrl: string;
  parameters: ApiRunnerParameterValue[];
  bodyText?: string;
  contentType?: string;
  bearerToken?: string;
}

export interface ApiResponseValidationIssue {
  path: string;
  message: string;
}

export interface ApiResponseValidationResult {
  status: 'match' | 'mismatch' | 'unavailable';
  schemaStatus?: string;
  schemaType?: string;
  message?: string;
  issues: ApiResponseValidationIssue[];
}

export interface OpenApiExecutionResult {
  requestUrl: string;
  method: string;
  status: number;
  statusText: string;
  ok: boolean;
  durationMs: number;
  headers: Record<string, string>;
  bodyText: string;
  innerDataText?: string;
  truncated: boolean;
  validation: ApiResponseValidationResult;
}

interface PreparedRequest {
  requestUrl: URL;
  method: string;
  headers: Headers;
  body?: string;
}

export function inferOpenApiBaseUrl(document: OpenApiDocument, source: OpenApiSource): string {
  const sourceUrl = source.kind === 'url' ? safeUrl(source.value) : undefined;

  if (Array.isArray(document.servers)) {
    for (const rawServer of document.servers) {
      if (!isRecord(rawServer) || typeof rawServer.url !== 'string' || !rawServer.url.trim()) continue;
      const expanded = expandServerVariables(rawServer.url.trim(), rawServer.variables);
      const resolved = resolveServerUrl(expanded, sourceUrl);
      if (resolved) return trimTrailingSlash(resolved);
    }
  }

  if (document.swagger === '2.0') {
    const host = typeof document.host === 'string' ? document.host.trim() : '';
    const basePath = typeof document.basePath === 'string' ? document.basePath.trim() : '';
    const schemes = Array.isArray(document.schemes)
      ? document.schemes.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
      : [];
    const scheme = schemes[0] ?? sourceUrl?.protocol.replace(':', '') ?? 'https';
    const resolvedHost = host || sourceUrl?.host || '';
    if (resolvedHost) {
      return trimTrailingSlash(`${scheme}://${resolvedHost}${normalizePathPrefix(basePath)}`);
    }
  }

  if (sourceUrl) return trimTrailingSlash(sourceUrl.origin);
  return '';
}

export async function executeOpenApiOperation(
  options: ExecuteOpenApiOperationOptions,
): Promise<OpenApiExecutionResult> {
  const prepared = prepareOpenApiRequest(options);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const startedAt = Date.now();
  try {
    const response = await fetch(prepared.requestUrl, {
      method: prepared.method,
      headers: prepared.headers,
      ...(prepared.body !== undefined && prepared.method !== 'GET' && prepared.method !== 'HEAD'
        ? { body: prepared.body }
        : {}),
      signal: controller.signal,
    });
    const durationMs = Date.now() - startedAt;
    const buffer = Buffer.from(await response.arrayBuffer());
    const truncated = buffer.byteLength > MAX_RESPONSE_PREVIEW_BYTES;
    const preview = truncated ? buffer.subarray(0, MAX_RESPONSE_PREVIEW_BYTES) : buffer;
    const rawText = preview.toString('utf8');
    const parsedPreview = parseJson(rawText);
    const bodyPreview = parsedPreview.parsed === undefined ? rawText : JSON.stringify(parsedPreview.parsed, null, 2);
    const innerDataText = isRecord(parsedPreview.parsed) && Object.prototype.hasOwnProperty.call(parsedPreview.parsed, 'data')
      ? JSON.stringify(parsedPreview.parsed.data, null, 2)
      : undefined;
    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((value, name) => { responseHeaders[name] = value; });
    const validation = truncated
      ? unavailableValidation('Response is too large to validate safely because the preview was truncated.')
      : validateOpenApiResponse(
          options.document,
          options.operation,
          response.status,
          response.headers.get('content-type') ?? '',
          parsedPreview.parsed !== undefined ? parsedPreview.parsed : rawText,
        );

    return {
      requestUrl: prepared.requestUrl.toString(),
      method: prepared.method,
      status: response.status,
      statusText: response.statusText,
      ok: response.ok,
      durationMs,
      headers: responseHeaders,
      bodyText: truncated ? `${bodyPreview}\n\n[Response truncated after 5 MB]` : bodyPreview,
      ...(innerDataText !== undefined ? { innerDataText } : {}),
      truncated,
      validation,
    };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`Request timed out after ${REQUEST_TIMEOUT_MS / 1000} seconds.`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export function buildOpenApiCurlCommand(options: ExecuteOpenApiOperationOptions): string {
  const prepared = prepareOpenApiRequest(options);
  const pieces = [`curl -X ${prepared.method}`, shellQuote(prepared.requestUrl.toString())];
  prepared.headers.forEach((value, name) => {
    pieces.push('-H', shellQuote(`${name}: ${value}`));
  });
  if (prepared.body !== undefined && prepared.method !== 'GET' && prepared.method !== 'HEAD') {
    pieces.push('--data-raw', shellQuote(prepared.body));
  }
  return pieces.join(' ');
}

export function validateOpenApiResponse(
  document: OpenApiDocument,
  operation: OpenApiOperationSummary,
  status: number,
  contentType: string,
  body: unknown,
): ApiResponseValidationResult {
  const definition = getOpenApiOperationDefinition(document, operation);
  if (!definition || !isRecord(definition.responses)) {
    return unavailableValidation('This operation does not document response schemas.');
  }

  const statusKey = String(status);
  const familyKey = `${Math.floor(status / 100)}XX`;
  const rawResponse = definition.responses[statusKey]
    ?? definition.responses[familyKey]
    ?? definition.responses[familyKey.toLowerCase()]
    ?? definition.responses.default;
  const response = resolveRecord(document, rawResponse);
  if (!response) return unavailableValidation(`No OpenAPI response definition matches HTTP ${status}.`);

  const schema = selectResponseSchema(document, response, contentType);
  if (schema === undefined) {
    return unavailableValidation(`HTTP ${status} has no response schema to validate.`);
  }

  const issues: ApiResponseValidationIssue[] = [];
  validateValueAgainstSchema(document, body, schema, '$', issues, new Set<string>(), 0);
  if (issues.length === 0) {
    return {
      status: 'match',
      schemaStatus: statusKey,
      schemaType: describeValidationSchema(schema),
      issues: [],
    };
  }
  return {
    status: 'mismatch',
    schemaStatus: statusKey,
    schemaType: describeValidationSchema(schema),
    issues: issues.slice(0, MAX_VALIDATION_ISSUES),
    ...(issues.length > MAX_VALIDATION_ISSUES
      ? { message: `Showing the first ${MAX_VALIDATION_ISSUES} schema mismatches.` }
      : {}),
  };
}

function prepareOpenApiRequest(options: ExecuteOpenApiOperationOptions): PreparedRequest {
  const baseUrl = options.baseUrl.trim();
  if (!baseUrl) throw new Error('API Runner base URL is empty. Set it in the sidebar before executing the request.');
  const parsedBase = safeUrl(baseUrl);
  if (!parsedBase || !['http:', 'https:'].includes(parsedBase.protocol)) {
    throw new Error('API Runner base URL must be a valid http:// or https:// URL.');
  }

  const method = options.operation.method.toUpperCase();
  const parameterMap = new Map(options.parameters.map((item) => [`${item.location}:${item.name}`, item.value]));
  let endpointPath = options.operation.path;

  for (const match of endpointPath.matchAll(/\{([^}]+)\}/g)) {
    const name = match[1];
    const value = parameterMap.get(`path:${name}`) ?? '';
    if (!value) throw new Error(`Required path parameter "${name}" is empty.`);
    endpointPath = endpointPath.replace(match[0], encodeURIComponent(value));
  }

  const requestUrl = new URL(joinBaseAndOperationPath(baseUrl, endpointPath));
  const headers = new Headers({ Accept: 'application/json' });
  const cookieParts: string[] = [];

  for (const parameter of options.parameters) {
    const value = parameter.value.trim();
    if (!value || parameter.location === 'path') continue;
    if (parameter.location === 'query') requestUrl.searchParams.append(parameter.name, value);
    else if (parameter.location === 'header') headers.set(parameter.name, value);
    else if (parameter.location === 'cookie') cookieParts.push(`${parameter.name}=${encodeURIComponent(value)}`);
  }

  if (cookieParts.length > 0) headers.set('Cookie', cookieParts.join('; '));
  if (options.bearerToken?.trim()) headers.set('Authorization', normalizeBearerToken(options.bearerToken));

  let body: string | undefined;
  const bodyText = options.bodyText?.trim() ?? '';
  if (bodyText) {
    const contentType = options.contentType?.trim() || 'application/json';
    if (/json/i.test(contentType)) {
      try {
        JSON.parse(bodyText);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Request body is not valid JSON: ${message}`);
      }
    }
    headers.set('Content-Type', contentType);
    body = bodyText;
  }

  return { requestUrl, method, headers, ...(body !== undefined ? { body } : {}) };
}

function selectResponseSchema(
  document: OpenApiDocument,
  response: Record<string, unknown>,
  contentType: string,
): unknown {
  if (document.swagger === '2.0') return response.schema;
  if (!isRecord(response.content)) return undefined;
  const normalizedContentType = contentType.split(';')[0].trim().toLowerCase();
  const exact = Object.entries(response.content).find(([name]) => name.toLowerCase() === normalizedContentType)?.[1];
  const json = Object.entries(response.content).find(([name]) => /(?:^|\+)json$/i.test(name) || /json/i.test(name))?.[1];
  const first = exact ?? json ?? Object.values(response.content)[0];
  return isRecord(first) ? first.schema : undefined;
}

function validateValueAgainstSchema(
  document: OpenApiDocument,
  value: unknown,
  rawSchema: unknown,
  path: string,
  issues: ApiResponseValidationIssue[],
  refs: Set<string>,
  depth: number,
): void {
  if (issues.length >= MAX_VALIDATION_ISSUES || depth > 30 || !isRecord(rawSchema)) return;
  const schema = rawSchema;

  if (typeof schema.$ref === 'string') {
    if (refs.has(schema.$ref)) return;
    const resolved = resolveReference(document, schema.$ref);
    if (resolved === undefined) return;
    const nextRefs = new Set(refs);
    nextRefs.add(schema.$ref);
    validateValueAgainstSchema(document, value, resolved, path, issues, nextRefs, depth + 1);
    return;
  }

  if (value === null) {
    const types = schemaTypes(schema);
    if (schema.nullable === true || types.includes('null')) return;
    addIssue(issues, path, 'Expected a non-null value.');
    return;
  }

  if (Array.isArray(schema.allOf)) {
    for (const part of schema.allOf) {
      validateValueAgainstSchema(document, value, part, path, issues, new Set(refs), depth + 1);
      if (issues.length >= MAX_VALIDATION_ISSUES) return;
    }
  }

  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    const matches = schema.oneOf.filter((part) => schemaMatches(document, value, part, refs, depth + 1));
    if (matches.length !== 1) addIssue(issues, path, `Expected exactly one oneOf schema to match, but ${matches.length} matched.`);
    return;
  }
  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
    if (!schema.anyOf.some((part) => schemaMatches(document, value, part, refs, depth + 1))) {
      addIssue(issues, path, 'Value does not match any allowed schema variant.');
    }
    return;
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((item) => deepEqualScalar(item, value))) {
    addIssue(issues, path, `Value ${formatValue(value)} is not one of the documented enum values.`);
  }

  const types = schemaTypes(schema);
  const type = types.find((item) => item !== 'null') ?? inferSchemaType(schema);
  if (type && !valueMatchesType(value, type)) {
    addIssue(issues, path, `Expected ${type}, received ${runtimeType(value)}.`);
    return;
  }

  if ((type === 'object' || isRecord(schema.properties)) && isRecord(value)) {
    const required = Array.isArray(schema.required)
      ? schema.required.filter((item): item is string => typeof item === 'string')
      : [];
    for (const name of required) {
      if (!Object.prototype.hasOwnProperty.call(value, name)) addIssue(issues, `${path}.${name}`, 'Required field is missing.');
    }
    if (isRecord(schema.properties)) {
      for (const [name, child] of Object.entries(schema.properties)) {
        if (!Object.prototype.hasOwnProperty.call(value, name)) continue;
        validateValueAgainstSchema(document, value[name], child, `${path}.${name}`, issues, new Set(refs), depth + 1);
        if (issues.length >= MAX_VALIDATION_ISSUES) return;
      }
    }
  }

  if ((type === 'array' || schema.items !== undefined) && Array.isArray(value) && schema.items !== undefined) {
    for (let index = 0; index < Math.min(value.length, 100); index += 1) {
      validateValueAgainstSchema(document, value[index], schema.items, `${path}[${index}]`, issues, new Set(refs), depth + 1);
      if (issues.length >= MAX_VALIDATION_ISSUES) return;
    }
  }
}

function schemaMatches(
  document: OpenApiDocument,
  value: unknown,
  schema: unknown,
  refs: Set<string>,
  depth: number,
): boolean {
  const issues: ApiResponseValidationIssue[] = [];
  validateValueAgainstSchema(document, value, schema, '$', issues, new Set(refs), depth);
  return issues.length === 0;
}

function schemaTypes(schema: Record<string, unknown>): string[] {
  if (typeof schema.type === 'string') return [schema.type];
  return Array.isArray(schema.type) ? schema.type.filter((item): item is string => typeof item === 'string') : [];
}

function inferSchemaType(schema: Record<string, unknown>): string | undefined {
  if (isRecord(schema.properties) || schema.additionalProperties !== undefined) return 'object';
  if (schema.items !== undefined) return 'array';
  return undefined;
}

function valueMatchesType(value: unknown, type: string): boolean {
  switch (type) {
    case 'object': return isRecord(value);
    case 'array': return Array.isArray(value);
    case 'string': return typeof value === 'string';
    case 'integer': return typeof value === 'number' && Number.isInteger(value);
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    case 'null': return value === null;
    default: return true;
  }
}

function describeValidationSchema(schema: unknown): string {
  if (!isRecord(schema)) return 'unknown';
  if (typeof schema.$ref === 'string') return schema.$ref.split('/').pop() ?? 'reference';
  return schemaTypes(schema).join(' | ') || inferSchemaType(schema) || 'schema';
}

function addIssue(issues: ApiResponseValidationIssue[], path: string, message: string): void {
  if (issues.length < MAX_VALIDATION_ISSUES) issues.push({ path, message });
}

function unavailableValidation(message: string): ApiResponseValidationResult {
  return { status: 'unavailable', message, issues: [] };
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
  let current: unknown = document;
  for (const rawSegment of reference.slice(2).split('/')) {
    const segment = rawSegment.replace(/~1/g, '/').replace(/~0/g, '~');
    if (!isRecord(current)) return undefined;
    current = current[segment];
  }
  return current;
}

function resolveServerUrl(value: string, sourceUrl: URL | undefined): string | undefined {
  try {
    if (/^https?:\/\//i.test(value)) return new URL(value).toString();
    if (sourceUrl) return new URL(value, sourceUrl).toString();
  } catch {
    return undefined;
  }
  return undefined;
}

function expandServerVariables(url: string, variables: unknown): string {
  if (!isRecord(variables)) return url;
  return url.replace(/\{([^}]+)\}/g, (match, name: string) => {
    const variable = variables[name];
    if (!isRecord(variable)) return match;
    const value = variable.default;
    return typeof value === 'string' || typeof value === 'number' ? String(value) : match;
  });
}

function joinBaseAndOperationPath(baseUrl: string, operationPath: string): string {
  return `${trimTrailingSlash(baseUrl)}/${operationPath.replace(/^\/+/, '')}`;
}

function normalizePathPrefix(value: string): string {
  if (!value) return '';
  return `/${value.replace(/^\/+|\/+$/g, '')}`;
}

function normalizeBearerToken(token: string): string {
  const trimmed = token.trim();
  return /^bearer\s+/i.test(trimmed) ? trimmed : `Bearer ${trimmed}`;
}

function parseJson(value: string): { parsed?: unknown } {
  if (!value.trim()) return {};
  try {
    return { parsed: JSON.parse(value) as unknown };
  } catch {
    return {};
  }
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

function deepEqualScalar(left: unknown, right: unknown): boolean {
  return left === right;
}

function runtimeType(value: unknown): string {
  if (Array.isArray(value)) return 'array';
  if (value === null) return 'null';
  if (isRecord(value)) return 'object';
  return typeof value;
}

function formatValue(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return String(value);
  return runtimeType(value);
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

function safeUrl(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
