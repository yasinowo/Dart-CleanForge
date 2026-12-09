import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import {
  connectOpenApi,
  getSavedOpenApiConnection,
  refreshOpenApiConnection,
  SavedOpenApiConnection,
} from '../openapi/connection';
import { generateFeatureFromOpenApi } from '../openapi/feature_generation';
import { OpenApiOperationSummary } from '../openapi/openapi';
import { buildOpenApiCurlCommand, executeOpenApiOperation, inferOpenApiBaseUrl } from '../openapi/api_runner';
import type { ApiRunnerParameterValue } from '../openapi/api_runner';
import { buildSidebarOpenApiData, getOperationSelectionKey } from './sidebar_data';

const SIDEBAR_SELECTION_STATE_KEY = 'dartCleanForge.sidebarSelectedOperations';
const API_RUNNER_BASE_URL_STATE_KEY = 'dartCleanForge.apiRunnerBaseUrl';
const API_RUNNER_TOKEN_SECRET_PREFIX = 'dartCleanForge.apiRunnerBearerToken';
const API_RUNNER_FAVORITES_STATE_KEY = 'dartCleanForge.apiRunnerFavorites';
const API_RUNNER_HISTORY_STATE_KEY = 'dartCleanForge.apiRunnerHistory';
const API_RUNNER_SAVED_REQUESTS_STATE_KEY = 'dartCleanForge.apiRunnerSavedRequests';
const API_RUNNER_HISTORY_LIMIT = 25;
const API_RUNNER_HISTORY_RESPONSE_LIMIT = 16_000;

interface SidebarMessage {
  type?: string;
  keys?: unknown;
  featuresRoot?: unknown;
  apiEndpointsPath?: unknown;
  apiRequestKeysPath?: unknown;
  apiEndpointPrefix?: unknown;
  ignoreFields?: unknown;
  text?: unknown;
  operationKey?: unknown;
  parameters?: unknown;
  bodyText?: unknown;
  contentType?: unknown;
  useToken?: unknown;
  baseUrl?: unknown;
  token?: unknown;
  name?: unknown;
  id?: unknown;
  favorite?: unknown;
}


interface RunnerRequestSnapshot {
  operationKey: string;
  baseUrl: string;
  parameters: ApiRunnerParameterValue[];
  bodyText: string;
  contentType: string;
  useToken: boolean;
}

interface SavedRunnerRequest extends RunnerRequestSnapshot {
  id: string;
  name: string;
  savedAt: string;
}

interface RunnerHistoryItem extends RunnerRequestSnapshot {
  id: string;
  executedAt: string;
  method: string;
  path: string;
  status?: number;
  statusText?: string;
  ok?: boolean;
  durationMs?: number;
  responseText?: string;
  innerDataText?: string;
  validationStatus?: string;
  error?: string;
}

interface SidebarGeneratorSettings {
  featuresRoot: string;
  apiEndpointsPath: string;
  apiRequestKeysPath: string;
  apiEndpointPrefix: string;
  ignoreFields: string[];
}

const DEFAULT_GENERATOR_SETTINGS: SidebarGeneratorSettings = {
  featuresRoot: 'lib/features',
  apiEndpointsPath: 'lib/app/api_network/api_endpoints.dart',
  apiRequestKeysPath: 'lib/app/api_network/api_request_keys.dart',
  apiEndpointPrefix: '$_v1',
  ignoreFields: ['isSuccess', 'statusCode', 'code', 'message', 'totalRecord'],
};

