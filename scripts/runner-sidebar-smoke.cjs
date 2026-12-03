const assert = require('node:assert/strict');
const http = require('node:http');
const Module = require('node:module');

(async () => {
  const state = new Map();
  const secrets = new Map();
  const posted = [];
  let receiveMessage;
  let clipboardText = '';

  const vscodeStub = {
    window: {
      showWarningMessage: async () => undefined,
      showInformationMessage: async () => undefined,
      setStatusBarMessage: async () => undefined,
    },
    commands: { executeCommand: async () => undefined },
    env: { clipboard: { writeText: async value => { clipboardText = value; } } },
    workspace: {
      workspaceFolders: [{ uri: { toString: () => 'file:///workspace' } }],
      getConfiguration() {
        return {
          get(_key, fallback) { return fallback; },
          update: async () => undefined,
        };
      },
    },
  };

  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    if (request === 'vscode') return vscodeStub;
    return originalLoad.call(this, request, parent, isMain);
  };

  let captured;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      captured = { url: req.url, method: req.method, headers: req.headers, body };
      res.statusCode = 200;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ data: { roleId: 42, title: 'Supervisor' }, statusCode: 0 }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const document = {
    openapi: '3.0.4',
    info: { title: 'Sidebar Runner', version: '1' },
    servers: [{ url: `http://127.0.0.1:${port}/api/client/` }],
    security: [{ bearerAuth: [] }],
    paths: {
      '/Access/EditRole/{roleId}': {
        put: {
          operationId: 'editRole',
          parameters: [
            { name: 'roleId', in: 'path', required: true, schema: { type: 'integer', example: 42 } },
            { name: 'notify', in: 'query', schema: { type: 'boolean', default: true } },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { title: { type: 'string', example: 'Supervisor' } },
                },
              },
            },
          },
          responses: { '200': { description: 'OK' } },
        },
      },
    },
    components: { schemas: {} },
  };
  const summary = {
    title: 'Sidebar Runner', apiVersion: '1', specificationVersion: 'OpenAPI 3.0.4', specificationKind: 'openapi',
    pathCount: 1, operationCount: 1, schemaCount: 0, schemaNames: [],
    operations: [{ method: 'PUT', path: '/Access/EditRole/{roleId}', operationId: 'editRole', tags: [] }],
  };
  state.set('dartCleanForge.openApiConnection', {
    source: { kind: 'url', value: `http://127.0.0.1:${port}/openapi.json` },
    importedAt: new Date().toISOString(),
    document,
    summary,
  });

  const context = {
    subscriptions: [],
    workspaceState: {
      get(key) { return state.get(key); },
      async update(key, value) { value === undefined ? state.delete(key) : state.set(key, value); },
    },
    secrets: {
      async get(key) { return secrets.get(key); },
      async store(key, value) { secrets.set(key, value); },
      async delete(key) { secrets.delete(key); },
    },
  };

  const { CleanForgeSidebarProvider } = require('../out/sidebar/sidebar_provider.js');
  const provider = new CleanForgeSidebarProvider(context);
  let html = '';
  const webview = {
    cspSource: 'vscode-webview://runner-test',
    options: {},
    onDidReceiveMessage(handler) { receiveMessage = handler; return { dispose() {} }; },
    async postMessage(message) { posted.push(message); return true; },
    get html() { return html; },
    set html(value) { html = value; },
  };
  provider.resolveWebviewView({ webview, show() {} });
  await new Promise(resolve => setImmediate(resolve));

  assert.match(html, /API Runner/);
  assert.match(html, /Try API/);
  assert.match(html, /jumpToTryApi/, 'API Inspector must expose a visible Try API shortcut');
  assert.match(html, /manageRunnerToken/, 'API Inspector must expose a token-management shortcut');
  assert.match(html, /tryApiSection/, 'Try API must be a dedicated, directly reachable panel');
  assert.match(html, /Execute request/, 'The request action must be explicit');
  assert.match(html, /Attach Bearer token/);
  assert.match(html, /Manage token/);
  assert.match(html, /Load into form/);
  assert.match(html, /loadSavedRequest.*disabled/s, 'Load preset starts disabled until a preset is selected');
  assert.match(html, /loadSavedRequest'\)\.disabled = !hasSelected/, 'Selecting a preset enables Load');
  assert.match(html, /Run again/);
  assert.match(html, /Save preset/);
  assert.match(html, /No presets saved for this API yet/);
  assert.match(html, /Delete selected/);
  assert.match(html, /Load puts the request values back into Try API/);
  assert.match(html, /history-actions button/);
  assert.match(html, /Favorites only/);
  assert.match(html, /History/);
  assert.match(html, /Saved requests/);
  assert.match(html, /Copy cURL/);
  assert.match(html, /Generate sample/);
  assert.match(html, /function validateRunnerForm/);
  assert.match(html, /tryApiValidation/);
  assert.match(html, /aria-invalid/);
  assert.match(html, /Request body must be valid JSON/);
  assert.match(html, /Executing…/);
  assert.match(html, /Response received/);
  assert.match(html, /section-count/);
  assert.match(html, /response-success/);
  assert.match(html, /<details class=\"inspect-section\"/);
  const script = html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script, 'Webview script missing');
  new Function(script);

  await receiveMessage({
    type: 'saveRunnerSettings',
    baseUrl: `http://127.0.0.1:${port}/api/client`,
    token: 'saved-secret',
  });
  assert.equal([...secrets.values()][0], 'saved-secret');

  await receiveMessage({
    type: 'executeApi',
    operationKey: 'PUT /Access/EditRole/{roleId}',
    baseUrl: `http://127.0.0.1:${port}/api/client`,
    parameters: [
      { name: 'roleId', location: 'path', value: '42' },
      { name: 'notify', location: 'query', value: 'true' },
    ],
    bodyText: JSON.stringify({ title: 'Supervisor' }),
    contentType: 'application/json',
    useToken: true,
    token: '',
  });

  assert.equal(captured.url, '/api/client/Access/EditRole/42?notify=true');
  assert.equal(captured.headers.authorization, 'Bearer saved-secret');
  const resultMessage = posted.find(item => item.type === 'tryApiResult');
  assert.ok(resultMessage?.result, 'Runner result was not posted back to Webview');
  assert.equal(resultMessage.result.status, 200);
  assert.match(resultMessage.result.innerDataText, /Supervisor/);
  const history = state.get('dartCleanForge.apiRunnerHistory');
  assert.equal(history.length, 1);
  assert.equal(history[0].operationKey, 'PUT /Access/EditRole/{roleId}');
  assert.equal(history[0].bodyText, JSON.stringify({ title: 'Supervisor' }));
  assert.equal(Object.prototype.hasOwnProperty.call(history[0], 'token'), false);

  await receiveMessage({ type: 'toggleFavorite', operationKey: 'PUT /Access/EditRole/{roleId}', favorite: true });
  assert.deepEqual(state.get('dartCleanForge.apiRunnerFavorites'), ['PUT /Access/EditRole/{roleId}']);

  await receiveMessage({
    type: 'saveRequest',
    name: 'Supervisor role',
    operationKey: 'PUT /Access/EditRole/{roleId}',
    baseUrl: `http://127.0.0.1:${port}/api/client`,
    parameters: [{ name: 'roleId', location: 'path', value: '42' }],
    bodyText: JSON.stringify({ title: 'Supervisor' }),
    contentType: 'application/json',
    useToken: true,
  });
  const saved = state.get('dartCleanForge.apiRunnerSavedRequests');
  assert.equal(saved.length, 1);
  assert.equal(saved[0].name, 'Supervisor role');
  assert.equal(Object.prototype.hasOwnProperty.call(saved[0], 'token'), false);

  await receiveMessage({
    type: 'copyCurl',
    operationKey: 'PUT /Access/EditRole/{roleId}',
    baseUrl: `http://127.0.0.1:${port}/api/client`,
    parameters: [{ name: 'roleId', location: 'path', value: '42' }],
    bodyText: JSON.stringify({ title: 'Supervisor' }),
    contentType: 'application/json',
    useToken: true,
    token: '',
  });
  assert.match(clipboardText, /curl -X PUT/);
  assert.match(clipboardText, /authorization: Bearer saved-secret/i);

  await receiveMessage({ type: 'clearHistory' });
  assert.deepEqual(state.get('dartCleanForge.apiRunnerHistory'), []);
  assert.ok(posted.some(item => item.type === 'runnerCollectionsChanged'));
  console.log('RUNNER_SIDEBAR_SMOKE_OK');
  server.close();
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
