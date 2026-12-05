const assert = require('node:assert/strict');
const { parseOpenApiDocument, getOpenApiSummary } = require('../out/openapi/openapi');
const { generateOpenApiFeature } = require('../out/openapi/feature_generator');

const document = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Params flattening regression', version: '1.0.0' },
  paths: {
    '/users': {
      post: {
        operationId: 'createUser',
        parameters: [
          { name: 'tenantId', in: 'query', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name'],
                properties: {
                  name: { type: 'string' },
                  age: { type: 'integer' },
                  active: { type: 'boolean' },
                },
              },
            },
          },
        },
        responses: { '204': { description: 'Created' } },
      },
    },
  },
}));

const plan = generateOpenApiFeature(
  document,
  getOpenApiSummary(document).operations,
  { featureName: 'users' },
);
const file = (path) => plan.files.find((item) => item.relativePath === path)?.content ?? '';
const provider = file('data/datasources/users_api_provider.dart');
const repository = file('domain/repositories/users_repository.dart');
const repositoryImpl = file('data/repositories_impl/users_repository_impl.dart');
const useCase = file('domain/usecases/create_user_usecase.dart');
const params = file('param/user_param.dart');

for (const generated of [provider, repository, repositoryImpl]) {
  assert.match(generated, /required String tenantId/);
  assert.match(generated, /required String name/);
  assert.match(generated, /int\? age/);
  assert.match(generated, /bool\? active/);
  assert.doesNotMatch(generated, /UserParams param/);
}

assert.match(provider, /'name': name/);
assert.match(provider, /if \(age != null\) 'age': age/);
assert.match(provider, /if \(active != null\) 'active': active/);
assert.match(provider, /dioConfig: DioConfig\([\s\S]*?\),\s*body: \{/);
const configStart = provider.indexOf('dioConfig: DioConfig(');
const configEnd = provider.indexOf('),\n      body:', configStart);
assert.ok(configStart >= 0 && configEnd > configStart, 'body must follow the closed DioConfig argument');
assert.doesNotMatch(provider.slice(configStart, configEnd), /\bbody:/);

assert.match(repositoryImpl, /apiProvider\.createUser\(\s*tenantId: tenantId,[\s\S]*name: name,[\s\S]*age: age,[\s\S]*active: active,/);
assert.match(useCase, /tenantId: param\.tenantId/);
assert.match(useCase, /name: param\.name/);
assert.match(useCase, /age: param\.age/);
assert.match(useCase, /active: param\.active/);

// The Params value remains only as the single input accepted by the generic UseCase base.
assert.match(useCase, /call\(UserParams param\)/);
assert.match(params, /class UserParams/);

console.log('PARAMS_FLATTENING_SMOKE_OK direct-named-arguments=true body-outside-dio-config=true');