export class CleanForgeSidebarProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'dartCleanForge.sidebar';

  private view?: vscode.WebviewView;
  private connectionSnapshot?: SavedOpenApiConnection;
  private hasSavedBearerToken = false;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.connectionSnapshot = getSavedOpenApiConnection(context);
  }

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
    };

    this.context.subscriptions.push(
      webviewView.webview.onDidReceiveMessage((message: SidebarMessage) => this.handleMessage(message)),
    );
    this.refresh(this.connectionSnapshot ?? getSavedOpenApiConnection(this.context));
    void this.syncTokenState();
  }

  /**
   * Apply a freshly loaded OpenAPI connection directly to the sidebar.
   *
   * Render the exact object returned by connect/refresh instead of immediately
   * re-reading workspaceState. This keeps the view in sync even if persistence
   * visibility and WebviewView resolution happen on different turns.
   */
  public async applyConnection(
    connection: SavedOpenApiConnection,
    options: { clearSelection?: boolean } = {},
  ): Promise<void> {
    this.connectionSnapshot = connection;
    if (options.clearSelection) {
      await this.setSelectedKeys([]);
      await this.context.workspaceState.update(
        API_RUNNER_BASE_URL_STATE_KEY,
        inferOpenApiBaseUrl(connection.document, connection.source),
      );
    } else {
      await this.pruneSelectedKeys(connection);
    }
    await this.pruneRunnerCollections(connection);
    this.refresh(connection);
  }

  public async clearSelection(): Promise<void> {
    await this.setSelectedKeys([]);
    this.refresh(this.connectionSnapshot ?? getSavedOpenApiConnection(this.context));
  }

  public async reconcileSelection(connection: SavedOpenApiConnection): Promise<void> {
    await this.applyConnection(connection);
  }

  public refresh(connection?: SavedOpenApiConnection): void {
    if (connection) this.connectionSnapshot = connection;
    if (!this.view) return;
    const current = connection ?? this.connectionSnapshot ?? getSavedOpenApiConnection(this.context);
    this.view.webview.html = this.render(this.view.webview, current);
  }

  public async show(connection?: SavedOpenApiConnection): Promise<void> {
    if (connection) this.connectionSnapshot = connection;

    // Open the contributed Activity Bar container. The container command is
    // registered by VS Code from package.json; a synthetic `${viewId}.focus`
    // command is not guaranteed for WebviewView providers and can abort this flow.
    await vscode.commands.executeCommand('workbench.view.extension.dartCleanForge');

    // Once the container is revealed, ask the actual WebviewView to reveal
    // itself when it has already been resolved by VS Code.
    this.view?.show?.(false);
    this.refresh(connection ?? this.connectionSnapshot ?? getSavedOpenApiConnection(this.context));
  }

  private async handleMessage(message: SidebarMessage): Promise<void> {
    switch (message.type) {
      case 'connect': {
        const connection = await connectOpenApi(this.context, { openBrowserAfterConnect: false });
        if (connection) {
          await this.applyConnection(connection, { clearSelection: true });
        }
        break;
      }
      case 'refresh': {
        const connection = await refreshOpenApiConnection(this.context);
        if (connection) {
          await this.applyConnection(connection);
        }
        break;
      }
      case 'classicJson':
        await vscode.commands.executeCommand('dartCleanForge.generateModelAndEntity');
        break;
      case 'copyText': {
        if (typeof message.text === 'string' && message.text.length > 0) {
          await vscode.env.clipboard.writeText(message.text);
          await vscode.window.setStatusBarMessage('Dart CleanForge: Copied to clipboard.', 1800);
        }
        break;
      }
      case 'saveRunnerSettings': {
        const baseUrl = typeof message.baseUrl === 'string' ? message.baseUrl.trim() : '';
        if (!baseUrl) {
          await vscode.window.showWarningMessage('API Runner base URL cannot be empty.');
          return;
        }
        try {
          const parsed = new URL(baseUrl);
          if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('invalid protocol');
        } catch {
          await vscode.window.showWarningMessage('API Runner base URL must be a valid http:// or https:// URL.');
          return;
        }
        await this.context.workspaceState.update(API_RUNNER_BASE_URL_STATE_KEY, baseUrl.replace(/\/+$/, ''));
        if (typeof message.token === 'string' && message.token.trim()) {
          await this.storeBearerToken(message.token.trim());
        }
        this.refresh();
        await vscode.window.showInformationMessage('Dart CleanForge API Runner settings saved.');
        break;
      }
      case 'clearRunnerToken':
        await this.clearBearerToken();
        this.refresh();
        await vscode.window.showInformationMessage('Dart CleanForge API Runner token cleared.');
        break;
      case 'executeApi':
        await this.executeApiFromSidebar(message);
        break;
      case 'copyCurl':
        await this.copyCurlFromSidebar(message);
        break;
      case 'toggleFavorite':
        await this.toggleFavorite(message);
        break;
      case 'saveRequest':
        await this.saveRunnerRequest(message);
        break;
      case 'deleteSavedRequest':
        await this.deleteSavedRunnerRequest(message);
        break;
      case 'clearHistory':
        await this.context.workspaceState.update(API_RUNNER_HISTORY_STATE_KEY, []);
        await this.postRunnerCollectionState();
        break;
      case 'settings':
        await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:local-development.dart-cleanforge');
        break;
      case 'savePrimarySettings': {
        const settings = this.parsePrimarySettings(message);
        if (!settings) return;
        await this.updatePrimarySettings(settings);
        this.refresh();
        await vscode.window.showInformationMessage('Dart CleanForge generator settings saved.');
        break;
      }
      case 'restorePrimarySettings':
        await this.updatePrimarySettings(DEFAULT_GENERATOR_SETTINGS);
        this.refresh();
        await vscode.window.showInformationMessage('Dart CleanForge generator settings restored to defaults.');
        break;
      case 'selectionChanged': {
        const keys = Array.isArray(message.keys)
          ? message.keys.filter((item): item is string => typeof item === 'string')
          : [];
        await this.setSelectedKeys(this.validateSelectionKeys(keys));
        break;
      }
      case 'generateSelected': {
        const requestedKeys = Array.isArray(message.keys)
          ? message.keys.filter((item): item is string => typeof item === 'string')
          : this.getSelectedKeys();
        const operations = this.resolveOperations(requestedKeys);
        if (operations.length === 0) {
          await vscode.window.showWarningMessage('Select at least one Swagger API in the Dart CleanForge sidebar.');
          return;
        }
        const generated = await generateFeatureFromOpenApi(this.context, { selectedOperations: operations });
        if (generated) {
          await this.setSelectedKeys([]);
          this.refresh();
        }
        break;
      }
    }
  }

  private resolveOperations(keys: string[]): OpenApiOperationSummary[] {
    const connection = getSavedOpenApiConnection(this.context);
    if (!connection) return [];
    const requested = new Set(keys);
    return connection.summary.operations.filter((operation) => requested.has(getOperationSelectionKey(operation)));
  }

  private validateSelectionKeys(keys: string[]): string[] {
    const connection = getSavedOpenApiConnection(this.context);
    if (!connection) return [];
    const available = new Set(connection.summary.operations.map(getOperationSelectionKey));
    return [...new Set(keys)].filter((key) => available.has(key));
  }

  private async pruneSelectedKeys(connection: SavedOpenApiConnection): Promise<void> {
    const available = new Set(connection.summary.operations.map(getOperationSelectionKey));
    await this.setSelectedKeys(this.getSelectedKeys().filter((key) => available.has(key)));
  }

  private async pruneRunnerCollections(connection: SavedOpenApiConnection): Promise<void> {
    const available = new Set(connection.summary.operations.map(getOperationSelectionKey));
    const favorites = this.getFavoriteKeys().filter((key) => available.has(key));
    const savedRequests = this.getSavedRunnerRequests().filter((item) => available.has(item.operationKey));
    await this.context.workspaceState.update(API_RUNNER_FAVORITES_STATE_KEY, favorites);
    await this.context.workspaceState.update(API_RUNNER_SAVED_REQUESTS_STATE_KEY, savedRequests);
  }

  private getSelectedKeys(): string[] {
    const value = this.context.workspaceState.get<unknown>(SIDEBAR_SELECTION_STATE_KEY);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  }

  private async setSelectedKeys(keys: string[]): Promise<void> {
    await this.context.workspaceState.update(SIDEBAR_SELECTION_STATE_KEY, [...new Set(keys)]);
  }


  private getCurrentConnection(): SavedOpenApiConnection | undefined {
    return this.connectionSnapshot ?? getSavedOpenApiConnection(this.context);
  }

  private readRunnerBaseUrl(connection: SavedOpenApiConnection | undefined): string {
    const stored = this.context.workspaceState.get<unknown>(API_RUNNER_BASE_URL_STATE_KEY);
    if (typeof stored === 'string' && stored.trim()) return stored.trim();
    return connection ? inferOpenApiBaseUrl(connection.document, connection.source) : '';
  }

  private getTokenSecretKey(): string {
    const workspace = vscode.workspace.workspaceFolders?.[0]?.uri.toString() ?? 'global';
    return `${API_RUNNER_TOKEN_SECRET_PREFIX}:${workspace}`;
  }

  private getSecretStorage(): vscode.SecretStorage | undefined {
    return (this.context as unknown as { secrets?: vscode.SecretStorage }).secrets;
  }

  private async syncTokenState(): Promise<void> {
    const storage = this.getSecretStorage();
    if (!storage) return;
    const token = await storage.get(this.getTokenSecretKey());
    const next = Boolean(token);
    if (next !== this.hasSavedBearerToken) {
      this.hasSavedBearerToken = next;
      this.refresh();
    }
  }

  private async storeBearerToken(token: string): Promise<void> {
    const storage = this.getSecretStorage();
    if (!storage) throw new Error('VS Code Secret Storage is unavailable in this environment.');
    const normalized = token.replace(/^Bearer\s+/i, '').trim();
    if (!normalized) throw new Error('Bearer token cannot be empty.');
    await storage.store(this.getTokenSecretKey(), normalized);
    this.hasSavedBearerToken = true;
  }

  private async clearBearerToken(): Promise<void> {
    const storage = this.getSecretStorage();
    if (storage) await storage.delete(this.getTokenSecretKey());
    this.hasSavedBearerToken = false;
  }

  private async executeApiFromSidebar(message: SidebarMessage): Promise<void> {
    const connection = this.getCurrentConnection();
    const operationKey = typeof message.operationKey === 'string' ? message.operationKey : '';
    if (!connection || !operationKey) return;
    const operation = connection.summary.operations.find((item) => getOperationSelectionKey(item) === operationKey);
    if (!operation) {
      await this.postRunnerResult(operationKey, undefined, 'The selected API operation no longer exists in the connected specification.');
      return;
    }

    const snapshot = this.parseRunnerSnapshot(message, operationKey);
    const storage = this.getSecretStorage();
    const transientToken = typeof message.token === 'string' ? message.token.trim() : '';
    const bearerToken = snapshot.useToken
      ? (transientToken || (storage ? await storage.get(this.getTokenSecretKey()) : undefined))
      : undefined;
    const historyId = createStateId();
    const executedAt = new Date().toISOString();

    try {
      const result = await executeOpenApiOperation({
        document: connection.document,
        source: connection.source,
        operation,
        baseUrl: snapshot.baseUrl,
        parameters: snapshot.parameters,
        bodyText: snapshot.bodyText,
        contentType: snapshot.contentType,
        ...(bearerToken ? { bearerToken } : {}),
      });
      await this.addRunnerHistory({
        ...snapshot,
        id: historyId,
        executedAt,
        method: operation.method.toUpperCase(),
        path: operation.path,
        status: result.status,
        statusText: result.statusText,
        ok: result.ok,
        durationMs: result.durationMs,
        responseText: truncateStateText(result.bodyText),
        ...(result.innerDataText !== undefined ? { innerDataText: truncateStateText(result.innerDataText) } : {}),
        validationStatus: result.validation.status,
      });
      await this.postRunnerResult(operationKey, result);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      await this.addRunnerHistory({
        ...snapshot,
        id: historyId,
        executedAt,
        method: operation.method.toUpperCase(),
        path: operation.path,
        error: errorMessage,
      });
      await this.postRunnerResult(operationKey, undefined, errorMessage);
    }
  }

  private async postRunnerResult(operationKey: string, result?: unknown, error?: string): Promise<void> {
    await this.view?.webview.postMessage({
      type: 'tryApiResult',
      operationKey,
      ...(result ? { result } : {}),
      ...(error ? { error } : {}),
    });
  }


  private parseRunnerSnapshot(message: SidebarMessage, operationKey: string): RunnerRequestSnapshot {
    const parameters: ApiRunnerParameterValue[] = Array.isArray(message.parameters)
      ? message.parameters.flatMap((item) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
          const value = item as Record<string, unknown>;
          if (typeof value.name !== 'string' || typeof value.location !== 'string') return [];
          return [{
            name: value.name,
            location: value.location,
            value: typeof value.value === 'string' ? value.value : '',
          }];
        })
      : [];
    const connection = this.getCurrentConnection();
    return {
      operationKey,
      baseUrl: typeof message.baseUrl === 'string' && message.baseUrl.trim()
        ? message.baseUrl.trim()
        : this.readRunnerBaseUrl(connection),
      parameters,
      bodyText: typeof message.bodyText === 'string' ? message.bodyText : '',
      contentType: typeof message.contentType === 'string' ? message.contentType : '',
      useToken: message.useToken === true,
    };
  }

  private getFavoriteKeys(): string[] {
    const value = this.context.workspaceState.get<unknown>(API_RUNNER_FAVORITES_STATE_KEY);
    return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string'))] : [];
  }

  private getRunnerHistory(): RunnerHistoryItem[] {
    const value = this.context.workspaceState.get<unknown>(API_RUNNER_HISTORY_STATE_KEY);
    return Array.isArray(value) ? value.filter(isRunnerHistoryItem).slice(0, API_RUNNER_HISTORY_LIMIT) : [];
  }

  private getSavedRunnerRequests(): SavedRunnerRequest[] {
    const value = this.context.workspaceState.get<unknown>(API_RUNNER_SAVED_REQUESTS_STATE_KEY);
    return Array.isArray(value) ? value.filter(isSavedRunnerRequest) : [];
  }

  private async toggleFavorite(message: SidebarMessage): Promise<void> {
    const operationKey = typeof message.operationKey === 'string' ? message.operationKey : '';
    if (!operationKey) return;
    const valid = this.validateSelectionKeys([operationKey]);
    if (valid.length === 0) return;
    const favorites = new Set(this.getFavoriteKeys());
    const next = typeof message.favorite === 'boolean' ? message.favorite : !favorites.has(operationKey);
    if (next) favorites.add(operationKey); else favorites.delete(operationKey);
    const keys = [...favorites];
    await this.context.workspaceState.update(API_RUNNER_FAVORITES_STATE_KEY, keys);
    await this.view?.webview.postMessage({ type: 'favoritesChanged', keys });
  }

  private async saveRunnerRequest(message: SidebarMessage): Promise<void> {
    const operationKey = typeof message.operationKey === 'string' ? message.operationKey : '';
    const name = typeof message.name === 'string' ? message.name.trim() : '';
    if (!operationKey || !name) {
      await vscode.window.showWarningMessage('Saved request name cannot be empty.');
      return;
    }
    if (this.validateSelectionKeys([operationKey]).length === 0) return;
    const snapshot = this.parseRunnerSnapshot(message, operationKey);
    const existing = this.getSavedRunnerRequests();
    const sameNameIndex = existing.findIndex((item) => item.operationKey === operationKey && item.name.toLowerCase() === name.toLowerCase());
    const item: SavedRunnerRequest = {
      ...snapshot,
      id: sameNameIndex >= 0 ? existing[sameNameIndex].id : createStateId(),
      name,
      savedAt: new Date().toISOString(),
    };
    if (sameNameIndex >= 0) existing[sameNameIndex] = item; else existing.unshift(item);
    await this.context.workspaceState.update(API_RUNNER_SAVED_REQUESTS_STATE_KEY, existing.slice(0, 100));
    await this.postRunnerCollectionState();
    await vscode.window.setStatusBarMessage(`Dart CleanForge: Saved request "${name}".`, 1800);
  }

  private async deleteSavedRunnerRequest(message: SidebarMessage): Promise<void> {
    const id = typeof message.id === 'string' ? message.id : '';
    if (!id) return;
    const items = this.getSavedRunnerRequests().filter((item) => item.id !== id);
    await this.context.workspaceState.update(API_RUNNER_SAVED_REQUESTS_STATE_KEY, items);
    await this.postRunnerCollectionState();
  }

  private async copyCurlFromSidebar(message: SidebarMessage): Promise<void> {
    const connection = this.getCurrentConnection();
    const operationKey = typeof message.operationKey === 'string' ? message.operationKey : '';
    if (!connection || !operationKey) return;
    const operation = connection.summary.operations.find((item) => getOperationSelectionKey(item) === operationKey);
    if (!operation) return;
    const snapshot = this.parseRunnerSnapshot(message, operationKey);
    const storage = this.getSecretStorage();
    const transientToken = typeof message.token === 'string' ? message.token.trim() : '';
    const bearerToken = snapshot.useToken
      ? (transientToken || (storage ? await storage.get(this.getTokenSecretKey()) : undefined))
      : undefined;
    try {
      const command = buildOpenApiCurlCommand({
        document: connection.document,
        source: connection.source,
        operation,
        baseUrl: snapshot.baseUrl,
        parameters: snapshot.parameters,
        bodyText: snapshot.bodyText,
        contentType: snapshot.contentType,
        ...(bearerToken ? { bearerToken } : {}),
      });
      await vscode.env.clipboard.writeText(command);
      await vscode.window.setStatusBarMessage(
        bearerToken ? 'Dart CleanForge: cURL copied (includes Authorization header).' : 'Dart CleanForge: cURL copied.',
        2200,
      );
    } catch (error) {
      await vscode.window.showWarningMessage(error instanceof Error ? error.message : String(error));
    }
  }

  private async addRunnerHistory(item: RunnerHistoryItem): Promise<void> {
    const history = [item, ...this.getRunnerHistory().filter((existing) => existing.id !== item.id)]
      .slice(0, API_RUNNER_HISTORY_LIMIT);
    await this.context.workspaceState.update(API_RUNNER_HISTORY_STATE_KEY, history);
    await this.postRunnerCollectionState();
  }

  private async postRunnerCollectionState(): Promise<void> {
    await this.view?.webview.postMessage({
      type: 'runnerCollectionsChanged',
      favorites: this.getFavoriteKeys(),
      savedRequests: this.getSavedRunnerRequests(),
      history: this.getRunnerHistory(),
    });
  }

  private readPrimarySettings(): SidebarGeneratorSettings {
    const configuration = vscode.workspace.getConfiguration('dartCleanForge');
    return {
      featuresRoot: configuration.get<string>('featuresRoot', DEFAULT_GENERATOR_SETTINGS.featuresRoot),
      apiEndpointsPath: configuration.get<string>('swaggerApiEndpointsPath', DEFAULT_GENERATOR_SETTINGS.apiEndpointsPath),
      apiRequestKeysPath: configuration.get<string>('swaggerApiRequestKeysPath', DEFAULT_GENERATOR_SETTINGS.apiRequestKeysPath),
      apiEndpointPrefix: configuration.get<string>('swaggerApiEndpointPrefix', DEFAULT_GENERATOR_SETTINGS.apiEndpointPrefix),
      ignoreFields: configuration.get<string[]>(
        'swaggerResponseEnvelopeIgnoreFields',
        DEFAULT_GENERATOR_SETTINGS.ignoreFields,
      ),
    };
  }

  private parsePrimarySettings(message: SidebarMessage): SidebarGeneratorSettings | undefined {
    const featuresRoot = typeof message.featuresRoot === 'string' ? message.featuresRoot.trim() : '';
    const apiEndpointsPath = typeof message.apiEndpointsPath === 'string' ? message.apiEndpointsPath.trim() : '';
    const apiRequestKeysPath = typeof message.apiRequestKeysPath === 'string' ? message.apiRequestKeysPath.trim() : '';
    const apiEndpointPrefix = typeof message.apiEndpointPrefix === 'string' ? message.apiEndpointPrefix.trim() : '';
    const ignoreFields = Array.isArray(message.ignoreFields)
      ? [...new Set(message.ignoreFields
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter(Boolean))]
      : [];

    if (!featuresRoot) {
      void vscode.window.showWarningMessage('Features root cannot be empty.');
      return undefined;
    }
    if (!apiEndpointsPath) {
      void vscode.window.showWarningMessage('ApiEndpoints path cannot be empty.');
      return undefined;
    }
    if (!apiRequestKeysPath) {
      void vscode.window.showWarningMessage('ApiRequestKeys path cannot be empty.');
      return undefined;
    }

    return { featuresRoot, apiEndpointsPath, apiRequestKeysPath, apiEndpointPrefix, ignoreFields };
  }

  private async updatePrimarySettings(settings: SidebarGeneratorSettings): Promise<void> {
    const configuration = vscode.workspace.getConfiguration('dartCleanForge');
    const target = vscode.ConfigurationTarget.Workspace;
    await Promise.all([
      configuration.update('featuresRoot', settings.featuresRoot, target),
      configuration.update('swaggerApiEndpointsPath', settings.apiEndpointsPath, target),
      configuration.update('swaggerApiRequestKeysPath', settings.apiRequestKeysPath, target),
      configuration.update('swaggerApiEndpointPrefix', settings.apiEndpointPrefix, target),
      configuration.update('swaggerResponseEnvelopeIgnoreFields', settings.ignoreFields, target),
    ]);
  }

  private render(
    webview: vscode.Webview,
    connection: SavedOpenApiConnection | undefined = this.connectionSnapshot ?? getSavedOpenApiConnection(this.context),
  ): string {
    const nonce = createNonce();
    const settings = this.readPrimarySettings();
    const settingsHtml = generatorSettingsHtml(settings);
    if (!connection) {
      return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>${baseStyles()}</style>
</head>
<body>
  <main class="page empty-state">
    <div class="brand-mark">◇</div>
    <h2>Dart CleanForge</h2>
    <p>Connect a direct Swagger / OpenAPI JSON or YAML document. The sidebar becomes your API explorer and generator workspace.</p>
    <button class="primary wide" id="connect">Connect Swagger / OpenAPI</button>
    <button class="secondary wide" id="classicJson">Generate from JSON value</button>
    ${settingsHtml}
  </main>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
${settingsScript()}
document.getElementById('connect').addEventListener('click', () => vscode.postMessage({type:'connect'}));
document.getElementById('classicJson').addEventListener('click', () => vscode.postMessage({type:'classicJson'}));
</script>
</body>
</html>`;
    }

    const data = buildSidebarOpenApiData(connection.document, connection.summary);
    const selected = new Set(this.validateSelectionKeys(this.getSelectedKeys()));
    const favoriteKeys = new Set(this.getFavoriteKeys());
    const historyItems = this.getRunnerHistory();
    const savedRequests = this.getSavedRunnerRequests();
    const orderedOperations = data.operations
      .map((operation, index) => ({ operation, index }))
      .sort((left, right) => Number(selected.has(right.operation.key)) - Number(selected.has(left.operation.key))
        || left.index - right.index);
    const operationHtml = orderedOperations.map(({ operation, index }) => {
      const checked = selected.has(operation.key) ? ' checked' : '';
      const favorite = favoriteKeys.has(operation.key);
      const tags = operation.tags.length > 0
        ? operation.tags.slice(0, 3).map((tag) => `<span class="chip">${escapeHtml(tag)}</span>`).join('')
        : '';
      const operationId = operation.operationId
        ? `<div class="muted mono operation-id">${escapeHtml(operation.operationId)}</div>`
        : '';
      const summary = operation.summary ? `<div class="summary">${escapeHtml(operation.summary)}</div>` : '';
      return `<div class="operation item-filter" data-search="${escapeAttribute(operation.searchText)}" data-method="${escapeAttribute(operation.method)}" data-tags="${escapeAttribute(operation.tags.join('|'))}" data-key="${escapeAttribute(operation.key)}" data-order="${index}">
        <input class="api-check" type="checkbox" value="${escapeAttribute(operation.key)}" aria-label="Select ${escapeAttribute(operation.key)} for generation"${checked}>
        <button class="favorite-action${favorite ? ' is-favorite' : ''}" type="button" data-operation-key="${escapeAttribute(operation.key)}" aria-label="${favorite ? 'Remove from favorites' : 'Add to favorites'}">${favorite ? '★' : '☆'}</button>
        <button class="item-main operation-open" type="button" data-operation-key="${escapeAttribute(operation.key)}">
          <span class="operation-title"><span class="method method-${escapeAttribute(operation.method.toLowerCase())}">${escapeHtml(operation.method)}</span><span class="path mono">${escapeHtml(operation.path)}</span></span>
          ${summary}${operationId}<span class="chips">${tags}</span>
        </button>
      </div>`;
    }).join('');

    const schemaHtml = data.schemas.map((schema) => {
      const relations = schema.usedByOperations.length > 0
        ? `${schema.usedByOperations.length} API${schema.usedByOperations.length === 1 ? '' : 's'}`
        : 'unused by selected paths';
      return `<button class="schema-row item-filter" type="button" data-search="${escapeAttribute(schema.searchText)}" data-schema-name="${escapeAttribute(schema.name)}">
        <span class="schema-row-main"><span class="mono schema-name">${escapeHtml(schema.name)}</span><span class="muted schema-subtitle">${escapeHtml(schema.type)} · ${schema.properties.length} fields</span></span>
        <span class="muted tiny schema-usage">${escapeHtml(relations)}</span>
      </button>`;
    }).join('');

    const methodOptions = data.methods.map((method) => `<option value="${escapeAttribute(method)}">${escapeHtml(method)}</option>`).join('');
    const tagOptions = data.tags.map((tag) => `<option value="${escapeAttribute(tag)}">${escapeHtml(tag)}</option>`).join('');
    const sourceLabel = connection.source.kind === 'url'
      ? connection.source.value
      : safeFileLabel(connection.source.value);
    const importedAt = new Date(connection.importedAt).toLocaleString();
    const explorerData = serializeForScript(data);
    const favoritesData = serializeForScript([...favoriteKeys]);
    const historyData = serializeForScript(historyItems);
    const savedRequestsData = serializeForScript(savedRequests);

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>${baseStyles()}</style>
</head>
<body data-has-runner-token="${this.hasSavedBearerToken ? 'true' : 'false'}">
<main class="page connected">
  <section class="connection-card" aria-label="OpenAPI connection">
    <div class="connection-header">
      <div class="connection-identity">
        <div class="connection-line"><span class="status-dot" aria-hidden="true"></span><strong title="${escapeAttribute(data.title)}">${escapeHtml(data.title)}</strong></div>
        <div class="connection-meta"><span>${escapeHtml(data.specificationVersion)}</span><span aria-hidden="true">·</span><span>API ${escapeHtml(data.apiVersion)}</span></div>
      </div>
      <div class="toolbar">
        <button class="secondary compact" id="refresh" title="Refresh OpenAPI document">↻ Refresh</button>
        <button class="secondary compact" id="connect" title="Connect a different OpenAPI document">Change source</button>
      </div>
    </div>
    <div class="connection-source" title="${escapeAttribute(sourceLabel)}"><span class="eyebrow">SOURCE</span><span class="mono truncate">${escapeHtml(sourceLabel)}</span></div>
    <div class="stats" aria-label="OpenAPI document summary">
      <div class="stat"><strong>${data.operations.length}</strong><span>APIs</span></div>
      <div class="stat"><strong>${data.schemas.length}</strong><span>Models</span></div>
      <div class="stat"><strong>${data.tags.length}</strong><span>Tags</span></div>
    </div>
    <div class="connection-updated">Updated ${escapeHtml(importedAt)}</div>
  </section>

  <section class="quick-actions" aria-label="Other generators">
    <button class="secondary compact" id="classicJson">{} Generate from JSON value</button>
  </section>

  ${runnerSettingsHtml(this.readRunnerBaseUrl(connection), this.hasSavedBearerToken)}

  ${settingsHtml}

  <section class="browser">
    <div class="browser-heading">
      <div><strong>OpenAPI Explorer</strong><div class="muted tiny">Browse, search and inspect without generating anything.</div></div>
    </div>
    <input id="search" class="search" type="search" placeholder="Search API, path, model, field, response…" autocomplete="off">
    <div class="tabs" role="tablist" aria-label="OpenAPI workspace">
      <button class="tab active" id="tab-apis" role="tab" aria-selected="true" aria-controls="apis" data-tab="apis">APIs <span class="count">${data.operations.length}</span></button>
      <button class="tab" id="tab-models" role="tab" aria-selected="false" aria-controls="models" tabindex="-1" data-tab="models">Models <span class="count">${data.schemas.length}</span></button>
      <button class="tab" id="tab-inspector" role="tab" aria-selected="false" aria-controls="inspector" tabindex="-1" data-tab="inspector">Inspector</button>
      <button class="tab" id="tab-history" role="tab" aria-selected="false" aria-controls="history" tabindex="-1" data-tab="history">History <span class="count" id="historyCount">${historyItems.length}</span></button>
    </div>

    <div id="apis" class="tab-panel active" role="tabpanel" aria-labelledby="tab-apis">
      <div class="filters">
        <select id="methodFilter" class="filter-select" aria-label="Filter by HTTP method"><option value="">All methods</option>${methodOptions}</select>
        <select id="tagFilter" class="filter-select" aria-label="Filter by tag"><option value="">All tags</option>${tagOptions}</select>
      </div>
      <label class="favorites-filter"><input id="favoritesOnly" type="checkbox"> ★ Favorites only</label>
      <div class="list-actions api-list-actions" aria-label="API selection actions">
        <span class="muted tiny" id="apiVisibleCount" aria-live="polite"></span>
        <span class="grow"></span>
        <button class="link-button" id="resetFilters" type="button">Reset filters</button>
        <button class="link-button" id="selectVisible" type="button">Select visible</button>
        <button class="link-button" id="clearSelection" type="button"${selected.size === 0 ? ' disabled' : ''}>Clear selection</button>
      </div>
      <div id="apiList" class="list">${operationHtml}</div>
      <div id="apiEmptyState" class="muted empty-list filter-empty" role="status" hidden>
        <strong>${data.operations.length === 0 ? 'No API operations found.' : 'No APIs match these filters.'}</strong>
        <span>${data.operations.length === 0 ? 'The connected document does not contain any operations.' : 'Try another search, method or tag, or reset the filters.'}</span>
      </div>
    </div>

    <div id="models" class="tab-panel" role="tabpanel" aria-labelledby="tab-models">
      <div class="list-actions"><span class="muted tiny" id="modelVisibleCount" aria-live="polite"></span></div>
      <div id="modelList" class="list model-list">${schemaHtml}</div>
      <div id="modelEmptyState" class="muted empty-list filter-empty" role="status" hidden>
        <strong>${data.schemas.length === 0 ? 'No models found.' : 'No models match this search.'}</strong>
        <span>${data.schemas.length === 0 ? 'The connected document does not define reusable schemas.' : 'Try a different search term.'}</span>
      </div>
    </div>

    <div id="inspector" class="tab-panel" role="tabpanel" aria-labelledby="tab-inspector">
      <div id="inspectorEmpty" class="inspector-empty">
        <div class="brand-mark small-mark">◇</div>
        <strong>Inspect an API or Model</strong>
        <p class="muted">Click any API or model to see parameters, request/response schemas, fields and relationships.</p>
      </div>
      <div id="inspectorContent"></div>
    </div>

    <div id="history" class="tab-panel" role="tabpanel" aria-labelledby="tab-history">
      <div class="history-help muted tiny">Load puts the request values back into Try API without sending. Run again sends the request immediately. Tokens are never stored in history.</div>
      <div class="list-actions"><span class="muted tiny">Recent API Runner requests</span><span class="grow"></span><button class="link-button" id="clearHistory">Clear history</button></div>
      <div id="historyList" class="history-list"></div>
    </div>
  </section>

  <div class="spacer"></div>
  <footer class="generate-bar">
    <div class="generate-status" aria-live="polite"><strong id="selectedCount">${selected.size}</strong><span id="selectedLabel">${selected.size === 0 ? 'Select APIs to generate' : selected.size === 1 ? 'API selected' : 'APIs selected'}</span></div>
    <button class="primary" id="generate"${selected.size === 0 ? ' disabled' : ''}>Generate Feature</button>
  </footer>
</main>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const explorerData = ${explorerData};
let favoriteKeys = new Set(${favoritesData});
let historyItems = ${historyData};
let savedRequests = ${savedRequestsData};
let pendingSavedRequestName = '';
let pendingDeletedRequestId = '';
${settingsScript()}
${runnerSettingsScript()}
const search = document.getElementById('search');
const methodFilter = document.getElementById('methodFilter');
const tagFilter = document.getElementById('tagFilter');
const favoritesOnly = document.getElementById('favoritesOnly');
const checks = () => Array.from(document.querySelectorAll('.api-check'));
const selectedKeys = () => checks().filter(item => item.checked).map(item => item.value);
const operationByKey = new Map(explorerData.operations.map(item => [item.key, item]));
const schemaByName = new Map(explorerData.schemas.map(item => [item.name, item]));
const persisted = vscode.getState() || {};
let activeTab = ['apis', 'models', 'inspector', 'history'].includes(persisted.activeTab) ? persisted.activeTab : 'apis';
let inspectorTarget = persisted.inspectorTarget || null;
let hasAttemptedExecution = false;

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

function copyButton(value, label) {
  if (!value) return '';
  return '<button class="secondary compact copy-action" type="button" data-copy="' + esc(value) + '">' + esc(label) + '</button>';
}

function schemaButton(name) {
  return '<button class="relation-chip schema-link" type="button" data-schema-name="' + esc(name) + '">' + esc(name) + '</button>';
}

function operationButton(operation) {
  return '<button class="related-operation operation-link" type="button" data-operation-key="' + esc(operation.key) + '">' +
    '<span class="method method-' + esc(operation.method.toLowerCase()) + '">' + esc(operation.method) + '</span>' +
    '<span class="mono related-path">' + esc(operation.path) + '</span>' +
    (operation.summary ? '<span class="muted related-summary">' + esc(operation.summary) + '</span>' : '') + '</button>';
}

function section(title, content, emptyText, options = {}) {
  const count = Number.isFinite(options.count)
    ? '<span class="section-count">' + esc(options.count) + '</span>'
    : '';
  const open = options.open === false ? '' : ' open';
  const body = content || '<div class="muted empty-section">' + esc(emptyText || 'None') + '</div>';
  return '<details class="inspect-section"' + open + '><summary><span>' + esc(title) + '</span>' + count + '</summary>' +
    '<div class="inspect-section-content">' + body + '</div></details>';
}

function activateTab(name, persist = true) {
  activeTab = name;
  document.querySelectorAll('.tab').forEach(item => {
    const active = item.dataset.tab === name;
    item.classList.toggle('active', active);
    item.setAttribute('aria-selected', String(active));
    item.tabIndex = active ? 0 : -1;
  });
  document.querySelectorAll('.tab-panel').forEach(item => item.classList.toggle('active', item.id === name));
  if (persist) saveViewState();
  applyFilter();
}

function saveViewState() {
  vscode.setState({
    ...(vscode.getState() || {}),
    activeTab,
    inspectorTarget,
    search: search.value,
    method: methodFilter.value,
    tag: tagFilter.value,
    favoritesOnly: Boolean(favoritesOnly?.checked),
    runnerSettingsOpen: Boolean(document.getElementById('runnerSettings')?.open),
    generatorSettingsOpen: Boolean(document.getElementById('generatorSettings')?.open),
  });
}

function sendSelection() {
  const keys = selectedKeys();
  sortApiListBySelection();
  document.getElementById('selectedCount').textContent = String(keys.length);
  document.getElementById('selectedLabel').textContent = keys.length === 0
    ? 'Select APIs to generate'
    : keys.length === 1 ? 'API selected' : 'APIs selected';
  document.getElementById('generate').disabled = keys.length === 0;
  updateSelectionControls();
  vscode.postMessage({type:'selectionChanged', keys});
}

function updateSelectionControls() {
  const rows = Array.from(document.querySelectorAll('#apiList .operation'));
  const visibleRows = rows.filter(row => !row.classList.contains('filtered-out'));
  const selectedRows = rows.filter(row => Boolean(row.querySelector('.api-check')?.checked));
  const visibleSelected = visibleRows.filter(row => Boolean(row.querySelector('.api-check')?.checked)).length;
  const visibleCount = document.getElementById('apiVisibleCount');
  if (visibleCount) {
    visibleCount.textContent = 'Showing ' + visibleRows.length + ' of ' + rows.length + ' · ' + selectedRows.length + ' selected';
    visibleCount.title = visibleSelected + ' visible APIs selected; ' + (selectedRows.length - visibleSelected) + ' selected APIs hidden by filters.';
  }
  const selectVisibleButton = document.getElementById('selectVisible');
  const clearSelectionButton = document.getElementById('clearSelection');
  const resetFiltersButton = document.getElementById('resetFilters');
  if (selectVisibleButton) {
    selectVisibleButton.textContent = visibleRows.length ? 'Select visible (' + visibleRows.length + ')' : 'Select visible';
    selectVisibleButton.disabled = visibleRows.length === 0 || visibleSelected === visibleRows.length;
  }
  if (clearSelectionButton) clearSelectionButton.disabled = selectedRows.length === 0;
  if (resetFiltersButton) {
    resetFiltersButton.disabled = !(search.value.trim() || methodFilter.value || tagFilter.value || favoritesOnly?.checked);
  }
  rows.forEach(row => row.classList.toggle('is-selected', Boolean(row.querySelector('.api-check')?.checked)));
}

function sortApiListBySelection() {
  const list = document.getElementById('apiList');
  if (!list) return;
  const rows = Array.from(list.querySelectorAll('.operation'));
  rows.sort((left, right) => {
    const leftSelected = Boolean(left.querySelector('.api-check')?.checked);
    const rightSelected = Boolean(right.querySelector('.api-check')?.checked);
    return Number(rightSelected) - Number(leftSelected)
      || Number(left.dataset.order || 0) - Number(right.dataset.order || 0);
  });
  rows.forEach(row => list.appendChild(row));
}

function collectRunnerSnapshot(key) {
  return {
    operationKey:key,
    baseUrl:document.getElementById('runnerBaseUrl')?.value || '',
    parameters:Array.from(document.querySelectorAll('#inspectorContent .try-param')).map(input => ({
      name:input.dataset.name || '', location:input.dataset.location || '', value:input.value || '',
    })),
    bodyText:document.getElementById('tryBody')?.value || '',
    contentType:document.getElementById('tryContentType')?.value || '',
    useToken:Boolean(document.getElementById('tryUseToken')?.checked),
    token:document.getElementById('runnerToken')?.value || '',
  };
}

function applyRunnerSnapshot(snapshot) {
  if (!snapshot) return;
  if (snapshot.baseUrl) document.getElementById('runnerBaseUrl').value = snapshot.baseUrl;
  const values = new Map((snapshot.parameters || []).map(item => [String(item.location) + ':' + String(item.name), String(item.value || '')]));
  document.querySelectorAll('#inspectorContent .try-param').forEach(input => {
    input.value = values.get((input.dataset.location || '') + ':' + (input.dataset.name || '')) || '';
  });
  const body = document.getElementById('tryBody'); if (body) body.value = snapshot.bodyText || '';
  const contentType = document.getElementById('tryContentType');
  if (contentType && Array.from(contentType.options).some(option => option.value === snapshot.contentType)) contentType.value = snapshot.contentType;
  const useToken = document.getElementById('tryUseToken'); if (useToken) useToken.checked = Boolean(snapshot.useToken);
}

function executeSnapshot(key, snapshot) {
  hasAttemptedExecution = true;
  const operation = operationByKey.get(key);
  if (operation) {
    const validation = validateRunnerForm(operation);
    showTryApiValidation(validation);
    if (validation.issues.length) {
      validation.firstInvalid?.focus();
      return;
    }
  }
  const button = document.getElementById('executeApi');
  const progress = document.getElementById('tryApiProgress');
  if (button) {
    button.disabled = true;
    button.textContent = 'Executing…';
    button.setAttribute('aria-busy', 'true');
  }
  if (progress) progress.textContent = 'Waiting for response…';
  const result = document.getElementById('tryApiResult'); if (result) result.innerHTML = '';
  vscode.postMessage({type:'executeApi', ...snapshot, operationKey:key});
}

function updateFavoriteUi() {
  document.querySelectorAll('.favorite-action').forEach(button => {
    const active = favoriteKeys.has(button.dataset.operationKey || '');
    button.textContent = active ? '★' : '☆';
    button.classList.toggle('is-favorite', active);
    button.setAttribute('aria-label', active ? 'Remove from favorites' : 'Add to favorites');
  });
  const inspectorFavorite = document.getElementById('inspectorFavorite');
  if (inspectorFavorite && inspectorTarget?.kind === 'api') {
    const active = favoriteKeys.has(inspectorTarget.id);
    inspectorFavorite.textContent = active ? '★ Favorite' : '☆ Favorite';
    inspectorFavorite.classList.toggle('is-favorite', active);
  }
  applyFilter();
}

function renderSavedRequestControls(key, preferredId) {
  const select = document.getElementById('savedRequestSelect');
  if (!select) return;
  const current = savedRequests.filter(item => item.operationKey === key);
  const previousId = select.value;
  select.innerHTML = '<option value="">Choose a saved preset…</option>' + current.map(item => '<option value="' + esc(item.id) + '">' + esc(item.name) + '</option>').join('');
  const wantedId = preferredId || previousId;
  if (wantedId && current.some(item => item.id === wantedId)) select.value = wantedId;
  const hasSelected = Boolean(select.value);
  const load = document.getElementById('loadSavedRequest');
  const remove = document.getElementById('deleteSavedRequest');
  const count = document.getElementById('savedRequestCount');
  const empty = document.getElementById('savedRequestEmpty');
  if (load) load.disabled = !hasSelected;
  if (remove) remove.disabled = !hasSelected;
  if (count) count.textContent = current.length + (current.length === 1 ? ' preset' : ' presets');
  if (empty) {
    empty.textContent = current.length
      ? 'Choose a preset above to load or delete it.'
      : 'No presets saved for this API yet. Enter a name below and choose Save preset.';
    empty.style.display = current.length && hasSelected ? 'none' : 'block';
  }
}

function showRunnerNotice(message, kind = 'info') {
  const notice = document.getElementById('savedRequestNotice');
  if (!notice) return;
  notice.textContent = message;
  notice.className = 'runner-notice ' + (kind === 'error' ? 'runner-notice-error' : 'runner-notice-info');
  notice.hidden = !message;
}

function renderHistory() {
  const target = document.getElementById('historyList');
  const count = document.getElementById('historyCount');
  if (count) count.textContent = String(historyItems.length);
  if (!target) return;
  if (!historyItems.length) {
    target.innerHTML = '<div class="history-empty"><strong>No requests yet</strong><div class="muted tiny">Open an API, choose Try API and execute a request. Your recent runs will appear here.</div></div>';
    return;
  }
  target.innerHTML = historyItems.map(item => {
    const status = item.error ? '<span class="status-code status-bad">ERR</span>'
      : '<span class="status-code ' + (item.ok ? 'status-ok' : 'status-bad') + '">' + esc(item.status ?? '') + '</span>';
    const validation = item.validationStatus === 'match' ? '<span class="validation-mini validation-ok">✓ schema</span>'
      : item.validationStatus === 'mismatch' ? '<span class="validation-mini validation-bad">⚠ schema</span>' : '';
    const response = item.responseText ? '<details><summary>Response preview</summary><pre class="response-preview history-response">' + esc(item.responseText) + '</pre></details>' : '';
    return '<div class="history-item" data-history-id="' + esc(item.id) + '">' +
      '<div class="history-head">' + status + '<span class="method method-' + esc(String(item.method || '').toLowerCase()) + '">' + esc(item.method || '') + '</span><span class="mono history-path">' + esc(item.path || item.operationKey) + '</span></div>' +
      '<div class="muted tiny">' + esc(new Date(item.executedAt).toLocaleString()) + (item.durationMs !== undefined ? ' · ' + esc(item.durationMs) + ' ms' : '') + ' ' + validation + '</div>' +
      (item.error ? '<div class="runner-error">' + esc(item.error) + '</div>' : '') + response +
      '<div class="history-actions"><button class="secondary compact history-load" title="Load values into Try API without sending a request" type="button" data-history-id="' + esc(item.id) + '">↧ Load into Try API</button><button class="primary compact history-run" title="Send this request again now" type="button" data-history-id="' + esc(item.id) + '">↻ Run again</button></div></div>';
  }).join('');
  document.querySelectorAll('.history-load').forEach(button => button.addEventListener('click', () => loadHistory(button.dataset.historyId, false)));
  document.querySelectorAll('.history-run').forEach(button => button.addEventListener('click', () => loadHistory(button.dataset.historyId, true)));
}

function loadHistory(id, run) {
  const item = historyItems.find(entry => entry.id === id);
  if (!item || !operationByKey.has(item.operationKey)) return;
  showOperation(item.operationKey);
  applyRunnerSnapshot(item);
  showRunnerNotice(run ? 'Re-running this request…' : 'Loaded into Try API. Review the values, then choose Execute request.', 'info');
  if (run) executeSnapshot(item.operationKey, {...item, token:document.getElementById('runnerToken')?.value || ''});
}

function applyFilter() {
  const query = search.value.trim().toLowerCase();
  const method = methodFilter.value;
  const tag = tagFilter.value;
  let visibleApis = 0;
  document.querySelectorAll('#apiList .operation').forEach(item => {
    const tags = (item.dataset.tags || '').split('|').filter(Boolean);
    const matches = (!query || (item.dataset.search || '').includes(query))
      && (!method || item.dataset.method === method)
      && (!tag || tags.includes(tag))
      && (!favoritesOnly?.checked || favoriteKeys.has(item.dataset.key || ''));
    item.classList.toggle('filtered-out', !matches);
    if (matches) visibleApis += 1;
  });
  let visibleModels = 0;
  document.querySelectorAll('#modelList .schema-row').forEach(item => {
    const matches = !query || (item.dataset.search || '').includes(query);
    item.classList.toggle('filtered-out', !matches);
    if (matches) visibleModels += 1;
  });
  const apiEmptyState = document.getElementById('apiEmptyState');
  const modelEmptyState = document.getElementById('modelEmptyState');
  if (apiEmptyState) apiEmptyState.hidden = visibleApis > 0;
  if (modelEmptyState) modelEmptyState.hidden = visibleModels > 0;
  const modelRows = document.querySelectorAll('#modelList .schema-row');
  document.getElementById('modelVisibleCount').textContent = 'Showing ' + visibleModels + ' of ' + modelRows.length;
  updateSelectionControls();
  saveViewState();
}

function showOperation(key) {
  const operation = operationByKey.get(key);
  if (!operation) return;
  inspectorTarget = {kind:'api', id:key};
  hasAttemptedExecution = false;
  const parameterRows = operation.parameters.map(parameter =>
    '<div class="detail-row"><div class="detail-primary"><span class="mono">' + esc(parameter.name) + '</span> <span class="location-badge">' + esc(parameter.location) + '</span>' +
    (parameter.required ? ' <span class="required">required</span>' : '') + '</div>' +
    '<div class="field-type">' + esc(parameter.type) + '</div>' +
    (parameter.description ? '<div class="detail-description">' + esc(parameter.description) + '</div>' : '') + '</div>'
  ).join('');
  const body = operation.requestBody
    ? '<div class="detail-row"><div class="detail-primary"><strong>' + esc(operation.requestBody.type) + '</strong>' + (operation.requestBody.required ? ' <span class="required">required</span>' : '') + '</div>' +
      (operation.requestBody.contentTypes.length ? '<div class="muted tiny">' + esc(operation.requestBody.contentTypes.join(', ')) + '</div>' : '') +
      (operation.requestBody.schemaNames.length ? '<div class="relations">' + operation.requestBody.schemaNames.map(schemaButton).join('') + '</div>' : '') + '</div>'
    : '';
  const responses = operation.responses.map(response => {
    const statusClass = /^2/.test(response.status) ? 'response-success'
      : /^4/.test(response.status) ? 'response-client-error'
        : /^5/.test(response.status) ? 'response-server-error' : '';
    const responseExamples = (response.examples || []).map(example => {
      const sourceLabel = example.source === 'documented' ? 'From OpenAPI' : 'Generated from schema';
      const exampleName = example.name ? '<strong>' + esc(example.name) + '</strong>' : '';
      return '<details class="response-example"><summary><span>Preview response</span><span class="muted tiny">' + esc(example.contentType) + ' · ' + esc(sourceLabel) + '</span></summary>' +
        (example.summary ? '<div class="muted tiny response-example-summary">' + esc(example.summary) + '</div>' : '') +
        '<div class="response-example-actions">' + exampleName + '<button class="secondary compact copy-action" type="button" data-copy="' + esc(example.value) + '">Copy example</button></div>' +
        '<pre class="response-preview">' + esc(example.value) + '</pre>' +
        (example.source === 'generated' ? '<div class="muted tiny">Illustrative sample only; this is not a live server response.</div>' : '') + '</details>';
    }).join('');
    const noExample = response.type !== 'no body' && !(response.examples || []).length
      ? '<div class="muted tiny response-example-empty">No example is documented and a preview could not be generated from this response schema.</div>'
      : '';
    return '<div class="response-row"><div class="response-head"><span class="status-code ' + statusClass + '">' + esc(response.status) + '</span><span>' + esc(response.type) + '</span></div>' +
      (response.description ? '<div class="muted tiny">' + esc(response.description) + '</div>' : '') +
      (response.contentTypes.length ? '<div class="muted tiny">' + esc(response.contentTypes.join(', ')) + '</div>' : '') +
      (response.schemaNames.length ? '<div class="relations">' + response.schemaNames.map(schemaButton).join('') + '</div>' : '') +
      responseExamples + noExample + '</div>';
  }).join('');
  const schemas = operation.schemaNames.map(schemaButton).join('');
  const tags = operation.tags.map(tag => '<span class="chip">' + esc(tag) + '</span>').join('');
  const checkbox = checks().find(item => item.value === key);
  const selected = Boolean(checkbox && checkbox.checked);
  const tryParameterRows = operation.parameters.map(parameter =>
    '<label class="try-field"><span class="try-field-label"><span class="mono">' + esc(parameter.name) + '</span> <span class="location-badge">' + esc(parameter.location) + '</span>' +
    (parameter.required ? ' <span class="required">required</span>' : '') + '</span>' +
    '<input type="text" class="setting-input try-param" data-name="' + esc(parameter.name) + '" data-location="' + esc(parameter.location) + '" value="' + esc(parameter.example || '') + '" placeholder="' + esc(parameter.type) + '" aria-label="' + esc(parameter.name + ' ' + parameter.location + ' parameter') + '"' + (parameter.required ? ' aria-required="true"' : '') + '></label>'
  ).join('');
  const bodyContentTypes = operation.requestBody?.contentTypes?.length ? operation.requestBody.contentTypes : ['application/json'];
  const initialBody = operation.requestBody?.example || operation.requestBody?.generatedExample || '{}';
  const generatedBody = operation.requestBody?.generatedExample || initialBody;
  const bodyEditor = operation.requestBody
    ? '<label class="try-field"><span class="try-field-label">Request body' + (operation.requestBody.required ? ' <span class="required">required</span>' : '') + '</span>' +
      '<select id="tryContentType" class="filter-select" aria-label="Request content type">' + bodyContentTypes.map(type => '<option value="' + esc(type) + '">' + esc(type) + '</option>').join('') + '</select>' +
      '<textarea id="tryBody" class="setting-input mono try-body" spellcheck="false" aria-label="Request body" aria-describedby="tryBodyHint" placeholder="Request body"' + (operation.requestBody.required ? ' aria-required="true"' : '') + '>' + esc(initialBody) + '</textarea>' +
      '<div id="tryBodyHint" class="muted tiny">' + (operation.requestBody.required ? 'A request body is required by this API.' : 'Request body is optional.') + '</div>' +
      '<div class="inline-actions"><button class="secondary compact" id="generateSampleBody" type="button">Generate sample</button><button class="link-button" id="resetBody" type="button">Reset body</button></div></label>'
    : '';
  const noInputMessage = operation.parameters.length === 0 && !operation.requestBody
    ? '<div class="runner-empty-note">This endpoint has no parameters or request body. You can execute it directly.</div>'
    : (!operation.parameters.length ? '<div class="runner-empty-note">No path, query or header parameters are defined for this endpoint.</div>' : '');
  const tryApi = '<section id="tryApiSection" class="inspect-section try-api-section" tabindex="-1" aria-labelledby="tryApiTitle">' +
    '<div class="try-api-heading"><div><h4 id="tryApiTitle">Try API</h4><div class="muted tiny">Configure this request and execute it against the selected API.</div></div><span class="runner-live-pill">LIVE REQUEST</span></div>' +
    '<div class="try-api">' +
    '<div class="muted tiny">Requests run from the VS Code extension host, so browser CORS does not apply.</div>' +
    (operation.requiresAuth ? '<div class="runner-auth-hint">This operation declares OpenAPI security. Attach a Bearer token if your server requires it.</div>' : '') +
    '<div class="saved-request-card"><div class="runner-subhead"><strong>Saved requests</strong><span id="savedRequestCount" class="muted tiny"></span></div>' +
    '<div class="saved-request-bar saved-request-select-row"><select id="savedRequestSelect" class="filter-select" aria-label="Saved request presets"><option value="">Choose a saved preset…</option></select><button class="secondary compact" id="loadSavedRequest" type="button" disabled>Load into form</button></div>' +
    '<div class="saved-request-actions"><span id="savedRequestEmpty" class="muted tiny">No presets saved for this API yet. Enter a name below and choose Save preset.</span><button class="link-button" id="deleteSavedRequest" type="button" disabled>Delete selected</button></div>' +
    '<div class="saved-request-bar saved-request-save-row"><input id="savedRequestName" class="setting-input" placeholder="Preset name (e.g. Admin role)" aria-label="Preset name"><button class="secondary compact" id="saveCurrentRequest" type="button">Save preset</button></div>' +
    '<div id="savedRequestNotice" class="runner-notice" role="status" hidden></div></div>' +
    noInputMessage + (tryParameterRows || '') + bodyEditor +
    '<div class="runner-token-row"><label class="check-line"><input id="tryUseToken" type="checkbox" ' + (document.body.dataset.hasRunnerToken === 'true' ? 'checked' : '') + '> Attach Bearer token</label><button class="link-button" id="manageRunnerToken" type="button">Manage token</button></div>' +
    '<div class="muted tiny runner-token-help">' + (document.body.dataset.hasRunnerToken === 'true' ? 'Uses the token saved securely in API Runner settings above.' : 'No token saved. Add one in API Runner settings above, or leave this unchecked for public endpoints.') + '</div>' +
    '<div id="tryApiValidation" class="runner-validation" role="alert" aria-live="assertive" hidden></div>' +
    '<div class="try-actions"><button class="primary compact execute-request-button" id="executeApi" type="button">Execute request</button><button class="secondary compact" id="copyCurl" type="button">Copy cURL</button><span id="tryApiProgress" class="muted tiny" role="status" aria-live="polite"></span></div>' +
    '<div id="tryApiResult" aria-live="polite"></div></div></section>';

  document.getElementById('inspectorEmpty').style.display = 'none';
  document.getElementById('inspectorContent').innerHTML =
    '<div class="inspect-header"><div><div class="operation-title"><span class="method method-' + esc(operation.method.toLowerCase()) + '">' + esc(operation.method) + '</span><span class="mono inspect-path">' + esc(operation.path) + '</span></div>' +
    (operation.summary ? '<h3>' + esc(operation.summary) + '</h3>' : '') + '</div></div>' +
    (operation.description ? '<p class="inspect-description">' + esc(operation.description) + '</p>' : '') +
    '<div class="inspect-actions">' + copyButton(operation.path, 'Copy path') + copyButton(operation.operationId, 'Copy operationId') +
    '<button class="secondary compact' + (favoriteKeys.has(key) ? ' is-favorite' : '') + '" id="inspectorFavorite" type="button">' + (favoriteKeys.has(key) ? '★ Favorite' : '☆ Favorite') + '</button>' +
    '<button class="secondary compact" id="toggleInspectorSelection" type="button">' + (selected ? 'Remove from generation' : 'Select for generation') + '</button>' +
    '<button class="primary compact" id="jumpToTryApi" type="button">Try API</button></div>' +
    (operation.operationId ? '<div class="metadata-line"><span class="muted">operationId</span><span class="mono">' + esc(operation.operationId) + '</span></div>' : '') +
    (tags ? '<div class="chips inspect-chips">' + tags + '</div>' : '') +
    section('Parameters', parameterRows, 'No path/query/header parameters', {count:operation.parameters.length, open:true}) +
    section('Request body', body, 'No request body', {count:operation.requestBody ? 1 : 0, open:true}) +
    section('Responses', responses, 'No documented responses', {count:operation.responses.length, open:true}) +
    section('Related models', schemas, 'No referenced models', {count:operation.schemaNames.length, open:false}) +
    tryApi;

  document.getElementById('toggleInspectorSelection').addEventListener('click', () => {
    const target = checks().find(item => item.value === key);
    if (!target) return;
    target.checked = !target.checked;
    sendSelection();
    showOperation(key);
  });
  document.getElementById('inspectorFavorite').addEventListener('click', () => {
    vscode.postMessage({type:'toggleFavorite', operationKey:key, favorite:!favoriteKeys.has(key)});
  });
  document.getElementById('jumpToTryApi').addEventListener('click', () => {
    const panel = document.getElementById('tryApiSection');
    panel?.scrollIntoView({behavior:'smooth', block:'start'});
    panel?.focus({preventScroll:true});
  });
  document.getElementById('manageRunnerToken').addEventListener('click', () => {
    const tokenInput = document.getElementById('runnerToken');
    tokenInput?.scrollIntoView({behavior:'smooth', block:'center'});
    tokenInput?.focus();
  });
  document.getElementById('executeApi').addEventListener('click', () => executeSnapshot(key, collectRunnerSnapshot(key)));
  document.getElementById('copyCurl').addEventListener('click', () => vscode.postMessage({type:'copyCurl', ...collectRunnerSnapshot(key)}));
  document.getElementById('savedRequestSelect').addEventListener('change', event => {
    const hasSelected = Boolean(event.target.value);
    document.getElementById('loadSavedRequest').disabled = !hasSelected;
    document.getElementById('deleteSavedRequest').disabled = !hasSelected;
    const empty = document.getElementById('savedRequestEmpty');
    if (empty) empty.style.display = hasSelected ? 'none' : 'block';
  });
  document.getElementById('loadSavedRequest').addEventListener('click', () => {
    const id = document.getElementById('savedRequestSelect').value;
    const saved = savedRequests.find(item => item.id === id);
    if (saved) {
      applyRunnerSnapshot(saved);
      if (hasAttemptedExecution) showTryApiValidation(validateRunnerForm(operation));
      showRunnerNotice('Loaded “' + saved.name + '” into the form. Choose Execute request when ready.');
    }
  });
  document.getElementById('deleteSavedRequest').addEventListener('click', () => {
    const id = document.getElementById('savedRequestSelect').value;
    if (id) { pendingDeletedRequestId = id; vscode.postMessage({type:'deleteSavedRequest', id}); }
  });
  document.getElementById('saveCurrentRequest').addEventListener('click', () => {
    const name = document.getElementById('savedRequestName').value.trim();
    if (!name) { showRunnerNotice('Enter a preset name before saving.', 'error'); document.getElementById('savedRequestName').focus(); return; }
    pendingSavedRequestName = name;
    showRunnerNotice('Saving preset…');
    vscode.postMessage({type:'saveRequest', name, ...collectRunnerSnapshot(key)});
  });
  if (document.getElementById('generateSampleBody')) document.getElementById('generateSampleBody').addEventListener('click', () => {
    document.getElementById('tryBody').value = generatedBody;
    if (hasAttemptedExecution) showTryApiValidation(validateRunnerForm(operation));
  });
  if (document.getElementById('resetBody')) document.getElementById('resetBody').addEventListener('click', () => {
    document.getElementById('tryBody').value = initialBody;
    if (hasAttemptedExecution) showTryApiValidation(validateRunnerForm(operation));
  });
  document.querySelectorAll('#inspectorContent .try-param').forEach(input => input.addEventListener('input', () => {
    if (hasAttemptedExecution) showTryApiValidation(validateRunnerForm(operation));
  }));
  const bodyInput = document.getElementById('tryBody');
  if (bodyInput) bodyInput.addEventListener('input', () => {
    if (hasAttemptedExecution) showTryApiValidation(validateRunnerForm(operation));
  });
  const contentTypeInput = document.getElementById('tryContentType');
  if (contentTypeInput) contentTypeInput.addEventListener('change', () => {
    if (hasAttemptedExecution) showTryApiValidation(validateRunnerForm(operation));
  });
  renderSavedRequestControls(key);
  wireInspectorActions();
  activateTab('inspector');
}

function validateRunnerForm(operation) {
  const issues = [];
  let firstInvalid = null;
  document.querySelectorAll('#inspectorContent .try-param').forEach(input => {
    const parameter = operation.parameters.find(item => item.name === input.dataset.name && item.location === input.dataset.location);
    const invalid = Boolean(parameter?.required && !input.value.trim());
    input.setAttribute('aria-invalid', String(invalid));
    if (invalid) {
      issues.push(parameter.name + ' (' + parameter.location + ') is required.');
      firstInvalid ||= input;
    }
  });
  const bodyInput = document.getElementById('tryBody');
  if (bodyInput) {
    const bodyText = bodyInput.value.trim();
    const missingRequiredBody = Boolean(operation.requestBody?.required && !bodyText);
    bodyInput.setAttribute('aria-invalid', String(missingRequiredBody));
    if (missingRequiredBody) {
      issues.push('Request body is required.');
      firstInvalid ||= bodyInput;
    } else if (bodyText && /json/i.test(document.getElementById('tryContentType')?.value || 'application/json')) {
      try {
        JSON.parse(bodyText);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        issues.push('Request body must be valid JSON: ' + message);
        bodyInput.setAttribute('aria-invalid', 'true');
        firstInvalid ||= bodyInput;
      }
    }
  }
  return {issues, firstInvalid};
}

function showTryApiValidation(validation) {
  const target = document.getElementById('tryApiValidation');
  if (!target) return;
  if (!validation.issues.length) {
    target.hidden = true;
    target.innerHTML = '';
    return;
  }
  target.hidden = false;
  target.innerHTML = '<strong>Check the request before executing:</strong><ul>' +
    validation.issues.map(issue => '<li>' + esc(issue) + '</li>').join('') + '</ul>';
}

function showSchema(name) {
  const schema = schemaByName.get(name);
  if (!schema) return;
  inspectorTarget = {kind:'model', id:name};
  const fields = schema.properties.map(property =>
    '<div class="field-card"><div class="field-card-head"><span class="mono field-name">' + esc(property.name) + '</span><span class="field-type">' + esc(property.type) + (property.required ? ' · required' : '') + '</span></div>' +
    (property.description ? '<div class="muted field-description">' + esc(property.description) + '</div>' : '') + '</div>'
  ).join('');
  const enumValues = schema.enumValues.length
    ? '<div class="enum-values">' + schema.enumValues.map(value => '<code>' + esc(value) + '</code>').join('') + '</div>'
    : '';
  const references = schema.referencedSchemas.map(schemaButton).join('');
  const referencedBy = schema.referencedBySchemas.map(schemaButton).join('');
  const usedBy = schema.usedByOperations.map(operationButton).join('');

  document.getElementById('inspectorEmpty').style.display = 'none';
  document.getElementById('inspectorContent').innerHTML =
    '<div class="inspect-header"><div><div class="eyebrow">MODEL</div><h3 class="mono model-title">' + esc(schema.name) + '</h3><div class="muted">' + esc(schema.type) + ' · ' + schema.properties.length + ' fields</div></div></div>' +
    (schema.description ? '<p class="inspect-description">' + esc(schema.description) + '</p>' : '') +
    '<div class="inspect-actions">' + copyButton(schema.name, 'Copy model name') + '</div>' +
    (enumValues ? section('Enum values', enumValues, '', {count:schema.enumValues.length}) : '') +
    section('Fields', fields, 'No direct fields', {count:schema.properties.length}) +
    section('References models', references, 'No model references', {count:schema.referencedSchemas.length, open:false}) +
    section('Referenced by models', referencedBy, 'No models reference this model', {count:schema.referencedBySchemas.length, open:false}) +
    section('Used by APIs', usedBy, 'No API operation references this model', {count:schema.usedByOperations.length, open:false});
  wireInspectorActions();
  activateTab('inspector');
}

function wireInspectorActions() {
  document.querySelectorAll('#inspectorContent .copy-action').forEach(button => button.addEventListener('click', () => {
    vscode.postMessage({type:'copyText', text:button.dataset.copy || ''});
  }));
  document.querySelectorAll('#inspectorContent .schema-link').forEach(button => button.addEventListener('click', () => showSchema(button.dataset.schemaName)));
  document.querySelectorAll('#inspectorContent .operation-link').forEach(button => button.addEventListener('click', () => showOperation(button.dataset.operationKey)));
}


function renderTryApiResult(message) {
  if (!inspectorTarget || inspectorTarget.kind !== 'api' || inspectorTarget.id !== message.operationKey) return;
  const target = document.getElementById('tryApiResult');
  const button = document.getElementById('executeApi');
  const progress = document.getElementById('tryApiProgress');
  if (button) { button.disabled = false; button.textContent = 'Execute request'; button.setAttribute('aria-busy', 'false'); }
  if (progress) progress.textContent = message.error ? 'Request failed.' : 'Response received.';
  if (!target) return;
  if (message.error) {
    target.innerHTML = '<div class="runner-result error-result" role="alert"><strong>Request failed</strong><div class="runner-error">' + esc(message.error) + '</div></div>'; 
    return;
  }
  const result = message.result;
  if (!result) return;
  const headers = Object.entries(result.headers || {}).map(([name, value]) => '<div class="metadata-line"><span class="mono muted">' + esc(name) + '</span><span class="mono">' + esc(value) + '</span></div>').join('');
  const validation = result.validation?.status === 'match'
    ? '<div class="validation-card validation-ok"><strong>✓ Response matches OpenAPI schema</strong>' + (result.validation.schemaType ? '<div class="muted tiny">' + esc(result.validation.schemaType) + '</div>' : '') + '</div>'
    : result.validation?.status === 'mismatch'
      ? '<div class="validation-card validation-bad"><strong>⚠ Response does not match OpenAPI schema</strong>' +
        (result.validation.issues || []).map(issue => '<div class="validation-issue"><span class="mono">' + esc(issue.path) + '</span><span>' + esc(issue.message) + '</span></div>').join('') +
        (result.validation.message ? '<div class="muted tiny">' + esc(result.validation.message) + '</div>' : '') + '</div>'
      : '<div class="validation-card validation-neutral"><strong>Schema validation unavailable</strong><div class="muted tiny">' + esc(result.validation?.message || 'No matching response schema.') + '</div></div>';
  const innerData = result.innerDataText !== undefined
    ? '<div class="inner-data-preview"><div class="runner-subhead"><strong>data</strong><button class="secondary compact copy-action" type="button" data-copy="' + esc(result.innerDataText) + '">Copy data</button></div><pre class="response-preview">' + esc(result.innerDataText) + '</pre></div>'
    : '';
  target.innerHTML = '<div class="runner-result">' +
    '<div class="runner-result-head"><span class="status-code ' + (result.ok ? 'status-ok' : 'status-bad') + '">' + esc(result.status) + '</span><strong>' + esc(result.statusText || '') + '</strong><span class="muted">' + esc(result.durationMs) + ' ms</span></div>' +
    '<div class="muted tiny mono break-all">' + esc(result.method + ' ' + result.requestUrl) + '</div>' +
    validation +
    '<div class="inspect-actions"><button class="secondary compact copy-action" type="button" data-copy="' + esc(result.bodyText || '') + '">Copy response</button></div>' +
    innerData +
    '<details class="raw-response" ' + (innerData ? '' : 'open') + '><summary>Full response</summary><pre class="response-preview">' + esc(result.bodyText || '(empty response)') + '</pre></details>' +
    '<details class="response-headers"><summary>Response headers</summary>' + (headers || '<div class="muted tiny">No headers</div>') + '</details>' +
    '</div>';
  wireInspectorActions();
  target.scrollIntoView({behavior:'smooth', block:'nearest'});
}
window.addEventListener('message', event => {
  const message = event.data || {};
  if (message.type === 'tryApiResult') renderTryApiResult(message);
  if (message.type === 'favoritesChanged') {
    favoriteKeys = new Set(message.keys || []);
    updateFavoriteUi();
  }
  if (message.type === 'runnerCollectionsChanged') {
    favoriteKeys = new Set(message.favorites || []);
    savedRequests = message.savedRequests || [];
    historyItems = message.history || [];
    updateFavoriteUi();
    renderHistory();
    if (inspectorTarget?.kind === 'api') {
      const key = inspectorTarget.id;
      const saved = pendingSavedRequestName
        ? savedRequests.find(item => item.operationKey === key && item.name.toLowerCase() === pendingSavedRequestName.toLowerCase())
        : undefined;
      renderSavedRequestControls(key, saved?.id);
      if (pendingSavedRequestName) {
        showRunnerNotice('Preset “' + pendingSavedRequestName + '” saved.');
        pendingSavedRequestName = '';
        const nameInput = document.getElementById('savedRequestName');
        if (nameInput) nameInput.value = '';
      } else if (pendingDeletedRequestId) {
        showRunnerNotice('Preset deleted.');
        pendingDeletedRequestId = '';
      }
    }
  }
});

checks().forEach(item => item.addEventListener('change', sendSelection));
document.querySelectorAll('.favorite-action').forEach(button => button.addEventListener('click', event => {
  event.stopPropagation();
  const key = button.dataset.operationKey || '';
  vscode.postMessage({type:'toggleFavorite', operationKey:key, favorite:!favoriteKeys.has(key)});
}));
document.querySelectorAll('.operation-open').forEach(button => button.addEventListener('click', () => showOperation(button.dataset.operationKey)));
document.querySelectorAll('.schema-row').forEach(button => button.addEventListener('click', () => showSchema(button.dataset.schemaName)));
search.addEventListener('input', applyFilter);
methodFilter.addEventListener('change', applyFilter);
tagFilter.addEventListener('change', applyFilter);
favoritesOnly?.addEventListener('change', applyFilter);

const tabButtons = Array.from(document.querySelectorAll('.tab'));
tabButtons.forEach((button, index) => {
  button.addEventListener('click', () => {
    activateTab(button.dataset.tab);
    if (button.dataset.tab !== 'inspector') search.focus();
  });
  button.addEventListener('keydown', event => {
    let nextIndex = index;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabButtons.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabButtons.length) % tabButtons.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabButtons.length - 1;
    else return;
    event.preventDefault();
    const nextTab = tabButtons[nextIndex];
    nextTab.focus();
    activateTab(nextTab.dataset.tab);
  });
});

document.getElementById('resetFilters').addEventListener('click', () => {
  search.value = '';
  methodFilter.value = '';
  tagFilter.value = '';
  if (favoritesOnly) favoritesOnly.checked = false;
  applyFilter();
});
document.getElementById('selectVisible').addEventListener('click', () => {
  document.querySelectorAll('#apiList .operation:not(.filtered-out) .api-check').forEach(item => item.checked = true);
  sendSelection();
});
document.getElementById('clearSelection').addEventListener('click', () => {
  checks().forEach(item => item.checked = false);
  sendSelection();
});
document.getElementById('generate').addEventListener('click', () => vscode.postMessage({type:'generateSelected', keys:selectedKeys()}));
document.getElementById('refresh').addEventListener('click', () => vscode.postMessage({type:'refresh'}));
document.getElementById('connect').addEventListener('click', () => vscode.postMessage({type:'connect'}));
document.getElementById('classicJson').addEventListener('click', () => vscode.postMessage({type:'classicJson'}));
document.getElementById('clearHistory').addEventListener('click', () => vscode.postMessage({type:'clearHistory'}));

if (typeof persisted.search === 'string') search.value = persisted.search;
if (typeof persisted.method === 'string' && Array.from(methodFilter.options).some(option => option.value === persisted.method)) methodFilter.value = persisted.method;
if (typeof persisted.tag === 'string' && Array.from(tagFilter.options).some(option => option.value === persisted.tag)) tagFilter.value = persisted.tag;
if (favoritesOnly && persisted.favoritesOnly === true) favoritesOnly.checked = true;
sortApiListBySelection();
applyFilter();
updateFavoriteUi();
renderHistory();
if (inspectorTarget?.kind === 'api' && operationByKey.has(inspectorTarget.id)) showOperation(inspectorTarget.id);
else if (inspectorTarget?.kind === 'model' && schemaByName.has(inspectorTarget.id)) showSchema(inspectorTarget.id);
else activateTab(activeTab, false);
</script>
</body>
</html>`;
  }

}


