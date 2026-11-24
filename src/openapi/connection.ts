import * as vscode from 'vscode';
import {
  collectOpenApiSchemaSearchTerms,
  describeOpenApiSchemaType,
  extractOpenApiSourceUrls,
  getOpenApiOperationDefinition,
  getOpenApiSchemaProperties,
  getOpenApiSchemas,
  getOpenApiSummary,
  looksLikeHtmlDocument,
  OpenApiDocument,
  OpenApiOperationSummary,
  OpenApiSummary,
  parseOpenApiDocument,
} from './openapi';

export const OPENAPI_WORKSPACE_STATE_KEY = 'dartCleanForge.openApiConnection';
const MAX_SPEC_SIZE_BYTES = 10 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20_000;

export interface OpenApiSource {
  kind: 'url' | 'file';
  value: string;
}

export interface SavedOpenApiConnection {
  source: OpenApiSource;
  importedAt: string;
  summary: OpenApiSummary;
  document: OpenApiDocument;
}

interface OpenApiBrowserItem extends vscode.QuickPickItem {
  entryType?: 'operation' | 'schema';
  operation?: OpenApiOperationSummary;
  schemaName?: string;
}

/** Connect a remote Swagger URL or a local OpenAPI JSON/YAML file to this workspace. */
export interface ConnectOpenApiOptions {
  openBrowserAfterConnect?: boolean;
}

export async function connectOpenApi(
  context: vscode.ExtensionContext,
  options: ConnectOpenApiOptions = {},
): Promise<SavedOpenApiConnection | undefined> {
  try {
    if (!vscode.workspace.workspaceFolders?.length) {
      throw new Error('Open a project folder in VS Code before connecting a Swagger / OpenAPI document.');
    }

    const sourceChoice = await vscode.window.showQuickPick(
      [
        { label: 'Connect from URL', description: 'Fetch a hosted Swagger / OpenAPI document', value: 'url' as const },
        { label: 'Connect from file', description: 'Choose a local JSON or YAML specification', value: 'file' as const },
      ],
      {
        title: 'Dart CleanForge — Connect Swagger / OpenAPI',
        placeHolder: 'Choose where the specification is located',
        ignoreFocusOut: true,
      },
    );
    if (!sourceChoice) {
      return undefined;
    }

    let source: OpenApiSource;
    let sourceText: string;

    if (sourceChoice.value === 'url') {
      const url = await vscode.window.showInputBox({
        title: 'Dart CleanForge — Swagger / OpenAPI URL',
        prompt: 'Enter a Swagger UI page URL or a direct OpenAPI JSON/YAML URL. Dart CleanForge will resolve common Swagger UI configurations automatically.',
        placeHolder: 'https://api.example.com/swagger/index.html or https://api.example.com/openapi.json',
        ignoreFocusOut: true,
        validateInput: validateSpecificationUrl,
      });
      if (!url) {
        return undefined;
      }

      source = { kind: 'url', value: url.trim() };
      sourceText = await fetchSpecification(source.value);
    } else {
      const selectedFiles = await vscode.window.showOpenDialog({
        title: 'Select Swagger / OpenAPI specification',
        canSelectFiles: true,
        canSelectFolders: false,
        canSelectMany: false,
        filters: { 'OpenAPI specification': ['json', 'yaml', 'yml'] },
      });
      const fileUri = selectedFiles?.[0];
      if (!fileUri) {
        return undefined;
      }

      const fileBytes = await vscode.workspace.fs.readFile(fileUri);
      sourceText = Buffer.from(fileBytes).toString('utf8');
      source = { kind: 'file', value: fileUri.toString() };
    }

    if (Buffer.byteLength(sourceText, 'utf8') > MAX_SPEC_SIZE_BYTES) {
      throw new Error('The specification is larger than 10 MB. Reduce the document size and try again.');
    }

    const document = parseOpenApiDocument(sourceText);
    const summary = getOpenApiSummary(document);
    const savedConnection: SavedOpenApiConnection = {
      source,
      importedAt: new Date().toISOString(),
      summary,
      document,
    };

    await context.workspaceState.update(OPENAPI_WORKSPACE_STATE_KEY, savedConnection);

    await vscode.window.showInformationMessage(
      `Connected ${summary.title} (${summary.specificationVersion}). Found ${summary.pathCount} paths, ${summary.operationCount} operations, and ${summary.schemaCount} schemas.`,
    );

    if (options.openBrowserAfterConnect !== false) {
      await showOpenApiBrowser(savedConnection);
    }
    return savedConnection;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await vscode.window.showErrorMessage(`Dart CleanForge: ${message}`);
    return undefined;
  }
}

