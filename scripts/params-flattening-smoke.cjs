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
const useCase = file('domain/use_cases/post_user_use_case.dart');
const params = file('param/user_param.dart');

assert.match(provider, /required UserParams param/);
assert.match(provider, /params: param/);
assert.match(provider, /import ['"][^'"]*user_param\.dart['"];?/);
for (const generated of [repository, repositoryImpl]) {
  assert.match(generated, /required UserParams param/);
}

assert.match(provider, /'name': param\.name/);
assert.match(provider, /if \(param\.age != null\) 'age': param\.age/);
assert.match(provider, /if \(param\.active != null\) 'active': param\.active/);
assert.match(provider, /body: <String, Object\?>\{/);
const configStart = provider.indexOf('dioConfig: DioConfig(');
const configEnd = provider.indexOf('),\n      body:', configStart);
assert.ok(configStart >= 0 && configEnd > configStart, 'body must follow the closed DioConfig argument');
assert.doesNotMatch(provider.slice(configStart, configEnd), /\bbody:/);

assert.match(repositoryImpl, /apiProvider\.createUser\(\s*param: param/);
assert.match(useCase, /class PostUserUseCase/);
assert.match(useCase, /call\(UserParams param\)/);
assert.match(useCase, /createUser\(\s*param: param/);

// Params flows unchanged through UseCase -> Repository -> RepositoryImpl -> API Provider.
assert.match(useCase, /class PostUserUseCase/);
assert.match(useCase, /call\(UserParams param\)/);
assert.match(params, /class UserParams/);


const singleInputDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Single input regression', version: '1.0.0' },
  paths: {
    '/vehicles/{vehicleId}': {
      get: {
        operationId: 'getVehicle',
        parameters: [
          { name: 'vehicleId', in: 'path', required: true, schema: { type: 'integer' } },
        ],
        responses: { '200': { description: 'OK' } },
      },
    },
  },
}));
const singleInputPlan = generateOpenApiFeature(
  singleInputDocument,
  getOpenApiSummary(singleInputDocument).operations,
  { featureName: 'vehicles' },
);
const singleProvider = singleInputPlan.files.find((item) => item.relativePath === 'data/datasources/vehicles_api_provider.dart')?.content ?? '';
const singleEndpoint = singleInputPlan.files.find((item) => item.strategy === 'apiEndpoints')?.apiEndpointsPatch?.members.join('\n') ?? '';
assert.match(singleProvider, /getVehicle\(\{\s*required int vehicleId,/);
assert.match(singleProvider, /ApiEndpoints\.vehicles\.vehicle\(\s*vehicleId: vehicleId/);
assert.doesNotMatch(singleProvider, /VehicleParams|params: param/);
assert.match(singleEndpoint, /String vehicle\(\{required int vehicleId\}\)/);
assert.doesNotMatch(singleInputPlan.files.map((item) => item.relativePath).join('\n'), /vehicle_param\.dart/);

console.log('PARAMS_FLATTENING_SMOKE_OK multi-input-params-flow=true single-input-direct=true body-outside-dio-config=true');