function runnerSettingsHtml(baseUrl: string, hasToken: boolean): string {
  return `<details id="runnerSettings" class="settings-card runner-card">
    <summary><span>API Runner settings</span><span class="settings-summary-note">Base URL &amp; authentication</span></summary>
    <div class="settings-body">
      <div class="settings-note">Execute an endpoint directly from the Explorer. Requests run from the VS Code extension host.</div>
      <label class="setting-row">
        <span class="setting-label">Base URL</span>
        <input class="setting-input mono" id="runnerBaseUrl" value="${escapeAttribute(baseUrl)}" placeholder="https://api.example.com/api/client">
        <span class="setting-help">Detected from OpenAPI servers when available. You can override it for this workspace.</span>
      </label>
      <label class="setting-row">
        <span class="setting-label">Bearer token</span>
        <input class="setting-input mono" id="runnerToken" type="password" value="" placeholder="${hasToken ? 'Saved securely — paste a new token to replace it' : 'Paste token'}" autocomplete="off">
        <span class="setting-help">${hasToken ? 'Token is saved securely in VS Code Secret Storage.' : 'No token saved.'} The token is never written to workspace settings or rendered back into the Webview.</span>
      </label>
      <div class="settings-actions">
        <button class="primary compact" id="saveRunnerSettings">Save runner settings</button>
        <button class="secondary compact" id="clearRunnerToken"${hasToken ? '' : ' disabled'}>Clear token</button>
      </div>
    </div>
  </details>`;
}