/** Reopen the searchable API and schema browser for the current workspace. */
export async function browseOpenApi(context: vscode.ExtensionContext): Promise<void> {
  const savedConnection = getSavedOpenApiConnection(context);
  if (!savedConnection) {
    const action = await vscode.window.showInformationMessage(
      'No Swagger / OpenAPI document is connected to this workspace yet.',
      'Connect Swagger',
    );
    if (action === 'Connect Swagger') {
      await connectOpenApi(context);
    }
    return;
  }

  await showOpenApiBrowser(savedConnection);
}


/** Reload the current Swagger / OpenAPI source without changing its connection settings. */
export async function refreshOpenApiConnection(
  context: vscode.ExtensionContext,
): Promise<SavedOpenApiConnection | undefined> {
  const existing = getSavedOpenApiConnection(context);
  if (!existing) {
    await vscode.window.showInformationMessage('No Swagger / OpenAPI document is connected to this workspace yet.');
    return undefined;
  }

  try {
    let sourceText: string;
    if (existing.source.kind === 'url') {
      sourceText = await fetchSpecification(existing.source.value);
    } else {
      const fileUri = vscode.Uri.parse(existing.source.value);
      const fileBytes = await vscode.workspace.fs.readFile(fileUri);
      sourceText = Buffer.from(fileBytes).toString('utf8');
      if (Buffer.byteLength(sourceText, 'utf8') > MAX_SPEC_SIZE_BYTES) {
        throw new Error('The specification is larger than 10 MB. Reduce the document size and try again.');
      }
    }

    const document = parseOpenApiDocument(sourceText);
    const summary = getOpenApiSummary(document);
    const refreshed: SavedOpenApiConnection = {
      source: existing.source,
      importedAt: new Date().toISOString(),
      summary,
      document,
    };
    await context.workspaceState.update(OPENAPI_WORKSPACE_STATE_KEY, refreshed);
    await vscode.window.showInformationMessage(
      `Refreshed ${summary.title}. Found ${summary.operationCount} operations and ${summary.schemaCount} schemas.`,
    );
    return refreshed;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await vscode.window.showErrorMessage(`Dart CleanForge: ${message}`);
    return undefined;
  }
}

/** Retrieve the last connected specification for future generation workflows. */
export function getSavedOpenApiConnection(
  context: vscode.ExtensionContext,
): SavedOpenApiConnection | undefined {
  return context.workspaceState.get<SavedOpenApiConnection>(OPENAPI_WORKSPACE_STATE_KEY);
}

async function showOpenApiBrowser(connection: SavedOpenApiConnection): Promise<void> {
  const { summary, document } = connection;
  const items: OpenApiBrowserItem[] = [];
  const schemas = getOpenApiSchemas(document);

  if (summary.operations.length > 0) {
    items.push({ label: 'API ENDPOINTS', kind: vscode.QuickPickItemKind.Separator });
    for (const operation of summary.operations) {
      const definition = getOpenApiOperationDefinition(document, operation);
      const paths = isRecord(document.paths) ? document.paths : {};
      const pathValue = paths[operation.path];
      const pathDefinition: Record<string, unknown> = isRecord(pathValue) ? pathValue : {};
      const operationParameters = [
        ...asRecordArray(pathDefinition.parameters),
        ...asRecordArray(definition?.parameters),
      ];
      const searchableTerms = [...new Set([
        operation.operationId,
        ...operation.tags,
        ...operationParameters.map((parameter) => typeof parameter.name === 'string' ? parameter.name : ''),
        ...collectSchemaReferences(definition),
        ...collectOpenApiSchemaSearchTerms(document, [pathDefinition, definition]),
      ].filter(Boolean))];

      items.push({
        label: `${operation.method} ${operation.path}`,
        description: operation.summary ?? operation.operationId ?? 'No summary provided',
        detail: searchableTerms.join(' · '),
        entryType: 'operation',
        operation,
      });
    }
  }

  if (summary.schemaNames.length > 0) {
    items.push({ label: 'MODELS / SCHEMAS', kind: vscode.QuickPickItemKind.Separator });
    for (const schemaName of summary.schemaNames) {
      const schema = schemas[schemaName];
      const properties = getOpenApiSchemaProperties(schema, document);
      const propertySearchText = properties
        .map((property) => [property.name, property.description].filter(Boolean).join(' '))
        .join(' · ');
      const description = isRecord(schema) && typeof schema.description === 'string'
        ? schema.description
        : '';

      items.push({
        label: schemaName,
        description: `${describeOpenApiSchemaType(schema)} · ${properties.length} fields`,
        detail: [description, propertySearchText].filter(Boolean).join(' · '),
        entryType: 'schema',
        schemaName,
      });
    }
  }

  if (items.length === 0) {
    await vscode.window.showInformationMessage(
      `The connected specification "${summary.title}" does not contain any discoverable operations or schemas.`,
    );
    return;
  }

  while (true) {
    const selected = await vscode.window.showQuickPick(items, {
      title: `${summary.title} — APIs & Models`,
      placeHolder: `Search ${summary.operationCount} endpoints and ${summary.schemaCount} models by name, path, field, tag or operation ID`,
      matchOnDescription: true,
      matchOnDetail: true,
      ignoreFocusOut: true,
    });

    if (!selected) {
      return;
    }

    if (selected.entryType === 'operation' && selected.operation) {
      await showOperationDetails(document, selected.operation);
    } else if (selected.entryType === 'schema' && selected.schemaName) {
      await showSchemaDetails(document, selected.schemaName);
    }
  }
}

