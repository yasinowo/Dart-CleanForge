const assert = require('node:assert/strict');
const { parseOpenApiDocument, getOpenApiSummary } = require('../out/openapi/openapi');
const { generateOpenApiFeature } = require('../out/openapi/feature_generator');
const { mergeApiRequestKeysSource, renderApiRequestKeysSource } = require('../out/openapi/api_request_keys_merge');

const document = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Request keys regression', version: '1.0.0' },
  paths: {
    '/lounge/{loungeId}/shifts/by-vehicle/{vehicleId}': {
      get: {
        operationId: 'getLoungeLoungeIdShiftsByVehicleVehicleId',
        parameters: [
          { name: 'loungeId', in: 'path', required: true, schema: { type: 'integer' } },
          { name: 'vehicleId', in: 'path', required: true, schema: { type: 'integer' } },
        ],
        responses: { '200': { description: 'OK', content: { 'application/json': { schema: { type: 'string' } } } } },
      },
    },
  },
}));

const plan = generateOpenApiFeature(document, getOpenApiSummary(document).operations, {
  featureName: 'terminal_shift',
});
const file = (path) => plan.files.find((item) => item.relativePath === path)?.content ?? '';
const provider = file('data/datasources/terminal_shift_api_provider.dart');
const repository = file('domain/repositories/terminal_shift_repository.dart');
const repositoryImpl = file('data/repositories_impl/terminal_shift_repository_impl.dart');
const useCase = file('domain/usecases/get_lounge_lounge_id_shifts_by_vehicle_vehicle_id_usecase.dart');
const params = file('param/lounge_lounge_id_shifts_by_vehicle_vehicle_id_param.dart');
const registryFile = plan.files.find((item) => item.strategy === 'apiRequestKeys');

assert.match(useCase, /call\(LoungeLoungeIdShiftsByVehicleVehicleIdParams param\)/);
assert.match(useCase, /getLoungeLoungeIdShiftsByVehicleVehicleId\(\s*param: param/);
assert.match(repository, /required LoungeLoungeIdShiftsByVehicleVehicleIdParams param/);
assert.match(repositoryImpl, /required LoungeLoungeIdShiftsByVehicleVehicleIdParams param/);
assert.match(repositoryImpl, /param: param/);
assert.match(provider, /required LoungeLoungeIdShiftsByVehicleVehicleIdParams param/);
assert.match(provider, /key: ApiRequestKeys\.terminalShift\.loungeLoungeIdShiftsByVehicleVehicleId/);
assert.match(params, /final int loungeId;/);
assert.match(params, /final int vehicleId;/);
assert.match(provider, /params: param/);
assert.match(provider, /import ['"][^'"]*lounge_lounge_id_shifts_by_vehicle_vehicle_id_param\.dart['"];?/);
assert.equal(registryFile.relativePath, 'lib/app/api_network/api_request_keys.dart');
assert.match(registryFile.apiRequestKeysPatch.members.join('\n'), /String get loungeLoungeIdShiftsByVehicleVehicleId => 'terminal_shift-lounge-lounge-id-shifts-by-vehicle-vehicle-id';/);

const createdRegistry = renderApiRequestKeysSource(registryFile.apiRequestKeysPatch);
assert.match(createdRegistry, /static const TerminalShift terminalShift = TerminalShift\(\);/);
assert.match(createdRegistry, /String get loungeLoungeIdShiftsByVehicleVehicleId/);

const existingRegistry = `final class ApiRequestKeys {\n  const ApiRequestKeys._();\n  static const Splash splash = Splash();\n}\n\nfinal class Splash {\n  const Splash();\n  String get checkUpdate => 'splash-common-app-check-update-1-(version)';\n}\n`;
const merged = mergeApiRequestKeysSource(existingRegistry, registryFile.apiRequestKeysPatch);
assert.equal(merged.error, undefined);
assert.match(merged.content, /static const Splash splash = Splash\(\);/);
assert.match(merged.content, /static const TerminalShift terminalShift = TerminalShift\(\);/);
assert.match(merged.content, /checkUpdate => 'splash-common-app-check-update-1-\(version\)'/);
const mergedAgain = mergeApiRequestKeysSource(merged.content, registryFile.apiRequestKeysPatch);
assert.equal(mergedAgain.content, merged.content);

console.log('REQUEST_KEYS_SMOKE_OK params-flow-through-provider=true grouped-registry=true merge-idempotent=true');