function runnerSettingsScript(): string {
  return `
const runnerSettingsDisclosure = document.getElementById('runnerSettings');
if (runnerSettingsDisclosure) {
  runnerSettingsDisclosure.open = (vscode.getState() || {}).runnerSettingsOpen === true;
  runnerSettingsDisclosure.addEventListener('toggle', () => {
    vscode.setState({...(vscode.getState() || {}), runnerSettingsOpen: runnerSettingsDisclosure.open});
  });
}
document.getElementById('saveRunnerSettings').addEventListener('click', () => vscode.postMessage({
  type:'saveRunnerSettings',
  baseUrl:document.getElementById('runnerBaseUrl').value,
  token:document.getElementById('runnerToken').value,
}));
document.getElementById('clearRunnerToken').addEventListener('click', () => vscode.postMessage({type:'clearRunnerToken'}));
document.getElementById('runnerToken').addEventListener('input', event => {
  const checkbox = document.getElementById('tryUseToken');
  if (checkbox && event.target.value.trim()) checkbox.checked = true;
});
`;
}

function generatorSettingsHtml(settings: SidebarGeneratorSettings): string {
  return `<details id="generatorSettings" class="settings-card generator-card">
    <summary><span>Generator Settings</span><span class="settings-summary-note">Feature paths &amp; response fields</span></summary>
    <div class="settings-body">
      <div class="settings-note">These are the primary Swagger generation settings. Changes are saved to this workspace and used by Generate Feature immediately.</div>
      <label class="setting-row">
        <span class="setting-label">Features root</span>
        <input class="setting-input mono" id="settingFeaturesRoot" value="${escapeAttribute(settings.featuresRoot)}">
        <span class="setting-help">Workspace-relative folder that contains generated features.</span>
      </label>
      <label class="setting-row">
        <span class="setting-label">ApiEndpoints file</span>
        <input class="setting-input mono" id="settingApiEndpointsPath" value="${escapeAttribute(settings.apiEndpointsPath)}">
        <span class="setting-help">Shared endpoint registry extended by Swagger generation; existing manual members are preserved.</span>
      </label>
      <label class="setting-row">
        <span class="setting-label">ApiRequestKeys file</span>
        <input class="setting-input mono" id="settingApiRequestKeysPath" value="${escapeAttribute(settings.apiRequestKeysPath)}">
        <span class="setting-help">Shared request-key registry extended by Swagger generation; existing manual members are preserved.</span>
      </label>
      <label class="setting-row">
        <span class="setting-label">Endpoint prefix</span>
        <input class="setting-input mono" id="settingApiEndpointPrefix" value="${escapeAttribute(settings.apiEndpointPrefix)}">
        <span class="setting-help">Dart expression prepended to generated endpoint paths, for example $_v1.</span>
      </label>
      <label class="setting-row">
        <span class="setting-label">Ignored response envelope fields</span>
        <textarea class="setting-input" id="settingIgnoreFields" spellcheck="false">${escapeHtml(settings.ignoreFields.join('\n'))}</textarea>
        <span class="setting-help">One field per line. These top-level metadata fields next to data are not generated into Model/Entity.</span>
      </label>
      <div class="settings-actions">
        <button class="primary compact" id="savePrimarySettings">Save settings</button>
        <button class="secondary compact" id="restorePrimarySettings">Restore defaults</button>
        <button class="link-button" id="advancedSettings">Advanced settings…</button>
      </div>
    </div>
  </details>`;
}