async function showSchemaDetails(document: OpenApiDocument, schemaName: string): Promise<void> {
  const schema = getOpenApiSchemas(document)[schemaName];
  if (!isRecord(schema)) {
    await vscode.window.showInformationMessage(`Schema "${schemaName}" could not be read.`);
    return;
  }

  const properties = getOpenApiSchemaProperties(schema, document);
  const items: vscode.QuickPickItem[] = [
    { label: 'SCHEMA', kind: vscode.QuickPickItemKind.Separator },
    { label: 'Type', description: describeOpenApiSchemaType(schema) },
  ];

  if (typeof schema.description === 'string' && schema.description.trim()) {
    items.push({ label: 'Description', description: schema.description.trim() });
  }
  if (properties.length > 0) {
    items.push({ label: `FIELDS (${properties.length})`, kind: vscode.QuickPickItemKind.Separator });
    for (const property of properties) {
      items.push({
        label: `${property.name}${property.required ? '  *' : ''}`,
        description: property.type,
        detail: property.description ?? (property.required ? 'Required' : 'Optional'),
      });
    }
  } else {
    items.push({ label: 'No direct properties', description: 'This may be a primitive, array, reference, or composed schema.' });
  }

  const refs = collectSchemaReferences(schema);
  if (refs.length > 0) {
    items.push({ label: 'REFERENCED SCHEMAS', kind: vscode.QuickPickItemKind.Separator });
    for (const ref of refs) {
      items.push({ label: ref });
    }
  }

  await showReadOnlyQuickPick(
    `Model / Schema — ${schemaName}`,
    'Schema details · fields marked * are required · press Esc to return',
    items,
  );
}

