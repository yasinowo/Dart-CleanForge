const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildSidebarOpenApiData } = require('../out/sidebar/sidebar_data');
const { getOpenApiSummary, parseOpenApiDocument } = require('../out/openapi/openapi');

const document = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Response preview smoke', version: '1.0.0' },
  paths: {
    '/explicit': { get: { operationId: 'explicit', responses: {
      '200': { description: 'Documented response', content: { 'application/json': {
        example: { id: 21, name: 'Ada' },
      } } },
    } } },
    '/named-example': { get: { operationId: 'namedExample', responses: {
      '200': { description: 'Named example', content: { 'application/json': {
        examples: { success: { $ref: '#/components/examples/SuccessPayload' } },
      } } },
    } } },
    '/generated': { get: { operationId: 'generated', responses: {
      '200': { description: 'Schema response', content: { 'application/json': {
        schema: { $ref: '#/components/schemas/User' },
      } } },
    } } },
    '/empty': { get: { operationId: 'empty', responses: { '204': { description: 'No content' } } } },
  },
  components: {
    examples: { SuccessPayload: { summary: 'Success example', value: { ok: true, count: 3 } } },
    schemas: { User: { type: 'object', properties: {
      id: { type: 'integer' }, name: { type: 'string' }, active: { type: 'boolean' },
    } } },
  },
}));
const data = buildSidebarOpenApiData(document, getOpenApiSummary(document));
const explicit = data.operations.find((item) => item.key === 'GET /explicit').responses[0].examples[0];
assert.equal(explicit.source, 'documented');
assert.deepEqual(JSON.parse(explicit.value), { id: 21, name: 'Ada' });
const named = data.operations.find((item) => item.key === 'GET /named-example').responses[0].examples[0];
assert.equal(named.source, 'documented');
assert.equal(named.name, 'success');
assert.equal(named.summary, 'Success example');
assert.deepEqual(JSON.parse(named.value), { ok: true, count: 3 });
const generated = data.operations.find((item) => item.key === 'GET /generated').responses[0].examples[0];
assert.equal(generated.source, 'generated');
assert.deepEqual(JSON.parse(generated.value), { id: 0, name: 'string', active: false });
assert.deepEqual(data.operations.find((item) => item.key === 'GET /empty').responses[0].examples, []);

const swagger2 = parseOpenApiDocument(JSON.stringify({
  swagger: '2.0',
  info: { title: 'Swagger 2 response preview', version: '1.0.0' },
  paths: { '/legacy': { get: { operationId: 'legacy', responses: {
    '200': { description: 'Legacy example', schema: { type: 'object', properties: { id: { type: 'integer' } } },
      examples: { 'application/json': { id: 7 } } },
  } } } },
}));
const legacyResponse = buildSidebarOpenApiData(swagger2, getOpenApiSummary(swagger2)).operations[0].responses[0];
assert.equal(legacyResponse.examples[0].source, 'documented');
assert.deepEqual(JSON.parse(legacyResponse.examples[0].value), { id: 7 });

const providerSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'sidebar', 'sidebar_provider.ts'), 'utf8');
assert.match(providerSource, /Preview response/);
assert.match(providerSource, /Copy example/);
assert.match(providerSource, /not a live server response/);
console.log('RESPONSE_PREVIEW_SMOKE_OK inline=1 referenced=1 generated=1 swagger2=1 no-body=1 no-try-api=true');