function settingsScript(): string {
  return `
const generatorSettingsDisclosure = document.getElementById('generatorSettings');
if (generatorSettingsDisclosure) {
  generatorSettingsDisclosure.open = (vscode.getState() || {}).generatorSettingsOpen === true;
  generatorSettingsDisclosure.addEventListener('toggle', () => {
    vscode.setState({...(vscode.getState() || {}), generatorSettingsOpen: generatorSettingsDisclosure.open});
  });
}
function collectIgnoreFields() {
  return document.getElementById('settingIgnoreFields').value
    .split(/\\r?\\n|,/)
    .map(value => value.trim())
    .filter(Boolean);
}
document.getElementById('savePrimarySettings').addEventListener('click', () => vscode.postMessage({
  type: 'savePrimarySettings',
  featuresRoot: document.getElementById('settingFeaturesRoot').value,
  apiEndpointsPath: document.getElementById('settingApiEndpointsPath').value,
  apiRequestKeysPath: document.getElementById('settingApiRequestKeysPath').value,
  apiEndpointPrefix: document.getElementById('settingApiEndpointPrefix').value,
  ignoreFields: collectIgnoreFields(),
}));
document.getElementById('restorePrimarySettings').addEventListener('click', () => vscode.postMessage({type:'restorePrimarySettings'}));
document.getElementById('advancedSettings').addEventListener('click', () => vscode.postMessage({type:'settings'}));
`;
}

