const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const Module = require('node:module');

(async () => {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    if (req.url === '/swagger/index.html') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(`<!doctype html><html><body><div id="swagger-ui"></div><script src="./swagger-initializer.js"></script></body></html>`);
      return;
    }
    if (req.url === '/swagger/swagger-initializer.js') {
      res.writeHead(200, { 'content-type': 'application/javascript' });
      res.end(`window.ui = SwaggerUIBundle({ url: "./v1/swagger.json", dom_id: '#swagger-ui' });`);
      return;
    }
    if (req.url === '/swagger/v1/swagger.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        openapi: '3.0.3',
        info: { title: 'Resolved UI API', version: '1.0.0' },
        paths: { '/ping': { get: { operationId: 'ping', responses: { '200': { description: 'ok' } } } } },
        components: { schemas: { Ping: { type: 'object', properties: { ok: { type: 'boolean' } } } } },
      }));
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const swaggerUiUrl = `http://127.0.0.1:${port}/swagger/index.html`;

  const messages = { info: [], error: [] };
  const vscodeStub = {
    workspace: {
      workspaceFolders: [{ uri: { fsPath: '/tmp/project' } }],
      fs: { readFile: async () => { throw new Error('not used'); } },
    },
    window: {
      showQuickPick: async () => ({ label: 'Connect from URL', value: 'url' }),
      showInputBox: async () => swaggerUiUrl,
      showOpenDialog: async () => undefined,
      showInformationMessage: async (message) => { messages.info.push(message); return undefined; },
      showErrorMessage: async (message) => { messages.error.push(message); return undefined; },
    },
    QuickPickItemKind: { Separator: -1 },
    Uri: { parse(value) { return { toString: () => value }; } },
  };

  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    if (request === 'vscode') return vscodeStub;
    return originalLoad.call(this, request, parent, isMain);
  };

  const state = new Map();
  const context = {
    workspaceState: {
      get(key) { return state.get(key); },
      async update(key, value) { state.set(key, value); },
    },
  };

  try {
    const connection = require(path.resolve(__dirname, '..', 'out', 'openapi', 'connection.js'));
    const result = await connection.connectOpenApi(context, { openBrowserAfterConnect: false });
    assert.ok(result, `Connection failed: ${messages.error.join(' | ')}`);
    assert.equal(result.summary.title, 'Resolved UI API');
    assert.equal(result.summary.operationCount, 1);
    assert.equal(result.source.value, swaggerUiUrl, 'Original Swagger UI URL should remain the refresh source');
    assert.deepEqual(requests, [
      '/swagger/index.html',
      '/swagger/swagger-initializer.js',
      '/swagger/v1/swagger.json',
    ]);
    assert.equal(messages.error.length, 0, messages.error.join(' | '));
    console.log('SWAGGER_UI_SMOKE_OK', requests.join(' -> '));
  } finally {
    Module._load = originalLoad;
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
