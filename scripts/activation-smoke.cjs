const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const contributedCommands = new Set((manifest.contributes?.commands ?? []).map((item) => item.command));
const viewPathSetting = manifest.contributes?.configuration?.properties?.['dartCleanForge.viewPath'];
assert.equal(viewPathSetting?.default, 'presentation/screen', 'Default View output directory must use presentation/screen');
assert.match(viewPathSetting?.description ?? '', /<feature>_screen\.dart/, 'View path setting must explain the feature-specific screen filename');
const extensionSource = fs.readFileSync(path.join(root, 'src', 'extension.ts'), 'utf8');
assert.match(extensionSource, /viewPath: config\.get\('viewPath', 'presentation\/screen'\)/, 'JSON feature generation must default to presentation/screen');
assert.match(extensionSource, /view: vscode\.Uri\.joinPath\(output\.viewDirectory, `\$\{toSnakeCase\(toPascalCase\(featureName\)\)\}_screen\.dart`\)/, 'JSON feature generation must use the feature-specific screen filename');
const registeredCommands = new Map();
const executedCommands = [];
let registeredView;
let webviewShowCalls = 0;

const vscodeStub = {
  window: {
    registerWebviewViewProvider(viewType, provider) {
      registeredView = { viewType, provider };
      return { dispose() {} };
    },
    showErrorMessage: async () => undefined,
    showWarningMessage: async () => undefined,
    showInformationMessage: async () => undefined,
  },
  commands: {
    registerCommand(command, handler) {
      registeredCommands.set(command, handler);
      return { dispose() {} };
    },
    async executeCommand(command, ...args) {
      executedCommands.push([command, ...args]);
      if (command !== 'workbench.view.extension.dartCleanForge') {
        throw new Error(`command '${command}' not found`);
      }
      return undefined;
    },
  },
  workspace: {
    workspaceFolders: [],
    onDidChangeConfiguration() { return { dispose() {} }; },
    getConfiguration() { return { get(_key, fallback) { return fallback; } }; },
  },
  Uri: {
    joinPath(base, ...parts) { return { fsPath: path.join(base.fsPath ?? '', ...parts) }; },
  },
  FileType: { Directory: 2 },
  ViewColumn: { Beside: 2 },
};

const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'vscode') return vscodeStub;
  return originalLoad.call(this, request, parent, isMain);
};

const state = new Map();
const context = {
  subscriptions: [],
  workspaceState: {
    get(key) { return state.get(key); },
    async update(key, value) {
      if (value === undefined) state.delete(key);
      else state.set(key, value);
    },
  },
};

const extension = require(path.join(root, 'out', 'extension.js'));
assert.equal(typeof extension.activate, 'function', 'out/extension.js must export activate()');
extension.activate(context);

assert.equal(registeredView?.viewType, 'dartCleanForge.sidebar', 'Sidebar provider was not registered');

let renderedHtml = '';
const fakeWebview = {
  cspSource: 'vscode-webview://test',
  options: {},
  onDidReceiveMessage() { return { dispose() {} }; },
  get html() { return renderedHtml; },
  set html(value) { renderedHtml = value; },
};
registeredView.provider.resolveWebviewView({ webview: fakeWebview, show() { webviewShowCalls += 1; } });
assert.match(renderedHtml, /Dart CleanForge/, 'Sidebar HTML did not render');
assert.match(renderedHtml, /Connect Swagger \/ OpenAPI/, 'Disconnected sidebar must show the Connect action');
const disconnectedScript = renderedHtml.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)?.[1] ?? '';
assert.doesNotMatch(disconnectedScript, /getElementById\('clearHistory'\)/, 'Disconnected sidebar must not bind a History control that is not rendered');

state.set('dartCleanForge.openApiConnection', {
  source: { kind: 'url', value: 'https://example.test/openapi.json' },
  importedAt: '2026-11-19T12:00:00.000Z',
  document: {
    openapi: '3.0.3',
    info: { title: 'Smoke API', version: '1.0.0' },
    paths: { '/ping': { get: { operationId: 'ping', responses: { '200': { description: 'ok' } } } } },
    components: { schemas: { Ping: { type: 'object', properties: { ok: { type: 'boolean' } } } } },
  },
  summary: {
    title: 'Smoke API',
    apiVersion: '1.0.0',
    specificationVersion: 'OpenAPI 3.0.3',
    specificationKind: 'openapi',
    pathCount: 1, operationCount: 1, schemaCount: 1, schemaNames: ['Ping'],
    operations: [{ method: 'GET', path: '/ping', operationId: 'ping', tags: [] }],
  },
});
registeredView.provider.refresh();
assert.match(renderedHtml, /Smoke API/, 'Connected sidebar did not render API title');
assert.match(renderedHtml, /\/ping/, 'Connected sidebar did not render API operation');
assert.match(renderedHtml, /Ping/, 'Connected sidebar did not render models');
assert.match(renderedHtml, /Generate Feature/, 'Connected sidebar did not render Generate Feature action');

for (const command of contributedCommands) {
  assert.ok(registeredCommands.has(command), `Contributed command was not registered: ${command}`);
}

const openView = registeredCommands.get('dartCleanForge.openSidebar');
assert.equal(typeof openView, 'function', 'Open View command handler is missing');
Promise.resolve(openView()).then(() => {
  assert.deepEqual(
    executedCommands.map((entry) => entry[0]),
    ['workbench.view.extension.dartCleanForge'],
    'Open View must use only the contributed Activity Bar container command',
  );
  assert.equal(webviewShowCalls, 1, 'Open View must reveal the resolved WebviewView');
  console.log(`ACTIVATION_SMOKE_OK commands=${registeredCommands.size} view=${registeredView.viewType} showCalls=${webviewShowCalls}`);
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
