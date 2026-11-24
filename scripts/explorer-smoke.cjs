const assert = require('node:assert/strict');
const { getOpenApiSummary } = require('../out/openapi/openapi.js');
const { buildSidebarOpenApiData } = require('../out/sidebar/sidebar_data.js');

const document = {
  openapi: '3.0.4',
  info: { title: 'Explorer Smoke API', version: '1.0.0' },
  paths: {
    '/users/{id}': {
      get: {
        operationId: 'getUser',
        summary: 'Get user',
        tags: ['Users'],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'integer' } },
          { name: 'expand', in: 'query', schema: { type: 'boolean' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/UserEnvelope' } } },
          },
          '404': { description: 'Not found' },
        },
      },
    },
    '/users': {
      post: {
        operationId: 'createUser',
        tags: ['Users'],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateUser' } } },
        },
        responses: {
          '201': {
            description: 'Created',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/User' } } },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      User: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          profile: { $ref: '#/components/schemas/Profile' },
        },
      },
      Profile: { type: 'object', properties: { name: { type: 'string' } } },
      UserEnvelope: {
        type: 'object',
        properties: {
          data: { $ref: '#/components/schemas/User' },
          statusCode: { type: 'integer' },
        },
      },
      CreateUser: {
        type: 'object',
        required: ['name'],
        properties: { name: { type: 'string' } },
      },
    },
  },
};

const data = buildSidebarOpenApiData(document, getOpenApiSummary(document));
assert.deepEqual(data.methods, ['GET', 'POST']);
assert.deepEqual(data.tags, ['Users']);

const getUser = data.operations.find((item) => item.key === 'GET /users/{id}');
assert.ok(getUser, 'GET operation missing');
assert.ok(getUser.parameters.some((item) => item.name === 'id' && item.location === 'path' && item.required));
assert.ok(getUser.responses.find((item) => item.status === '200')?.schemaNames.includes('UserEnvelope'));
assert.deepEqual(getUser.schemaNames, ['UserEnvelope']);

const createUser = data.operations.find((item) => item.key === 'POST /users');
assert.ok(createUser?.requestBody?.required);
assert.ok(createUser.requestBody.schemaNames.includes('CreateUser'));

const user = data.schemas.find((item) => item.name === 'User');
assert.ok(user?.referencedSchemas.includes('Profile'));
assert.ok(user?.usedByOperations.some((item) => item.key === 'POST /users'));
assert.ok(!user?.usedByOperations.some((item) => item.key === 'GET /users/{id}'));
const envelope = data.schemas.find((item) => item.name === 'UserEnvelope');
assert.ok(envelope?.referencedSchemas.includes('User'));
assert.ok(envelope?.usedByOperations.some((item) => item.key === 'GET /users/{id}'));

const profile = data.schemas.find((item) => item.name === 'Profile');
assert.ok(profile?.referencedBySchemas.includes('User'));

console.log(`EXPLORER_SMOKE_OK operations=${data.operations.length} models=${data.schemas.length} tags=${data.tags.length}`);
