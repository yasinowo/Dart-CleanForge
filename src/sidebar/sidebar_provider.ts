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
import { buildSidebarOpenApiData, getOperationSelectionKey } from './sidebar_data';

const SIDEBAR_SELECTION_STATE_KEY = 'dartCleanForge.sidebarSelectedOperations';

interface SidebarMessage {
  type?: string;
  keys?: unknown;
}

export class CleanForgeSidebarProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'dartCleanForge.sidebar';

  private view?: vscode.WebviewView;

  constructor(private readonly context: vscode.ExtensionContext) {}

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
    };

    this.context.subscriptions.push(
      webviewView.webview.onDidReceiveMessage((message: SidebarMessage) => this.handleMessage(message)),
    );
    this.refresh();
  }

  public async clearSelection(): Promise<void> {
    await this.setSelectedKeys([]);
    this.refresh();
  }

  public async reconcileSelection(connection: SavedOpenApiConnection): Promise<void> {
    await this.pruneSelectedKeys(connection);
    this.refresh();
  }

  public refresh(): void {
    if (!this.view) return;
    this.view.webview.html = this.render(this.view.webview);
  }

  public async show(): Promise<void> {
    await vscode.commands.executeCommand('workbench.view.extension.dartCleanForge');
    await vscode.commands.executeCommand('dartCleanForge.sidebar.focus');
    this.view?.show?.(false);
  }

  private async handleMessage(message: SidebarMessage): Promise<void> {
    switch (message.type) {
      case 'connect': {
        const connection = await connectOpenApi(this.context, { openBrowserAfterConnect: false });
        if (connection) {
          await this.setSelectedKeys([]);
          this.refresh();
        }
        break;
      }
      case 'refresh': {
        const connection = await refreshOpenApiConnection(this.context);
        if (connection) {
          await this.reconcileSelection(connection);
        }
        break;
      }
      case 'classicJson':
        await vscode.commands.executeCommand('dartCleanForge.generateModelAndEntity');
        break;
      case 'settings':
        await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:local-development.dart-cleanforge');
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

  private getSelectedKeys(): string[] {
    const value = this.context.workspaceState.get<unknown>(SIDEBAR_SELECTION_STATE_KEY);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  }

  private async setSelectedKeys(keys: string[]): Promise<void> {
    await this.context.workspaceState.update(SIDEBAR_SELECTION_STATE_KEY, [...new Set(keys)]);
  }

  private render(webview: vscode.Webview): string {
    const connection = getSavedOpenApiConnection(this.context);
    const nonce = createNonce();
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
    <p>Connect Swagger / OpenAPI once, then search and select APIs directly from this sidebar.</p>
    <button class="primary wide" id="connect">Connect Swagger / OpenAPI</button>
    <button class="secondary wide" id="classicJson">Generate from JSON value</button>
  </main>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
document.getElementById('connect').addEventListener('click', () => vscode.postMessage({type:'connect'}));
document.getElementById('classicJson').addEventListener('click', () => vscode.postMessage({type:'classicJson'}));
</script>
</body>
</html>`;
    }

    const data = buildSidebarOpenApiData(connection.document, connection.summary);
    const selected = new Set(this.validateSelectionKeys(this.getSelectedKeys()));
    const operationHtml = data.operations.map((operation) => {
      const checked = selected.has(operation.key) ? ' checked' : '';
      const tags = operation.tags.length > 0
        ? operation.tags.map((tag) => `<span class="chip">${escapeHtml(tag)}</span>`).join('')
        : '';
      const operationId = operation.operationId
        ? `<div class="muted mono operation-id">${escapeHtml(operation.operationId)}</div>`
        : '';
      const summary = operation.summary ? `<div class="summary">${escapeHtml(operation.summary)}</div>` : '';
      return `<label class="operation item-filter" data-search="${escapeAttribute(operation.searchText)}">
        <input class="api-check" type="checkbox" value="${escapeAttribute(operation.key)}"${checked}>
        <span class="operation-content">
          <span class="operation-title"><span class="method method-${escapeAttribute(operation.method.toLowerCase())}">${escapeHtml(operation.method)}</span><span class="path mono">${escapeHtml(operation.path)}</span></span>
          ${summary}${operationId}<span class="chips">${tags}</span>
        </span>
      </label>`;
    }).join('');

    const schemaHtml = data.schemas.map((schema) => {
      const description = schema.description ? `<p class="muted schema-description">${escapeHtml(schema.description)}</p>` : '';
      const fields = schema.properties.length > 0
        ? `<div class="fields">${schema.properties.map((property) => `<div class="field-row">
            <span class="mono field-name">${escapeHtml(property.name)}</span>
            <span class="field-type">${escapeHtml(property.type)}${property.required ? ' · required' : ''}</span>
            ${property.description ? `<span class="muted field-description">${escapeHtml(property.description)}</span>` : ''}
          </div>`).join('')}</div>`
        : '<div class="muted no-fields">No direct fields</div>';
      return `<details class="schema item-filter" data-search="${escapeAttribute(schema.searchText)}">
        <summary><span>${escapeHtml(schema.name)}</span><span class="muted schema-type">${escapeHtml(schema.type)} · ${schema.properties.length}</span></summary>
        ${description}${fields}
      </details>`;
    }).join('');

    const sourceLabel = connection.source.kind === 'url'
      ? connection.source.value
      : safeFileLabel(connection.source.value);
    const importedAt = new Date(connection.importedAt).toLocaleString();

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>${baseStyles()}</style>
</head>
<body>
<main class="page connected">
  <section class="connection-card">
    <div class="connection-line"><span class="status-dot"></span><strong>${escapeHtml(data.title)}</strong></div>
    <div class="muted small">${escapeHtml(data.specificationVersion)} · API ${escapeHtml(data.apiVersion)}</div>
    <div class="muted small truncate" title="${escapeAttribute(sourceLabel)}">${escapeHtml(sourceLabel)}</div>
    <div class="muted tiny">Updated ${escapeHtml(importedAt)}</div>
    <div class="toolbar">
      <button class="secondary compact" id="refresh">↻ Refresh</button>
      <button class="secondary compact" id="connect">Change source</button>
    </div>
  </section>

  <section class="quick-actions">
    <button class="secondary wide" id="classicJson">{} Generate from JSON value</button>
  </section>

  <section class="browser">
    <input id="search" class="search" type="search" placeholder="Search API, path, schema, field…" autocomplete="off">
    <div class="tabs" role="tablist">
      <button class="tab active" data-tab="apis">APIs <span class="count">${data.operations.length}</span></button>
      <button class="tab" data-tab="models">Models <span class="count">${data.schemas.length}</span></button>
    </div>

    <div id="apis" class="tab-panel active">
      <div class="list-actions">
        <button class="link-button" id="selectVisible">Select visible</button>
        <button class="link-button" id="clearSelection">Clear</button>
      </div>
      <div id="apiList" class="list">${operationHtml || '<div class="muted empty-list">No API operations found.</div>'}</div>
    </div>

    <div id="models" class="tab-panel">
      <div id="modelList" class="list">${schemaHtml || '<div class="muted empty-list">No models found.</div>'}</div>
    </div>
  </section>

  <div class="spacer"></div>
  <footer class="generate-bar">
    <div><strong id="selectedCount">${selected.size}</strong> API selected</div>
    <button class="primary" id="generate"${selected.size === 0 ? ' disabled' : ''}>Generate Feature</button>
  </footer>
</main>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const search = document.getElementById('search');
const checks = () => Array.from(document.querySelectorAll('.api-check'));
const selectedKeys = () => checks().filter(item => item.checked).map(item => item.value);

function sendSelection() {
  const keys = selectedKeys();
  document.getElementById('selectedCount').textContent = String(keys.length);
  document.getElementById('generate').disabled = keys.length === 0;
  vscode.postMessage({type:'selectionChanged', keys});
}

function applyFilter() {
  const query = search.value.trim().toLowerCase();
  document.querySelectorAll('.item-filter').forEach(item => {
    const matches = !query || (item.dataset.search || '').includes(query);
    item.classList.toggle('filtered-out', !matches);
  });
}

checks().forEach(item => item.addEventListener('change', sendSelection));
search.addEventListener('input', applyFilter);

document.querySelectorAll('.tab').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(item => item.classList.remove('active'));
  document.querySelectorAll('.tab-panel').forEach(item => item.classList.remove('active'));
  button.classList.add('active');
  document.getElementById(button.dataset.tab).classList.add('active');
  search.focus();
  applyFilter();
}));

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
</script>
</body>
</html>`;
  }
}

function baseStyles(): string {
  return `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body { margin: 0; padding: 0; color: var(--vscode-foreground); background: var(--vscode-sideBar-background); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
button, input { font: inherit; }
.page { min-height: 100vh; padding: 10px; }
.empty-state { display: flex; flex-direction: column; justify-content: center; text-align: center; gap: 10px; min-height: 70vh; }
.empty-state h2 { margin: 0; font-size: 17px; }
.empty-state p { color: var(--vscode-descriptionForeground); line-height: 1.5; margin: 0 2px 8px; }
.brand-mark { font-size: 34px; color: var(--vscode-textLink-foreground); }
.connection-card { border: 1px solid var(--vscode-widget-border); border-radius: 6px; padding: 10px; background: var(--vscode-editorWidget-background); }
.connection-line { display: flex; align-items: center; gap: 7px; margin-bottom: 4px; }
.status-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--vscode-testing-iconPassed, #3fb950); display: inline-block; flex: 0 0 auto; }
.muted { color: var(--vscode-descriptionForeground); }
.small { font-size: 11px; margin-top: 3px; }
.tiny { font-size: 10px; margin-top: 3px; }
.truncate { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.toolbar { display: flex; gap: 6px; margin-top: 9px; }
.quick-actions { margin: 8px 0; }
.primary, .secondary, .tab, .link-button { border: none; cursor: pointer; }
.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border-radius: 3px; padding: 6px 10px; }
.primary:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
.primary:disabled { opacity: .55; cursor: default; }
.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); border-radius: 3px; padding: 6px 8px; }
.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
.compact { font-size: 11px; }
.wide { width: 100%; }
.search { width: 100%; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); outline: none; padding: 6px 7px; border-radius: 3px; }
.search:focus { border-color: var(--vscode-focusBorder); }
.tabs { display: flex; gap: 2px; margin-top: 8px; border-bottom: 1px solid var(--vscode-widget-border); }
.tab { padding: 7px 8px 6px; background: transparent; color: var(--vscode-descriptionForeground); border-bottom: 2px solid transparent; }
.tab.active { color: var(--vscode-foreground); border-bottom-color: var(--vscode-focusBorder); }
.count { opacity: .75; font-size: 10px; }
.tab-panel { display: none; }
.tab-panel.active { display: block; }
.list-actions { display: flex; gap: 10px; justify-content: flex-end; padding: 7px 0 3px; }
.link-button { background: transparent; color: var(--vscode-textLink-foreground); font-size: 11px; padding: 2px 0; }
.list { display: flex; flex-direction: column; gap: 4px; }
.operation { display: flex; align-items: flex-start; gap: 7px; padding: 7px 6px; border-radius: 4px; cursor: pointer; border: 1px solid transparent; }
.operation:hover { background: var(--vscode-list-hoverBackground); }
.operation:has(.api-check:checked) { background: var(--vscode-list-inactiveSelectionBackground); border-color: var(--vscode-focusBorder); }
.api-check { margin: 3px 0 0; flex: 0 0 auto; accent-color: var(--vscode-button-background); }
.operation-content { min-width: 0; flex: 1; }
.operation-title { display: flex; align-items: flex-start; gap: 6px; min-width: 0; }
.method { display: inline-block; min-width: 38px; text-align: center; font-size: 9px; font-weight: 700; padding: 2px 3px; border-radius: 3px; color: var(--vscode-badge-foreground); background: var(--vscode-badge-background); flex: 0 0 auto; }
.path { overflow-wrap: anywhere; line-height: 1.35; }
.mono { font-family: var(--vscode-editor-font-family); }
.summary { margin-top: 4px; font-size: 11px; line-height: 1.35; }
.operation-id { margin-top: 2px; font-size: 10px; overflow-wrap: anywhere; }
.chips { display: flex; flex-wrap: wrap; gap: 3px; margin-top: 4px; }
.chip { font-size: 9px; padding: 1px 4px; border-radius: 6px; color: var(--vscode-badge-foreground); background: var(--vscode-badge-background); opacity: .75; }
.schema { border-bottom: 1px solid var(--vscode-widget-border); }
.schema summary { cursor: pointer; display: flex; justify-content: space-between; gap: 8px; padding: 7px 3px; }
.schema-type { font-size: 10px; text-align: right; }
.schema-description { font-size: 11px; margin: 0 5px 7px 18px; line-height: 1.4; }
.fields { margin: 0 3px 8px 18px; display: flex; flex-direction: column; gap: 6px; }
.field-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 7px; font-size: 10px; }
.field-name { overflow-wrap: anywhere; }
.field-type { color: var(--vscode-descriptionForeground); text-align: right; }
.field-description { grid-column: 1 / -1; line-height: 1.35; }
.no-fields, .empty-list { padding: 8px; font-size: 11px; }
.filtered-out { display: none !important; }
.spacer { height: 58px; }
.generate-bar { position: fixed; left: 0; right: 0; bottom: 0; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border-top: 1px solid var(--vscode-widget-border); background: var(--vscode-sideBar-background); box-shadow: 0 -4px 12px rgba(0,0,0,.08); font-size: 11px; }
`;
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