function baseStyles(): string {
  return `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body { margin: 0; padding: 0; color: var(--vscode-foreground); background: var(--vscode-sideBar-background); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
button, input, textarea, select { font: inherit; }
button { color: inherit; }
.page { min-height: 100vh; padding: 11px 10px 14px; }
.connected { padding-bottom: 76px; }
.empty-state { display: flex; flex-direction: column; justify-content: center; text-align: center; gap: 10px; min-height: 70vh; }
.empty-state h2 { margin: 0; font-size: 17px; }
.empty-state p { color: var(--vscode-descriptionForeground); line-height: 1.5; margin: 0 2px 8px; }
.brand-mark { font-size: 34px; color: var(--vscode-textLink-foreground); }
.small-mark { font-size: 24px; }
.connection-card { border: 1px solid var(--vscode-widget-border); border-radius: 7px; padding: 10px; background: var(--vscode-editorWidget-background); }
.connection-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; min-width: 0; }
.connection-identity { min-width: 0; flex: 1 1 auto; }
.connection-line { display: flex; align-items: center; gap: 7px; min-width: 0; }
.connection-line strong { min-width: 0; overflow-wrap: anywhere; line-height: 1.35; }
.connection-meta { display: flex; flex-wrap: wrap; gap: 5px; margin: 4px 0 0 15px; color: var(--vscode-descriptionForeground); font-size: 10px; }
.status-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--vscode-testing-iconPassed, #3fb950); display: inline-block; flex: 0 0 auto; }
.connection-source { display: flex; align-items: baseline; gap: 7px; min-width: 0; margin-top: 9px; padding-top: 7px; border-top: 1px solid var(--vscode-widget-border); }
.connection-source .eyebrow { flex: 0 0 auto; }
.connection-source .mono { min-width: 0; font-size: 10px; }
.connection-updated { margin-top: 7px; color: var(--vscode-descriptionForeground); font-size: 9px; }
.muted { color: var(--vscode-descriptionForeground); }
.small { font-size: 11px; margin-top: 3px; }
.tiny { font-size: 10px; margin-top: 3px; }
.truncate { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; margin-top: 9px; }
.stats .stat { display: flex; flex-direction: column; gap: 1px; min-width: 0; padding: 6px 7px; border-radius: 5px; background: var(--vscode-sideBarSectionHeader-background, var(--vscode-badge-background)); }
.stats .stat strong { font-size: 13px; line-height: 1.2; font-weight: 600; }
.stats .stat span { color: var(--vscode-descriptionForeground); font-size: 9px; text-transform: uppercase; letter-spacing: .04em; }
.toolbar { display: flex; flex-wrap: wrap; gap: 5px; flex: 0 0 auto; }
.toolbar button { white-space: nowrap; }
.quick-actions { margin: 7px 0 10px; }
.settings-card { margin: 7px 0; border: 1px solid var(--vscode-widget-border); border-radius: 6px; background: var(--vscode-editorWidget-background); overflow: hidden; }
.settings-card > summary { display: flex; align-items: center; gap: 8px; cursor: pointer; padding: 8px 9px; font-weight: 600; user-select: none; }
.settings-card > summary:hover { background: var(--vscode-list-hoverBackground); }
.settings-summary-note { margin-left: auto; color: var(--vscode-descriptionForeground); font-size: 9px; font-weight: 400; text-align: right; }
.settings-body { padding: 2px 10px 10px; display: flex; flex-direction: column; gap: 9px; }
.setting-row { display: flex; flex-direction: column; gap: 4px; }
.setting-label { font-size: 11px; font-weight: 600; }
.setting-help { color: var(--vscode-descriptionForeground); font-size: 10px; line-height: 1.35; }
.setting-input { width: 100%; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); outline: none; padding: 6px 7px; border-radius: 3px; }
.setting-input:focus { border-color: var(--vscode-focusBorder); }
textarea.setting-input { min-height: 62px; resize: vertical; font-family: var(--vscode-editor-font-family); font-size: 11px; }
.settings-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 2px; }
.settings-note { padding: 6px 7px; border-left: 2px solid var(--vscode-textLink-foreground); background: var(--vscode-textBlockQuote-background); font-size: 10px; line-height: 1.4; }
.primary, .secondary, .tab, .link-button, .item-main, .schema-row, .relation-chip, .related-operation { border: none; cursor: pointer; }
.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border-radius: 3px; padding: 6px 10px; }
.primary:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
.primary:disabled, .secondary:disabled, .link-button:disabled { opacity: .45; cursor: default; }
.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); border-radius: 3px; padding: 6px 8px; }
.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
.compact { font-size: 11px; }
.wide { width: 100%; }
.browser { margin-top: 13px; }
.browser-heading { display: flex; justify-content: space-between; gap: 8px; margin: 4px 0 8px; }
.browser-heading strong { font-size: 13px; }
.browser-heading .tiny { line-height: 1.4; }
.search { width: 100%; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); outline: none; padding: 7px 8px; border-radius: 4px; }
.search:focus { border-color: var(--vscode-focusBorder); }
.tabs { display: flex; gap: 2px; margin-top: 8px; border-bottom: 1px solid var(--vscode-widget-border); }
.tab { padding: 7px 8px 6px; background: transparent; color: var(--vscode-descriptionForeground); border-bottom: 2px solid transparent; }
.tab.active { color: var(--vscode-foreground); border-bottom-color: var(--vscode-focusBorder); }
.count { opacity: .75; font-size: 10px; }
.tab-panel { display: none; }
.tab-panel.active { display: block; }
.filters { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; padding-top: 7px; }
.filter-select { width: 100%; color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); border: 1px solid var(--vscode-dropdown-border, var(--vscode-widget-border)); padding: 5px 6px; border-radius: 3px; min-width: 0; }
.list-actions { display: flex; align-items: center; gap: 9px; padding: 7px 0 4px; }
.grow { flex: 1; }
.link-button { background: transparent; color: var(--vscode-textLink-foreground); font-size: 10px; padding: 2px 0; }
.list { display: flex; flex-direction: column; gap: 4px; }
.operation { display: flex; align-items: flex-start; gap: 7px; padding: 3px; border-radius: 5px; border: 1px solid transparent; }
.operation:hover { background: var(--vscode-list-hoverBackground); }
.operation.is-selected { background: var(--vscode-list-inactiveSelectionBackground); border-color: var(--vscode-focusBorder); }
.operation:focus-within { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
.api-check { margin: 8px 0 0 3px; flex: 0 0 auto; accent-color: var(--vscode-button-background); }
.item-main { min-width: 0; flex: 1; text-align: left; background: transparent; padding: 4px 3px; }
.operation-title { display: flex; align-items: flex-start; gap: 6px; min-width: 0; }
.method { display: inline-block; min-width: 38px; text-align: center; font-size: 9px; font-weight: 700; padding: 2px 3px; border-radius: 3px; color: var(--vscode-badge-foreground); background: var(--vscode-badge-background); flex: 0 0 auto; }
.method-get { color: var(--vscode-testing-iconPassed, var(--vscode-badge-foreground)); background: color-mix(in srgb, var(--vscode-testing-iconPassed, #3fb950) 15%, transparent); }
.method-post { color: var(--vscode-charts-blue, var(--vscode-badge-foreground)); background: color-mix(in srgb, var(--vscode-charts-blue, #3794ff) 15%, transparent); }
.method-put { color: var(--vscode-charts-orange, var(--vscode-badge-foreground)); background: color-mix(in srgb, var(--vscode-charts-orange, #d18616) 15%, transparent); }
.method-patch { color: var(--vscode-charts-purple, var(--vscode-badge-foreground)); background: color-mix(in srgb, var(--vscode-charts-purple, #a371f7) 15%, transparent); }
.method-delete { color: var(--vscode-testing-iconFailed, var(--vscode-badge-foreground)); background: color-mix(in srgb, var(--vscode-testing-iconFailed, #f85149) 15%, transparent); }
.path { overflow-wrap: anywhere; line-height: 1.35; }
.mono { font-family: var(--vscode-editor-font-family); }
.summary { margin-top: 4px; font-size: 11px; line-height: 1.35; }
.operation-id { margin-top: 2px; font-size: 10px; overflow-wrap: anywhere; }
.chips, .relations { display: flex; flex-wrap: wrap; gap: 3px; margin-top: 5px; }
.chip { font-size: 9px; padding: 1px 4px; border-radius: 6px; color: var(--vscode-badge-foreground); background: var(--vscode-badge-background); opacity: .82; }
.model-list { gap: 2px; }
.schema-row { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 8px; text-align: left; padding: 7px 6px; border-radius: 4px; background: transparent; }
.schema-row:hover { background: var(--vscode-list-hoverBackground); }
.schema-row-main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.schema-name { overflow-wrap: anywhere; }
.schema-subtitle, .schema-usage { font-size: 10px; }
.schema-usage { text-align: right; max-width: 42%; }
.inspector-empty { text-align: center; padding: 28px 10px; }
.inspector-empty p { line-height: 1.5; }
.inspect-header { display: flex; justify-content: space-between; gap: 8px; padding: 10px 2px 4px; }
.inspect-header h3 { margin: 6px 0 2px; font-size: 14px; }
.inspect-path { overflow-wrap: anywhere; line-height: 1.45; }
.inspect-description { margin: 5px 2px 8px; font-size: 11px; line-height: 1.45; }
.inspect-actions { display: flex; flex-wrap: wrap; gap: 5px; margin: 7px 0 9px; }
.inspect-chips { margin-bottom: 8px; }
.metadata-line { display: grid; grid-template-columns: 70px 1fr; gap: 7px; padding: 4px 2px; font-size: 10px; }
.eyebrow { font-size: 9px; font-weight: 700; letter-spacing: .08em; color: var(--vscode-descriptionForeground); }
.model-title { overflow-wrap: anywhere; }
.inspect-section { border-top: 1px solid var(--vscode-widget-border); padding: 0; }
.inspect-section > summary { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 34px; padding: 8px 2px; cursor: pointer; list-style: none; font-size: 11px; font-weight: 650; }
.inspect-section > summary::-webkit-details-marker { display: none; }
.inspect-section > summary::before { content: '›'; display: inline-block; color: var(--vscode-descriptionForeground); font-size: 15px; line-height: 1; transform: rotate(0deg); transition: transform .12s ease; }
.inspect-section[open] > summary::before { transform: rotate(90deg); }
.inspect-section > summary > span:first-of-type { flex: 1; }
.section-count { flex: 0 0 auto; min-width: 18px; padding: 1px 5px; border-radius: 8px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); text-align: center; font-size: 9px; font-weight: 500; }
.inspect-section-content { padding: 0 0 8px; }
.inspect-section h4 { margin: 0 0 7px; font-size: 11px; }
.empty-section { font-size: 10px; padding: 2px 0; }
.detail-row, .response-row, .field-card { border: 1px solid var(--vscode-widget-border); border-radius: 4px; padding: 6px; margin-bottom: 5px; background: var(--vscode-editorWidget-background); font-size: 10px; }
.detail-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 3px 6px; }
.detail-primary { min-width: 0; overflow-wrap: anywhere; }
.response-success { background: color-mix(in srgb, var(--vscode-testing-iconPassed, #2ea043) 18%, var(--vscode-badge-background)); }
.response-client-error { background: color-mix(in srgb, var(--vscode-editorWarning-foreground, #cca700) 18%, var(--vscode-badge-background)); }
.response-server-error { background: color-mix(in srgb, var(--vscode-testing-iconFailed, #f85149) 18%, var(--vscode-badge-background)); }
.detail-description { grid-column: 1 / -1; color: var(--vscode-descriptionForeground); line-height: 1.35; }
.location-badge, .status-code, .required { font-size: 9px; padding: 1px 4px; border-radius: 6px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
.required { background: var(--vscode-inputValidation-warningBackground, var(--vscode-badge-background)); }
.response-head, .field-card-head { display: flex; justify-content: space-between; align-items: baseline; gap: 7px; }
.field-card-head { align-items: flex-start; }
.response-example { margin-top: 7px; border-top: 1px solid var(--vscode-widget-border); padding-top: 6px; }
.response-example > summary { display: flex; align-items: center; justify-content: space-between; gap: 6px; cursor: pointer; font-size: 10px; font-weight: 600; }
.response-example > summary .muted { text-align: right; font-weight: 400; }
.response-example-summary { margin-top: 5px; }
.response-example-actions { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-top: 6px; }
.response-example-actions strong { min-width: 0; overflow-wrap: anywhere; }
.response-example-empty { margin-top: 6px; line-height: 1.4; }
.field-name { overflow-wrap: anywhere; }
.field-type { color: var(--vscode-descriptionForeground); text-align: right; flex: 0 0 auto; }
.field-description { margin-top: 4px; line-height: 1.35; }
.relation-chip { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); border-radius: 8px; padding: 2px 6px; font-size: 9px; font-family: var(--vscode-editor-font-family); }
.relation-chip:hover { background: var(--vscode-button-secondaryHoverBackground); }
.related-operation { width: 100%; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 6px; text-align: left; padding: 6px; margin-bottom: 4px; border-radius: 4px; background: transparent; }
.related-operation:hover { background: var(--vscode-list-hoverBackground); }
.related-path { overflow-wrap: anywhere; }
.related-summary { grid-column: 2; font-size: 10px; }
.enum-values { display: flex; flex-wrap: wrap; gap: 4px; }
.enum-values code { font-family: var(--vscode-editor-font-family); font-size: 9px; padding: 2px 5px; border-radius: 3px; background: var(--vscode-textCodeBlock-background); }
.no-fields, .empty-list { padding: 8px; font-size: 11px; }
.filter-empty { display: flex; flex-direction: column; gap: 4px; border: 1px dashed var(--vscode-widget-border); border-radius: 5px; line-height: 1.4; }
.filter-empty[hidden] { display: none; }
.api-list-actions { flex-wrap: wrap; gap: 7px; }
.api-list-actions #apiVisibleCount { flex: 1 1 100%; line-height: 1.4; }
.link-button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
.favorite-action { border: none; background: transparent; color: var(--vscode-descriptionForeground); cursor: pointer; padding: 5px 2px; font-size: 15px; line-height: 1; }
.favorite-action.is-favorite, .is-favorite { color: var(--vscode-charts-yellow, #d7ba7d); }
.favorites-filter { display: flex; align-items: center; gap: 5px; padding: 7px 1px 0; font-size: 10px; color: var(--vscode-descriptionForeground); }
.try-api { display: flex; flex-direction: column; gap: 9px; }
.try-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.try-field-label { line-height: 1.45; overflow-wrap: anywhere; }
.try-body { min-height: 120px !important; }
.try-actions, .inline-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.saved-request-card { display: flex; flex-direction: column; gap: 7px; padding: 8px; border: 1px solid var(--vscode-widget-border); border-radius: 5px; background: var(--vscode-editorWidget-background); }
.saved-request-bar { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 6px; min-width: 0; }
.saved-request-bar .filter-select, .saved-request-bar .setting-input { width: 100%; min-width: 0; }
.saved-request-actions { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; min-width: 0; }
.saved-request-actions #savedRequestEmpty { flex: 1 1 120px; line-height: 1.4; }
.saved-request-actions #deleteSavedRequest { white-space: nowrap; }
.runner-notice { padding: 5px 7px; border-radius: 4px; background: var(--vscode-textBlockQuote-background); color: var(--vscode-descriptionForeground); font-size: 10px; line-height: 1.4; overflow-wrap: anywhere; }
.runner-notice[hidden] { display: none; }
.runner-notice-error { color: var(--vscode-errorForeground); }
.runner-empty-note { padding: 7px; border-radius: 4px; background: var(--vscode-textBlockQuote-background); color: var(--vscode-descriptionForeground); font-size: 10px; line-height: 1.4; }
.runner-token-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.check-line { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 600; }
.runner-token-help { margin-top: -5px; }
.runner-auth-hint { padding: 7px; border-radius: 4px; background: var(--vscode-textBlockQuote-background); font-size: 10px; line-height: 1.4; }
.try-api-section { margin: 12px 0 8px; padding: 9px; border: 1px solid var(--vscode-widget-border); border-radius: 6px; background: var(--vscode-editorWidget-background); scroll-margin-top: 10px; }
.try-api-section:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
.try-api-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.try-api-heading h4 { margin: 0 0 3px; font-size: 13px; }
.runner-live-pill { flex: 0 0 auto; padding: 2px 6px; border-radius: 8px; color: var(--vscode-badge-foreground); background: var(--vscode-badge-background); font-size: 9px; font-weight: 700; }
.execute-request-button { min-height: 30px; padding: 7px 12px; font-weight: 700; }
.runner-validation { padding: 8px 9px; border: 1px solid var(--vscode-inputValidation-errorBorder, var(--vscode-testing-iconFailed, #f85149)); border-radius: 5px; color: var(--vscode-errorForeground); background: var(--vscode-inputValidation-errorBackground, transparent); font-size: 10px; line-height: 1.45; }
.runner-validation[hidden] { display: none; }
.runner-validation ul { margin: 5px 0 0; padding-left: 18px; }
.try-param[aria-invalid="true"], #tryBody[aria-invalid="true"] { border-color: var(--vscode-inputValidation-errorBorder, var(--vscode-testing-iconFailed, #f85149)); }
.saved-request-card .runner-subhead { margin-top: 0; }
.history-help { padding: 7px; border-radius: 4px; background: var(--vscode-textBlockQuote-background); line-height: 1.4; }
.history-actions { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 6px; margin-top: 8px; }
.history-actions button { width: 100%; min-width: 0; min-height: 30px; white-space: normal; line-height: 1.25; }
.history-empty { padding: 12px 8px; border: 1px dashed var(--vscode-widget-border); border-radius: 5px; text-align: center; }
.history-empty .tiny { line-height: 1.4; }
.runner-result { margin-top: 8px; border: 1px solid var(--vscode-widget-border); border-radius: 5px; padding: 7px; background: var(--vscode-editorWidget-background); }
.runner-result-head { display: flex; align-items: center; gap: 7px; }
.runner-error { color: var(--vscode-errorForeground); font-size: 10px; margin-top: 5px; overflow-wrap: anywhere; }
.status-ok { background: var(--vscode-testing-iconPassed, #2ea043) !important; }
.status-bad { background: var(--vscode-testing-iconFailed, #f85149) !important; }
.response-preview { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 330px; overflow: auto; padding: 7px; border-radius: 4px; background: var(--vscode-textCodeBlock-background); font-family: var(--vscode-editor-font-family); font-size: 10px; }
.runner-subhead { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-top: 7px; }
.break-all { overflow-wrap: anywhere; }
.validation-card { margin: 7px 0; padding: 7px; border-radius: 4px; border-left: 3px solid var(--vscode-descriptionForeground); font-size: 10px; }
.validation-ok { border-left-color: var(--vscode-testing-iconPassed, #2ea043); background: color-mix(in srgb, var(--vscode-testing-iconPassed, #2ea043) 10%, transparent); }
.validation-bad { border-left-color: var(--vscode-testing-iconFailed, #f85149); background: color-mix(in srgb, var(--vscode-testing-iconFailed, #f85149) 10%, transparent); }
.validation-neutral { border-left-color: var(--vscode-descriptionForeground); }
.validation-issue { display: grid; grid-template-columns: minmax(70px, .7fr) 1.3fr; gap: 6px; padding-top: 5px; }
.validation-mini { font-size: 9px; margin-left: 4px; }
.history-list { display: flex; flex-direction: column; gap: 6px; padding-top: 6px; }
.history-item { border: 1px solid var(--vscode-widget-border); border-radius: 5px; padding: 7px; background: var(--vscode-editorWidget-background); }
.history-head { display: flex; align-items: center; gap: 5px; min-width: 0; }
.history-path { overflow-wrap: anywhere; min-width: 0; }
.history-response { max-height: 180px; }
.filtered-out { display: none !important; }
.spacer { height: 68px; }
.generate-bar { position: fixed; left: 0; right: 0; bottom: 0; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border-top: 1px solid var(--vscode-widget-border); background: var(--vscode-sideBar-background); box-shadow: 0 -4px 12px rgba(0,0,0,.08); font-size: 11px; }
.generate-status { display: flex; align-items: baseline; gap: 5px; min-width: 0; color: var(--vscode-descriptionForeground); }
.generate-status strong { color: var(--vscode-foreground); font-size: 14px; }
.generate-status span { overflow-wrap: anywhere; line-height: 1.25; }
.generate-bar .primary { min-height: 32px; min-width: 132px; font-weight: 600; }
button:focus-visible, input:focus-visible, textarea:focus-visible, select:focus-visible, summary:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
@media (max-width: 280px) {
  .connection-header { flex-direction: column; }
  .toolbar { width: 100%; }
  .toolbar button { flex: 1 1 auto; }
  .settings-summary-note { display: none; }
  .generate-bar .primary { min-width: 112px; }
}
`;
}

function serializeForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function escapeAttribute(value: string): string {
  return escapeHtml(value).replace(/\r?\n/g, ' ');
}

function safeFileLabel(value: string): string {
  try {
    return vscode.Uri.parse(value).fsPath;
  } catch {
    return value;
  }
}

function createNonce(): string {
  return randomBytes(16).toString('base64');
}

function createStateId(): string {
  return randomBytes(8).toString('hex');
}

function truncateStateText(value: string): string {
  if (value.length <= API_RUNNER_HISTORY_RESPONSE_LIMIT) return value;
  return `${value.slice(0, API_RUNNER_HISTORY_RESPONSE_LIMIT)}\n\n[History preview truncated]`;
}

function isSavedRunnerRequest(value: unknown): value is SavedRunnerRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === 'string'
    && typeof item.name === 'string'
    && typeof item.operationKey === 'string'
    && typeof item.baseUrl === 'string'
    && Array.isArray(item.parameters)
    && typeof item.bodyText === 'string'
    && typeof item.contentType === 'string'
    && typeof item.useToken === 'boolean'
    && typeof item.savedAt === 'string';
}

function isRunnerHistoryItem(value: unknown): value is RunnerHistoryItem {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === 'string'
    && typeof item.operationKey === 'string'
    && typeof item.baseUrl === 'string'
    && Array.isArray(item.parameters)
    && typeof item.bodyText === 'string'
    && typeof item.contentType === 'string'
    && typeof item.useToken === 'boolean'
    && typeof item.executedAt === 'string'
    && typeof item.method === 'string'
    && typeof item.path === 'string';
}
