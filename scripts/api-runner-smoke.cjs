const assert = require('node:assert/strict');
const http = require('node:http');
const { buildOpenApiCurlCommand, executeOpenApiOperation, inferOpenApiBaseUrl, validateOpenApiResponse } = require('../out/openapi/api_runner.js');

(async () => {
  let captured;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      captured = { url: req.url, method: req.method, headers: req.headers, body };
      res.statusCode = 200;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ data: { id: 7, title: 'Admin' }, statusCode: 0, message: 'ok' }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const operation = { method: 'PUT', path: '/Access/EditRole/{roleId}', tags: [] };
  const document = {
    openapi: '3.0.4',
    info: { title: 'Runner Smoke', version: '1' },
    servers: [{ url: `http://127.0.0.1:${port}/api/client/` }],
    paths: {
      '/Access/EditRole/{roleId}': {
        put: {
          responses: {
            '200': {
              description: 'OK',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['data', 'statusCode'],
                    properties: {
                      data: {
                        type: 'object',
                        required: ['id', 'title'],
                        properties: { id: { type: 'integer' }, title: { type: 'string' } },
                      },
                      statusCode: { type: 'integer' },
                      message: { type: 'string' },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
  const source = { kind: 'url', value: `http://127.0.0.1:${port}/openapi.json` };
  const baseUrl = inferOpenApiBaseUrl(document, source);
  assert.equal(baseUrl, `http://127.0.0.1:${port}/api/client`);

  const options = {
    document,
    source,
    operation,
    baseUrl,
    parameters: [
      { name: 'roleId', location: 'path', value: '7' },
      { name: 'verbose', location: 'query', value: 'true' },
      { name: 'x-client', location: 'header', value: 'cleanforge' },
    ],
    bodyText: JSON.stringify({ title: 'Admin' }),
    contentType: 'application/json',
    bearerToken: 'secret-token',
  };
  const result = await executeOpenApiOperation(options);

  assert.equal(captured.method, 'PUT');
  assert.equal(captured.url, '/api/client/Access/EditRole/7?verbose=true');
  assert.equal(captured.headers.authorization, 'Bearer secret-token');
  assert.equal(captured.headers['x-client'], 'cleanforge');
  assert.deepEqual(JSON.parse(captured.body), { title: 'Admin' });
  assert.equal(result.status, 200);
  assert.match(result.bodyText, /"statusCode": 0/);
  assert.equal(result.innerDataText, JSON.stringify({ id: 7, title: 'Admin' }, null, 2));
  assert.equal(result.validation.status, 'match');

  const mismatch = validateOpenApiResponse(document, operation, 200, 'application/json', {
    data: { id: 'wrong' }, statusCode: 0,
  });
  assert.equal(mismatch.status, 'mismatch');
  assert.ok(mismatch.issues.some(issue => issue.path === '$.data.id' && /integer/.test(issue.message)));
  assert.ok(mismatch.issues.some(issue => issue.path === '$.data.title' && /missing/.test(issue.message)));

  const curl = buildOpenApiCurlCommand(options);
  assert.match(curl, /^curl -X PUT /);
  assert.match(curl, /authorization: Bearer secret-token/i);
  assert.match(curl, /Access\/EditRole\/7\?verbose=true/);
  assert.match(curl, /--data-raw/);

  console.log(`API_RUNNER_SMOKE_OK status=${result.status} validation=${result.validation.status} base=${baseUrl}`);
  server.close();
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