async function showOperationDetails(
  document: OpenApiDocument,
  operationSummary: OpenApiOperationSummary,
): Promise<void> {
  const operation = getOpenApiOperationDefinition(document, operationSummary);
  if (!operation) {
    await vscode.window.showInformationMessage('The selected operation could not be read from the connected document.');
    return;
  }

  const paths = isRecord(document.paths) ? document.paths : {};
  const pathItem = isRecord(paths[operationSummary.path]) ? paths[operationSummary.path] as Record<string, unknown> : {};
  const items: vscode.QuickPickItem[] = [
    { label: 'ENDPOINT', kind: vscode.QuickPickItemKind.Separator },
    { label: 'Method & path', description: `${operationSummary.method} ${operationSummary.path}` },
  ];

  if (operationSummary.summary) {
    items.push({ label: 'Summary', description: operationSummary.summary });
  }
  if (operationSummary.operationId) {
    items.push({ label: 'Operation ID', description: operationSummary.operationId });
  }
  if (operationSummary.tags.length > 0) {
    items.push({ label: 'Tags', description: operationSummary.tags.join(', ') });
  }

  const parameters = [
    ...asRecordArray(pathItem.parameters),
    ...asRecordArray(operation.parameters),
  ];
  if (parameters.length > 0) {
    items.push({ label: `PARAMETERS (${parameters.length})`, kind: vscode.QuickPickItemKind.Separator });
    for (const parameter of parameters) {
      const name = typeof parameter.name === 'string' ? parameter.name : 'unnamed';
      const location = typeof parameter.in === 'string' ? parameter.in : 'unknown location';
      const required = parameter.required === true ? ' · required' : '';
      const parameterSchema = isRecord(parameter.schema) ? parameter.schema : parameter;
      items.push({
        label: name,
        description: `${location} · ${describeOpenApiSchemaType(parameterSchema)}${required}`,
        detail: typeof parameter.description === 'string' ? parameter.description : undefined,
      });
    }
  }

  const requestBody = operation.requestBody;
  const bodyParameters = parameters.filter((parameter) => parameter.in === 'body');
  if (isRecord(requestBody) || bodyParameters.length > 0) {
    items.push({ label: 'REQUEST BODY', kind: vscode.QuickPickItemKind.Separator });
    if (isRecord(requestBody)) {
      const content = isRecord(requestBody.content) ? requestBody.content : {};
      const mediaTypes = Object.keys(content);
      items.push({
        label: 'Content types',
        description: mediaTypes.length > 0 ? mediaTypes.join(', ') : 'Not specified',
      });
      if (typeof requestBody.description === 'string') {
        items.push({ label: 'Description', description: requestBody.description });
      }
    }
    for (const parameter of bodyParameters) {
      items.push({
        label: 'Body parameter',
        description: collectSchemaReferences(parameter.schema).join(', ') || describeOpenApiSchemaType(parameter.schema),
      });
    }
    const requestRefs = collectSchemaReferences(requestBody ?? bodyParameters);
    if (requestRefs.length > 0) {
      items.push({ label: 'Request schemas', description: requestRefs.join(', ') });
    }
  }

  const responses = isRecord(operation.responses) ? operation.responses : {};
  if (Object.keys(responses).length > 0) {
    items.push({ label: `RESPONSES (${Object.keys(responses).length})`, kind: vscode.QuickPickItemKind.Separator });
    for (const [status, responseValue] of Object.entries(responses)) {
      const response = isRecord(responseValue) ? responseValue : {};
      const refs = collectSchemaReferences(response);
      const description = typeof response.description === 'string' ? response.description : '';
      items.push({
        label: status,
        description: [description, refs.length > 0 ? `Schema: ${refs.join(', ')}` : ''].filter(Boolean).join(' · ') || 'No response description',
      });
    }
  }

  const relatedSchemas = collectSchemaReferences([pathItem, operation]);
  if (relatedSchemas.length > 0) {
    items.push({ label: 'RELATED SCHEMAS', kind: vscode.QuickPickItemKind.Separator });
    for (const ref of relatedSchemas) {
      items.push({ label: ref });
    }
  }

  await showReadOnlyQuickPick(
    `${operationSummary.method} ${operationSummary.path}`,
    'Endpoint details · press Esc to return to API search',
    items,
  );
}

function showReadOnlyQuickPick(
  title: string,
  placeHolder: string,
  items: vscode.QuickPickItem[],
): Promise<void> {
  return new Promise((resolve) => {
    const picker = vscode.window.createQuickPick<vscode.QuickPickItem>();
    picker.title = title;
    picker.placeholder = placeHolder;
    picker.items = items;
    picker.matchOnDescription = true;
    picker.matchOnDetail = true;
    picker.ignoreFocusOut = true;

    const acceptSubscription = picker.onDidAccept(() => {
      // This picker is intentionally read-only; Enter does not navigate away.
    });
    const hideSubscription = picker.onDidHide(() => {
      acceptSubscription.dispose();
      hideSubscription.dispose();
      picker.dispose();
      resolve();
    });

    picker.show();
  });
}

async function fetchSpecification(url: string): Promise<string> {
  return fetchSpecificationFromUrl(url, new Set<string>(), 0);
}

