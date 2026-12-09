const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');

const configurationState = new Map();
const vscodeStub = {
  window: {
    showWarningMessage: async () => undefined,
    showInformationMessage: async () => undefined,
  },
  commands: {
    async executeCommand() { return undefined; },
  },
  workspace: {
    getConfiguration(section) {
      assert.equal(section, 'dartCleanForge');
      return {
        get(key, fallback) { return configurationState.has(key) ? configurationState.get(key) : fallback; },
        async update(key, value) { configurationState.set(key, value); },
      };
    },
  },
  ConfigurationTarget: { Workspace: 2 },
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
      // Selection writes are applied, but the OpenAPI connection intentionally
      // stays stale to reproduce the original one-refresh-behind behavior.
      if (key !== 'dartCleanForge.openApiConnection') {
        if (value === undefined) state.delete(key);
        else state.set(key, value);
      }
    },
  },
};

const { CleanForgeSidebarProvider } = require(path.resolve(__dirname, '..', 'out', 'sidebar', 'sidebar_provider.js'));
const provider = new CleanForgeSidebarProvider(context);

let renderedHtml = '';
let receiveMessageHandler;
const fakeWebview = {
  cspSource: 'vscode-webview://test',
  options: {},
  onDidReceiveMessage(handler) {
    receiveMessageHandler = handler;
    return { dispose() {} };
  },
  get html() { return renderedHtml; },
  set html(value) { renderedHtml = value; },
};
provider.resolveWebviewView({ webview: fakeWebview, show() {} });
assert.match(renderedHtml, /Connect Swagger \/ OpenAPI/, 'Initial disconnected view must render');
assert.equal(typeof receiveMessageHandler, 'function', 'Sidebar message handler must be registered');

assert.match(renderedHtml, /Generator Settings/, 'Sidebar must expose primary generator settings inside the view');
assert.match(renderedHtml, /Ignored response envelope fields/, 'Sidebar must explain response envelope ignore fields');
assert.match(renderedHtml, /lib\/app\/api_network\/api_endpoints\.dart/, 'Sidebar must show the default ApiEndpoints path');
assert.match(renderedHtml, /lib\/app\/api_network\/api_request_keys\.dart/, 'Sidebar must show the default ApiRequestKeys path');

function assertWebviewScriptsCompile(html, label) {
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  assert.ok(scripts.length > 0, `${label} must contain a webview script`);
  for (const script of scripts) new Function(script);
}
assertWebviewScriptsCompile(renderedHtml, 'Disconnected sidebar');

(async () => {
  await receiveMessageHandler({
    type: 'savePrimarySettings',
    featuresRoot: 'lib/modules',
    apiEndpointsPath: 'lib/network/api_endpoints.dart',
    apiRequestKeysPath: 'lib/network/api_request_keys.dart',
    apiEndpointPrefix: '$apiV1',
    ignoreFields: ['isSuccess', 'message', 'traceId'],
  });
  assert.equal(configurationState.get('featuresRoot'), 'lib/modules');
  assert.equal(configurationState.get('swaggerApiEndpointsPath'), 'lib/network/api_endpoints.dart');
  assert.equal(configurationState.get('swaggerApiRequestKeysPath'), 'lib/network/api_request_keys.dart');
  assert.equal(configurationState.get('swaggerApiEndpointPrefix'), '$apiV1');
  assert.deepEqual(configurationState.get('swaggerResponseEnvelopeIgnoreFields'), ['isSuccess', 'message', 'traceId']);
  assert.match(renderedHtml, /lib\/modules/, 'Saved settings must re-render inside the sidebar');
  assert.match(renderedHtml, /traceId/, 'Saved ignored fields must re-render inside the sidebar');

  assertWebviewScriptsCompile(renderedHtml, 'Sidebar after settings save');


function connection(title, operationPath, schemaName) {
  return {
    source: { kind: 'url', value: `https://example.test/${title}.json` },
    importedAt: '2026-11-21T00:00:00.000Z',
    document: {
      openapi: '3.0.4',
      info: { title, version: '1.0.0' },
      paths: {
        [operationPath]: {
          get: {
            operationId: `get${schemaName}`,
            responses: {
              '200': {
                description: 'ok',
                content: { 'application/json': { schema: { $ref: `#/components/schemas/${schemaName}` } } },
              },
            },
          },
        },
      },
      components: {
        schemas: {
          [schemaName]: { type: 'object', properties: { id: { type: 'integer' } } },
        },
      },
    },
    summary: {
      title,
      apiVersion: '1.0.0',
      specificationVersion: 'OpenAPI 3.0.4',
      specificationKind: 'openapi',
      pathCount: 1,
      operationCount: 1,
      schemaCount: 1,
      schemaNames: [schemaName],
      operations: [{ method: 'GET', path: operationPath, operationId: `get${schemaName}`, tags: [] }],
    },
  };
}

  const first = connection('First API', '/first', 'FirstModel');
  await provider.applyConnection(first, { clearSelection: true });
  assert.match(renderedHtml, /First API/, 'First successful connection must update the sidebar immediately');
  assert.match(renderedHtml, /\/first/, 'First successful connection must render its operation immediately');
  assert.match(renderedHtml, /FirstModel/, 'First successful connection must render its schema immediately');
  assertWebviewScriptsCompile(renderedHtml, 'Connected sidebar');
  assert.equal(state.has('dartCleanForge.openApiConnection'), false, 'Test requires persisted OpenAPI state to remain stale');

  const second = connection('Second API', '/second', 'SecondModel');
  await provider.applyConnection(second, { clearSelection: true });
  assert.match(renderedHtml, /Second API/, 'Second connection must replace the visible connection immediately');
  assert.match(renderedHtml, /\/second/, 'Second connection must render its operation immediately');
  assert.match(renderedHtml, /SecondModel/, 'Second connection must render its schema immediately');
  assert.match(renderedHtml, /OpenAPI Explorer/, 'Connected sidebar must expose the standalone OpenAPI Explorer');
  assert.match(renderedHtml, /class="connection-card" aria-label="OpenAPI connection"/, 'Connection summary must use the compact connection card');
  assert.match(renderedHtml, /class="connection-source"/, 'Connection source must be clearly separated from the title');
  assert.match(renderedHtml, /class="stats" aria-label="OpenAPI document summary"/, 'API, Model and Tag totals must be grouped in the summary');
  assert.match(renderedHtml, /API Runner settings/, 'Runner configuration must remain discoverable');
  const runnerSettingsTag = renderedHtml.match(/<details id="runnerSettings" class="settings-card runner-card"[^>]*>/)?.[0] || '';
  const generatorSettingsTag = renderedHtml.match(/<details id="generatorSettings" class="settings-card generator-card"[^>]*>/)?.[0] || '';
  assert.ok(runnerSettingsTag, 'Runner settings disclosure must be rendered');
  assert.ok(generatorSettingsTag, 'Generator settings disclosure must be rendered');
  assert.doesNotMatch(runnerSettingsTag, /\bopen\b/, 'Runner settings must be collapsed by default');
  assert.doesNotMatch(generatorSettingsTag, /\bopen\b/, 'Generator settings must be collapsed by default');
  assert.match(renderedHtml, /id="selectedLabel"/, 'The fixed generation bar must provide a clear selection prompt');
  assert.match(renderedHtml, /runnerSettingsOpen/, 'Runner settings disclosure state must survive Webview refreshes');
  assert.match(renderedHtml, /generatorSettingsOpen/, 'Generator settings disclosure state must survive Webview refreshes');
  assert.match(renderedHtml, /Select APIs to generate/, 'The empty selection state must explain the next action');
  assert.match(renderedHtml, /: 'APIs selected'/, 'The selection count must use a plural label when needed');
  assert.match(renderedHtml, /Inspector/, 'Connected sidebar must expose the Inspector tab');
  assert.match(renderedHtml, /All methods/, 'Connected sidebar must expose the HTTP method filter');
  assert.match(renderedHtml, /All tags/, 'Connected sidebar must expose the tag filter');
  assert.match(renderedHtml, /id="apiVisibleCount" aria-live="polite"/, 'API visibility and selection counts must be announced accessibly');
  assert.match(renderedHtml, /id="apiEmptyState"/, 'API filters must provide a dedicated no-results state');
  assert.match(renderedHtml, /id="modelEmptyState"/, 'Model search must provide a dedicated no-results state');
  assert.match(renderedHtml, /apiEmptyState\.hidden = visibleApis > 0/, 'API empty state must track the active filters');
  assert.match(renderedHtml, /modelEmptyState\.hidden = visibleModels > 0/, 'Model empty state must track the shared search');
  assert.match(renderedHtml, /No APIs match these filters/, 'API no-results copy must explain the empty list');
  assert.match(renderedHtml, /No models match this search/, 'Model no-results copy must explain the empty list');
  assert.match(renderedHtml, /id="selectVisible" type="button"/, 'Select visible must remain a clear explicit action');
  assert.match(renderedHtml, /id="clearSelection" type="button"/, 'Clear selection must be explicit');
  assert.match(renderedHtml, /function updateSelectionControls\(\)/, 'Selection actions must reflect visible and selected API counts');
  assert.match(renderedHtml, /visibleSelected === visibleRows\.length/, 'Select visible must disable when all visible APIs are already selected');
  assert.match(renderedHtml, /selectedRows\.length === 0/, 'Clear selection must disable when nothing is selected');
  assert.match(renderedHtml, /class="method method-get"/, 'HTTP methods must use method-specific visual classes');
  assert.match(renderedHtml, /\.method-post \{/, 'POST methods must have a distinct visual treatment');
  assert.match(renderedHtml, /role="tab" aria-selected="true"/, 'Explorer tabs must expose their selected state to assistive technology');
  assert.match(renderedHtml, /event\.key === 'ArrowRight'/, 'Explorer tabs must support keyboard navigation');
  assert.match(renderedHtml, /event\.key === 'Home'/, 'Explorer tabs must support Home/End keyboard navigation');
  assert.match(renderedHtml, /Browse, search and inspect without generating anything/, 'Explorer must be presented independently from generation');
  assert.doesNotMatch(renderedHtml, /First API/, 'Sidebar must not stay one connection behind');

  const ordered = connection('Ordering API', '/first', 'OrderingModel');
  ordered.document.paths['/second'] = {
    get: {
      operationId: 'getSecond',
      responses: {
        '200': {
          description: 'ok',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/OrderingModel' } } },
        },
      },
    },
  };
  ordered.summary.operations.push({ method: 'GET', path: '/second', operationId: 'getSecond', tags: [] });
  state.set('dartCleanForge.openApiConnection', ordered);
  state.set('dartCleanForge.sidebarSelectedOperations', ['GET /second']);
  await provider.applyConnection(ordered);
  const selectedApiIndex = renderedHtml.indexOf('data-key="GET /second"');
  const unselectedApiIndex = renderedHtml.indexOf('data-key="GET /first"');
  assert.ok(selectedApiIndex >= 0 && unselectedApiIndex >= 0, 'Both APIs must be present in the View');
  assert.ok(selectedApiIndex < unselectedApiIndex, 'Selected APIs must be rendered before unselected APIs');
  assert.match(renderedHtml, /function sortApiListBySelection\(\)/, 'Selection changes must re-sort the API list');

  // Also cover the case where a connection is applied before the webview is first resolved.
  const unopened = new CleanForgeSidebarProvider(context);
  const third = connection('Pre-open API', '/pre-open', 'PreOpenModel');
  await unopened.applyConnection(third, { clearSelection: true });
  let unopenedHtml = '';
  unopened.resolveWebviewView({
    webview: {
      cspSource: 'vscode-webview://test',
      options: {},
      onDidReceiveMessage() { return { dispose() {} }; },
      get html() { return unopenedHtml; },
      set html(value) { unopenedHtml = value; },
    },
    show() {},
  });
  assert.match(unopenedHtml, /Pre-open API/, 'A connection made before opening the sidebar must render on first reveal');

  console.log('SIDEBAR_REFRESH_SMOKE_OK');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