async function fetchSpecificationFromUrl(
  url: string,
  visited: Set<string>,
  depth: number,
): Promise<string> {
  if (depth > 4) {
    throw new Error('Swagger UI discovery followed too many nested configuration URLs. Use the direct OpenAPI JSON/YAML URL instead.');
  }

  const normalizedUrl = new URL(url).toString();
  if (visited.has(normalizedUrl)) {
    throw new Error('Swagger UI discovery encountered a circular configuration URL.');
  }
  visited.add(normalizedUrl);

  const fetched = await fetchSourceText(normalizedUrl);

  let parseError: Error;
  try {
    parseOpenApiDocument(fetched.body);
    return fetched.body;
  } catch (error) {
    parseError = error instanceof Error ? error : new Error(String(error));
  }

  const candidates = extractOpenApiSourceUrls(fetched.body, fetched.finalUrl)
    .filter((candidate) => !visited.has(candidate))
    .slice(0, 12);

  const candidateErrors: string[] = [];
  for (const candidate of candidates) {
    try {
      return await fetchSpecificationFromUrl(candidate, visited, depth + 1);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      candidateErrors.push(message);
    }
  }

  const htmlPage = looksLikeHtmlDocument(fetched.body)
    || fetched.contentType.toLowerCase().includes('text/html');

  if (htmlPage) {
    if (candidates.length === 0) {
      throw new Error(
        'The URL points to a Swagger UI HTML page, but Dart CleanForge could not find the underlying OpenAPI JSON/YAML URL. ' +
        'You can still paste the direct spec URL (for example /swagger/v1/swagger.json or /v3/api-docs).',
      );
    }

    throw new Error(
      'A Swagger UI page was detected and its configuration URLs were inspected, but none returned a valid Swagger/OpenAPI document. ' +
      compactDiscoveryError(candidateErrors),
    );
  }

  if (candidates.length > 0) {
    throw new Error(
      'The URL returned a Swagger configuration/initializer, but none of its referenced URLs contained a valid Swagger/OpenAPI document. ' +
      compactDiscoveryError(candidateErrors),
    );
  }

  throw parseError;
}

interface FetchedSourceText {
  body: string;
  finalUrl: string;
  contentType: string;
}

async function fetchSourceText(url: string): Promise<FetchedSourceText> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json, application/yaml, text/yaml, text/plain, text/html;q=0.9, application/javascript;q=0.9, */*;q=0.8',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`The specification URL returned HTTP ${response.status} ${response.statusText}.`);
    }

    const contentLength = Number(response.headers.get('content-length') ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_SPEC_SIZE_BYTES) {
      throw new Error('The specification is larger than 10 MB. Reduce the document size and try again.');
    }

    const body = await response.text();
    if (Buffer.byteLength(body, 'utf8') > MAX_SPEC_SIZE_BYTES) {
      throw new Error('The specification is larger than 10 MB. Reduce the document size and try again.');
    }
    if (!body.trim()) {
      throw new Error('The specification URL returned an empty response.');
    }

    return {
      body,
      finalUrl: response.url || url,
      contentType: response.headers.get('content-type') ?? '',
    };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('The request timed out after 20 seconds. Check the URL and try again.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function compactDiscoveryError(errors: string[]): string {
  const useful = [...new Set(errors.filter(Boolean))].slice(0, 2);
  return useful.length > 0 ? `Last error: ${useful.join(' | ')}` : 'Use the direct OpenAPI JSON/YAML URL instead.';
}

function validateSpecificationUrl(value: string): string | undefined {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return 'Use an http:// or https:// URL.';
    }
    if (!url.hostname) {
      return 'Enter a valid URL with a hostname.';
    }
    if (url.username || url.password) {
      return 'Do not embed credentials in the URL. Authenticated specification URLs are not supported yet; use a public URL or local file.';
    }
    return undefined;
  } catch {
    return 'Enter a full URL starting with https:// or http://.';
  }
}

function collectSchemaReferences(value: unknown): string[] {
  const references = new Set<string>();
  const visited = new Set<object>();

  const visit = (current: unknown): void => {
    if (Array.isArray(current)) {
      for (const item of current) {
        visit(item);
      }
      return;
    }
    if (!isRecord(current) || visited.has(current)) {
      return;
    }
    visited.add(current);

    if (typeof current.$ref === 'string') {
      const ref = current.$ref;
      if (ref.includes('/schemas/') || ref.includes('/definitions/')) {
        const name = ref.split('/').pop()?.replace(/~1/g, '/').replace(/~0/g, '~');
        if (name) {
          references.add(name);
        }
      }
    }

    for (const child of Object.values(current)) {
      visit(child);
    }
  };

  visit(value);
  return [...references].sort((left, right) => left.localeCompare(right));
}

function asRecordArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
