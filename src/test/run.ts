import * as assert from 'node:assert/strict';
import { generateDartFiles } from '../generator/dart_generator';
import { sanitizeJsonText } from '../generator/schema_parser';
import { toCamelCase, toEntityFileName, toModelFileName, toPascalCase } from '../generator/naming';
import { GeneratorOptions, ParserOptions } from '../generator/types';
import { renderFeatureTemplates } from '../templates/feature_templates';
import { generateOpenApiFeature } from '../openapi/feature_generator';
import { extractDartClassMember, hashDartMember, isUnmodifiedGeneratedFile, mergeDartClassMembers, mergeDartMethodBody } from '../openapi/safe_merge';
import { buildSidebarOpenApiData, getOperationSelectionKey } from '../sidebar/sidebar_data';
import { mergeApiEndpointsSource } from '../openapi/api_endpoints_merge';
import { mergeApiRequestKeysSource, renderApiRequestKeysSource } from '../openapi/api_request_keys_merge';
import {
  collectOpenApiSchemaSearchTerms,
  describeOpenApiSchemaType,
  getOpenApiOperationDefinition,
  getOpenApiSchemaProperties,
  getOpenApiSchemas,
  getOpenApiSummary,
  parseOpenApiDocument,
} from '../openapi/openapi';

const appConfigJson = `{
  "data": {
    "isActive": false,
    "checkRoot": false,
    "emergencyMessage": "<p>&nbsp;test</p>",
    "signUpTutorialUrl": "test",
    "isLocationActive": true,
    "locationTimeOut": 5,
    "newVersionUrl": "https://api.example.com/apps/",
    "enabledDirectDownload": true,
  },
}`;

const parserOptions: ParserOptions = {
  nullableByDefault: false,
  objectFieldsNullable: true,
  listFieldsNullable: false,
  nestedDataFieldStyle: 'preserve',
  fieldNameOverrides: {},
  classNameOverrides: {},
  emptyListItemType: 'dynamic',
  sampleJsonMode: 'dataData',
  sampleJsonPath: 'data',
  inferDateTime: false,
  rootArrayFieldName: 'items',
  sortFieldsAlphabetically: false,
};

const generatorOptions: GeneratorOptions = {
  modelSuffix: 'Model',
  entitySuffix: 'Entity',
  rootParserMode: 'map',
  useDataDataWrapper: false,
  dataWrapperFunction: 'dataData',
  entityImport: '../../domain/entities/app_config_entity.dart',
  dataConverterImport: '../../../../core/utils/data_converter.dart',
  useConstConstructors: true,
  generateMapFactory: false,
  generateToJson: false,
  fileHeader: '',
};

assert.doesNotThrow(() => JSON.parse(sanitizeJsonText(appConfigJson)));

const openApiYaml = `
openapi: "3.0.3"
info:
  title: Demo API
  version: "1.2.0"
paths:
  /users:
    get:
      operationId: listUsers
      summary: List users
      tags:
        - Users
    post:
      operationId: createUser
  /users/{id}:
    get:
      summary: Get user
components:
  schemas:
    User:
      type: object
      description: A user record
      required: [id]
      properties:
        id:
          type: integer
        profile:
          $ref: '#/components/schemas/Profile'
    Profile:
      type: object
      properties:
        displayName:
          type: string
`;
const openApiDocument = parseOpenApiDocument(openApiYaml);
const openApiSummary = getOpenApiSummary(openApiDocument);
assert.equal(openApiSummary.title, 'Demo API');
assert.equal(openApiSummary.specificationVersion, 'OpenAPI 3.0.3');
assert.equal(openApiSummary.pathCount, 2);
assert.equal(openApiSummary.operationCount, 3);
assert.deepEqual(openApiSummary.schemaNames, ['Profile', 'User']);
assert.equal(openApiSummary.operations[0]?.operationId, 'listUsers');
assert.equal(Object.keys(getOpenApiSchemas(openApiDocument)).length, 2);
assert.deepEqual(collectOpenApiSchemaSearchTerms(openApiDocument, getOpenApiSchemas(openApiDocument).User), ['displayName', 'id', 'profile', 'Profile']);
assert.equal(
  getOpenApiOperationDefinition(openApiDocument, openApiSummary.operations[0]!)?.operationId,
  'listUsers',
);
assert.equal(describeOpenApiSchemaType({ type: 'array', items: { type: 'string' } }), 'array<string>');
assert.deepEqual(getOpenApiSchemaProperties(getOpenApiSchemas(openApiDocument).User), [
  { name: 'id', type: 'integer', required: true },
  { name: 'profile', type: 'Profile', required: false },
]);

const sidebarData = buildSidebarOpenApiData(openApiDocument, openApiSummary);
assert.equal(sidebarData.operations.length, 3);
assert.equal(sidebarData.schemas.length, 2);
assert.equal(getOperationSelectionKey(openApiSummary.operations[0]!), 'GET /users');
assert.match(sidebarData.operations.find((item) => item.key === 'GET /users')?.searchText ?? '', /users/);
assert.match(sidebarData.schemas.find((item) => item.name === 'User')?.searchText ?? '', /profile/);
assert.equal(sidebarData.schemas.find((item) => item.name === 'User')?.properties[0]?.name, 'id');

// Inspector response previews are derived from the OpenAPI contract and do not require Try API.
const responsePreviewDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Response previews', version: '1.0.0' },
  paths: {
    '/explicit': { get: { operationId: 'getExplicit', responses: {
      '200': { description: 'Documented response', content: { 'application/json': {
        schema: { type: 'object', properties: { id: { type: 'integer' } } },
        example: { id: 42 },
      } } },
    } } },
    '/named-example': { get: { operationId: 'getNamedExample', responses: {
      '200': { description: 'Named example', content: { 'application/json': {
        examples: { success: { $ref: '#/components/examples/SuccessPayload' } },
      } } },
    } } },
    '/generated': { get: { operationId: 'getGenerated', responses: {
      '200': { description: 'Schema-only response', content: { 'application/json': {
        schema: { $ref: '#/components/schemas/PreviewUser' },
      } } },
    } } },
    '/empty': { get: { operationId: 'getEmpty', responses: { '204': { description: 'No content' } } } },
  },
  components: {
    examples: { SuccessPayload: { summary: 'Successful response', value: { ok: true, count: 3 } } },
    schemas: {
      PreviewUser: { type: 'object', required: ['id'], properties: {
        id: { type: 'integer' }, name: { type: 'string' }, active: { type: 'boolean' },
        tags: { type: 'array', items: { type: 'string' } },
      } },
    },
  },
}));
const responsePreviewData = buildSidebarOpenApiData(
  responsePreviewDocument,
  getOpenApiSummary(responsePreviewDocument),
);
const explicitPreview = responsePreviewData.operations.find((item) => item.key === 'GET /explicit')?.responses[0]?.examples[0];
assert.equal(explicitPreview?.source, 'documented');
assert.deepEqual(JSON.parse(explicitPreview?.value ?? 'null'), { id: 42 });
const namedPreview = responsePreviewData.operations.find((item) => item.key === 'GET /named-example')?.responses[0]?.examples[0];
assert.equal(namedPreview?.source, 'documented');
assert.equal(namedPreview?.name, 'success');
assert.deepEqual(JSON.parse(namedPreview?.value ?? 'null'), { ok: true, count: 3 });
const generatedPreview = responsePreviewData.operations.find((item) => item.key === 'GET /generated')?.responses[0]?.examples[0];
assert.equal(generatedPreview?.source, 'generated');
assert.deepEqual(JSON.parse(generatedPreview?.value ?? 'null'), { id: 0, name: 'string', active: false, tags: ['string'] });
const emptyPreview = responsePreviewData.operations.find((item) => item.key === 'GET /empty')?.responses[0];
assert.deepEqual(emptyPreview?.examples, []);

const swagger2ResponsePreviewDocument = parseOpenApiDocument(JSON.stringify({
  swagger: '2.0',
  info: { title: 'Swagger 2 response preview', version: '1.0.0' },
  paths: { '/legacy': { get: { operationId: 'getLegacy', responses: {
    '200': { description: 'Legacy example', schema: { type: 'object', properties: { id: { type: 'integer' } } },
      examples: { 'application/json': { id: 7 } } },
  } } } },
}));
const swagger2ResponsePreview = buildSidebarOpenApiData(
  swagger2ResponsePreviewDocument,
  getOpenApiSummary(swagger2ResponsePreviewDocument),
).operations[0]?.responses[0];
assert.equal(swagger2ResponsePreview?.examples[0]?.source, 'documented');
assert.equal(swagger2ResponsePreview?.contentTypes[0], 'application/json');
assert.deepEqual(JSON.parse(swagger2ResponsePreview?.examples[0]?.value ?? 'null'), { id: 7 });

const swagger2Document = parseOpenApiDocument(JSON.stringify({
  swagger: '2.0',
  info: { title: 'Legacy API', version: '2.4' },
  paths: { '/login': { post: { operationId: 'login' } } },
  definitions: { LoginResponse: { type: 'object' } },
}));
const swagger2Summary = getOpenApiSummary(swagger2Document);
assert.equal(swagger2Summary.specificationVersion, 'Swagger 2.0');
assert.equal(swagger2Summary.schemaCount, 1);
assert.throws(() => parseOpenApiDocument('{"openapi":"2.0","paths":{}}'), /Unsupported specification/);
assert.throws(() => parseOpenApiDocument('{"openapi":"3.0.3"}'), /missing a valid "paths" object/);

// Different Model names in the same Feature map to independent target files.
assert.equal(toModelFileName('Login'), 'login_model.dart');
assert.equal(toEntityFileName('Login'), 'login_entity.dart');
assert.equal(toModelFileName('UserProfile'), 'user_profile_model.dart');
assert.equal(toEntityFileName('UserProfile'), 'user_profile_entity.dart');
assert.equal(toCamelCase('class'), 'classValue');
assert.equal(toPascalCase('Function'), 'FunctionValue');
assert.equal(toCamelCase('toString'), 'toStringValue');
const generated = generateDartFiles(appConfigJson, 'AppConfig', parserOptions, generatorOptions);

// dataData mode infers the root class from response.data, without generating a redundant Data class.
assert.match(generated.entity, /class AppConfigEntity/);
assert.match(generated.entity, /const AppConfigEntity\(/);
assert.match(generated.entity, /final bool isActive;/);
assert.match(generated.entity, /final int locationTimeOut;/);
assert.doesNotMatch(generated.entity, /AppConfigDataEntity/);
assert.doesNotMatch(generated.entity, /fromJson|toJson|copyWith|toEntity/);

assert.match(generated.model, /import '\.\.\/\.\.\/domain\/entities\/app_config_entity\.dart';/);
assert.match(generated.model, /factory AppConfigModel\.fromJson\(\{required Map<String, dynamic> innerData\}\)/);
assert.match(generated.model, /isActive: innerData\['isActive'\] as bool/);
assert.match(generated.model, /locationTimeOut: \(innerData\['locationTimeOut'\] as num\)\.toInt\(\)/);
assert.doesNotMatch(generated.model, /dart:convert|jsonDecode|dataData|data_converter|String response/);
assert.doesNotMatch(generated.model, /AppConfigDataModel/);

// If the user explicitly chooses the raw JSON root, wrapper classes remain available.
const rawRootGenerated = generateDartFiles(
  appConfigJson,
  'AppConfigResponse',
  { ...parserOptions, sampleJsonMode: 'root' },
  generatorOptions,
);
assert.match(rawRootGenerated.entity, /final AppConfigResponseDataEntity\? data;/);
assert.match(rawRootGenerated.model, /class AppConfigResponseDataModel/);

// A custom schema path supports deeper wrappers.
const pathGenerated = generateDartFiles(
  '{"data":{"result":{"id":1,"title":"ok"}}}',
  'Result',
  { ...parserOptions, sampleJsonMode: 'path', sampleJsonPath: 'data.result' },
  generatorOptions,
);
assert.match(pathGenerated.entity, /final int id;/);
assert.match(pathGenerated.entity, /final String title;/);
assert.doesNotMatch(pathGenerated.entity, /ResultDataEntity|ResultResultEntity/);

assert.throws(
  () => generateDartFiles(
    '{"data":{}}',
    'MissingPath',
    { ...parserOptions, sampleJsonMode: 'path', sampleJsonPath: 'data.result' },
    generatorOptions,
  ),
  /JSON path "data\.result" was not found/,
);

// dataData mode also accepts a sample that is already unwrapped.
const alreadyUnwrapped = generateDartFiles(
  '{"token":{"access_token":"a"}}',
  'Login',
  parserOptions,
  generatorOptions,
);
assert.match(alreadyUnwrapped.entity, /final TokenEntity\? token;/);
assert.match(alreadyUnwrapped.entity, /final String accessToken;/);

const nestedAppConfigJson = `{
  "data": {
    "isActive": true,
    "checkRoot": true,
    "enableNotif": true,
    "signUpTutorialUrl": "string",
    "emergencyMessage": "string",
    "bannedApps": "string",
    "dateTime": "string",
    "featureOptions": {
      "checkExpireDate": true,
      "checkExpireDaysCnt": 0,
      "requireShebaNumber": true,
      "showGlobalCargoSearch": true,
      "showJazbWaybillInquiry": true
    },
    "locationOption": {
      "isActive": true,
      "serviceType": 1,
      "accLevel": 1,
      "updateInterval": 0,
      "timeOut": 0,
      "notCheckDeviceId": "string"
    }
  }
}`;
const nestedAppConfigGenerated = generateDartFiles(
  nestedAppConfigJson,
  'AppConfig',
  parserOptions,
  generatorOptions,
);
assert.match(nestedAppConfigGenerated.model, /final FeatureOptionsModel\? featureOptions;/);
assert.match(nestedAppConfigGenerated.model, /final LocationOptionModel\? locationOption;/);
assert.match(nestedAppConfigGenerated.model, /final Map<String, dynamic>\? featureOptionsData = innerData\['featureOptions'\] as Map<String, dynamic>\?;/);
assert.match(nestedAppConfigGenerated.model, /final Map<String, dynamic>\? locationOptionData = innerData\['locationOption'\] as Map<String, dynamic>\?;/);
assert.match(nestedAppConfigGenerated.model, /FeatureOptionsModel\.fromJson\(innerData: featureOptionsData\)/);
assert.match(nestedAppConfigGenerated.model, /LocationOptionModel\.fromJson\(innerData: locationOptionData\)/);
assert.match(nestedAppConfigGenerated.model, /factory FeatureOptionsModel\.fromJson\(\{required Map<String, dynamic> innerData\}\)/);
assert.match(nestedAppConfigGenerated.model, /factory LocationOptionModel\.fromJson\(\{required Map<String, dynamic> innerData\}\)/);
assert.match(nestedAppConfigGenerated.entity, /final FeatureOptionsEntity\? featureOptions;/);
assert.match(nestedAppConfigGenerated.entity, /final LocationOptionEntity\? locationOption;/);

const listJson = `{
  "items": [
    {"id": 1, "display_name": "A"},
    {"id": 2, "display_name": null, "score": 2.5}
  ]
}`;
const listGenerated = generateDartFiles(listJson, 'Catalog', parserOptions, {
  ...generatorOptions,
  entityImport: '../../domain/entities/catalog_entity.dart',
});
assert.match(listGenerated.model, /final List<ItemModel> items;/);
assert.match(listGenerated.model, /displayName: innerData\['display_name'\] as String\?/);
assert.match(listGenerated.entity, /final String\? displayName;/);
assert.match(listGenerated.entity, /final double\? score;/);
assert.match(listGenerated.model, /\(innerData\['score'\] as num\?\)\?\.toDouble\(\)/);
assert.match(listGenerated.model, /ItemModel\.fromJson\(innerData: item as Map<String, dynamic>\)/);
assert.match(listGenerated.model, /factory ItemModel\.fromJson\(\{required Map<String, dynamic> innerData\}\)/);
assert.match(listGenerated.model, /id: \(innerData\['id'\] as num\)\.toInt\(\)/);

const nullableListItems = generateDartFiles(
  '{"data":{"items":[{"id":1},null]}}',
  'Feed',
  parserOptions,
  generatorOptions,
);
assert.match(nullableListItems.model, /final List<ItemModel\?> items;/);
assert.match(nullableListItems.entity, /final List<ItemEntity\?> items;/);
assert.match(nullableListItems.model, /item != null \? ItemModel\.fromJson\(innerData: item as Map<String, dynamic>\)/);
assert.match(nullableListItems.model, /item\?\.toEntity\(\)/);

const primitiveListGenerated = generateDartFiles(
  '{"values": [1, 2.5], "labels": ["a", "b"], "flags": [true, null]}',
  'Metrics',
  parserOptions,
  generatorOptions,
);
assert.match(primitiveListGenerated.model, /\(item as num\)\.toDouble\(\)/);
assert.match(primitiveListGenerated.model, /item as String/);
assert.match(primitiveListGenerated.model, /final List<bool\?> flags;/);
assert.match(primitiveListGenerated.model, /item as bool\?/);

const renamedGenerated = generateDartFiles(
  '{"token": {"data": {"name": "A"}}}',
  'Login',
  { ...parserOptions, fieldNameOverrides: { 'Token.data': 'dataToken' } },
  generatorOptions,
);
assert.match(renamedGenerated.model, /final TokenDataModel\? dataToken;/);
assert.match(renamedGenerated.model, /dataTokenData == null \? null : TokenDataModel\.fromJson\(innerData: dataTokenData\)/);

const renamedClassGenerated = generateDartFiles(
  '{"token": {"data": {"name": "A"}}}',
  'Login',
  { ...parserOptions, classNameOverrides: { 'Token.data': 'TokenPayload' } },
  generatorOptions,
);
assert.match(renamedClassGenerated.model, /final TokenPayloadModel\? data;/);
assert.match(renamedClassGenerated.entity, /class TokenPayloadEntity/);

const prefixRenamed = generateDartFiles(
  '{"token": {"data": {"name": "A"}}}',
  'Login',
  { ...parserOptions, nestedDataFieldStyle: 'prefixParent' },
  generatorOptions,
);
assert.match(prefixRenamed.model, /final TokenDataModel\? tokenData;/);

const collisionGenerated = generateDartFiles(
  '{"user": {"id": 1}, "users": [{"id": 2}]}',
  'Root',
  parserOptions,
  generatorOptions,
);
const userClassMatches = collisionGenerated.entity.match(/class UserEntity/g) ?? [];
assert.equal(userClassMatches.length, 1);
assert.match(collisionGenerated.entity, /class RootUserEntity|class UserNestedEntity|class User2Entity/);

const mapModeGenerated = generateDartFiles(
  '{"id": 1}',
  'Plain',
  { ...parserOptions, sampleJsonMode: 'root' },
  {
    ...generatorOptions,
    rootParserMode: 'map',
    useDataDataWrapper: false,
    dataConverterImport: undefined,
  },
);
assert.match(mapModeGenerated.model, /factory PlainModel\.fromJson\(\{required Map<String, dynamic> innerData\}\)/);
assert.doesNotMatch(mapModeGenerated.model, /dart:convert|dataData|String response/);

const standardHelpersGenerated = generateDartFiles(
  '{"data":{"id":1,"created_at":"2026-07-21T10:15:30Z"}}',
  'AuditRecord',
  { ...parserOptions, inferDateTime: true },
  {
    ...generatorOptions,
    rootParserMode: 'stringResponse',
    useDataDataWrapper: true,
    generateMapFactory: true,
    generateToJson: true,
    fileHeader: '// Generated by Dart CleanForge.',
  },
);
assert.match(standardHelpersGenerated.model, /^\/\/ Generated by Dart CleanForge\./);
assert.match(standardHelpersGenerated.model, /final DateTime createdAt;/);
assert.match(standardHelpersGenerated.model, /final Map<String, dynamic> json = dataData\(data: jsonDecode\(response\)\);/);
assert.match(standardHelpersGenerated.model, /return AuditRecordModel\.fromMap\(innerData: json\);/);
assert.match(standardHelpersGenerated.model, /factory AuditRecordModel\.fromMap\(\{required Map<String, dynamic> innerData\}\)/);
assert.match(standardHelpersGenerated.model, /DateTime\.parse\(innerData\['created_at'\] as String\)/);
assert.match(standardHelpersGenerated.model, /'created_at': createdAt\.toIso8601String\(\)/);
assert.doesNotMatch(standardHelpersGenerated.entity, /toJson/);

const rootArrayGenerated = generateDartFiles(
  '[{"id":1},{"id":2}]',
  'UserCollection',
  { ...parserOptions, sampleJsonMode: 'root', rootArrayFieldName: 'users' },
  { ...generatorOptions, generateMapFactory: true },
);
assert.match(rootArrayGenerated.model, /final List<UserModel> users;/);
assert.match(rootArrayGenerated.model, /factory UserCollectionModel\.fromJson\(\{required List<dynamic> innerData\}\)/);
assert.match(rootArrayGenerated.model, /users: \(innerData as List<dynamic>\)/);

const sortedGenerated = generateDartFiles(
  '{"zeta":1,"alpha":2}',
  'Sorted',
  { ...parserOptions, sampleJsonMode: 'root', sortFieldsAlphabetically: true },
  generatorOptions,
);
assert.ok(sortedGenerated.entity.indexOf('alpha') < sortedGenerated.entity.indexOf('zeta'));


const featureTemplateOptions = {
  featureClassName: 'SentFamily',
  modelClassName: 'Family',
  entityClassName: 'FamilyEntity',
  repositoryImport: '../repositories/sent_family_repository.dart',
  repositoryImplImport: '../../domain/repositories/sent_family_repository.dart',
  entityImport: '../entities/family_entity.dart',
  useCaseBaseImport: '../../../../core/usecase/usecase.dart',
};
const featureTemplates = renderFeatureTemplates(featureTemplateOptions);
const addVehicleView = renderFeatureTemplates({
  ...featureTemplateOptions,
  featureClassName: 'AddVehicle',
}).find((file) => file.key === 'view')?.content ?? '';
assert.match(addVehicleView, /class AddVehicleScreen extends StatelessWidget/);
assert.match(addVehicleView, /const AddVehicleScreen\(\{super\.key\}\)/);
assert.equal(featureTemplates.length, 6);
const generatedUseCase = featureTemplates.find((file) => file.key === 'useCase')?.content ?? '';
assert.match(generatedUseCase, /class SentFamilyGetFamilyUsecase extends UseCase<FamilyEntity\?, dynamic>/);
assert.match(generatedUseCase, /Future<FamilyEntity\?> call\(dynamic param\)/);
assert.match(generatedUseCase, /throw UnimplementedError\(\);/);
assert.doesNotMatch(generatedUseCase, /DataState/);
assert.match(featureTemplates.find((file) => file.key === 'repository')?.content ?? '', /abstract class SentFamilyRepository/);
assert.match(featureTemplates.find((file) => file.key === 'view')?.content ?? '', /class SentFamilyScreen extends StatelessWidget/);
assert.match(featureTemplates.find((file) => file.key === 'view')?.content ?? '', /const SentFamilyScreen\(\{super\.key\}\)/);



// Swagger generation is explicitly driven by the selected operations and matches the reference Feature layout.
const turnOpenApiDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Turn API', version: '1.0.0' },
  paths: {
    '/turn/vehicle/{vehicleId}': {
      get: {
        operationId: 'getTurnList',
        tags: ['Turn'],
        parameters: [
          { name: 'vehicleId', in: 'path', required: true, schema: { type: 'integer' } },
          { name: 'index', in: 'query', required: true, schema: { type: 'integer' } },
          { name: 'exprStatus', in: 'query', required: true, schema: { type: 'string' } },
          { name: 'count', in: 'query', schema: { type: 'integer', default: 10 } },
          { name: 'calculateTotalRecord', in: 'query', schema: { type: 'boolean', default: false } },
        ],
        responses: {
          '200': {
            description: 'Turn list',
            content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/TurnListData' } } } },
          },
        },
      },
    },
    '/v1/turns/{id}': {
      get: {
        operationId: 'getTurnDetail',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: {
          '200': {
            description: 'Turn detail',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/TurnDetail' } } },
          },
        },
      },
    },
    '/v1/turns/{turnId}/revoke': {
      post: {
        operationId: 'revokeTurn',
        parameters: [{ name: 'turnId', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { '204': { description: 'Revoked' } },
      },
    },
  },
  components: {
    schemas: {
      TurnListData: {
        type: 'object',
        required: ['id', 'isActive'],
        properties: {
          id: { type: 'integer' },
          isActive: { type: 'boolean' },
          driverName: { type: 'string' },
          driver: { $ref: '#/components/schemas/Driver' },
        },
      },
      TurnDetail: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'integer' }, detail: { type: 'string' } },
      },
      Driver: { type: 'object', properties: { name: { type: 'string' } } },
    },
  },
}));
const turnOperations = getOpenApiSummary(turnOpenApiDocument).operations;
const turnPlan = generateOpenApiFeature(turnOpenApiDocument, turnOperations, { featureName: 'turn' });

for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
  const operationId = `${method}Resource`;
  const verbDocument = parseOpenApiDocument(JSON.stringify({
    openapi: '3.0.3',
    info: { title: `${method} UseCase naming`, version: '1.0.0' },
    paths: {
      '/resource/{id}': {
        [method]: {
          operationId,
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { '204': { description: 'OK' } },
        },
      },
    },
  }));
  const verbPlan = generateOpenApiFeature(
    verbDocument,
    getOpenApiSummary(verbDocument).operations,
    { featureName: 'resource' },
  );
  const pascalMethod = `${method[0]!.toUpperCase()}${method.slice(1)}`;
  const expectedUseCaseFile = `domain/use_cases/${method}_resource_use_case.dart`;
  const generatedUseCase = verbPlan.files.find((file) => file.relativePath === expectedUseCaseFile)?.content ?? '';
  const generatedController = verbPlan.files.find((file) => file.relativePath === 'presentation/controllers/resource_controller.dart')?.content ?? '';
  assert.match(generatedUseCase, new RegExp(`class ${pascalMethod}ResourceUseCase`));
  assert.match(generatedController, new RegExp(`${method}ResourceUseCase`));
}
assert.equal(turnPlan.operationCount, 3);
assert.ok(turnPlan.files.some((file) => file.relativePath === 'data/datasources/turn_api_provider.dart'));
assert.ok(turnPlan.files.some((file) => file.relativePath === 'domain/repositories/turn_repository.dart'));
assert.ok(turnPlan.files.some((file) => file.relativePath === 'data/repositories_impl/turn_repository_impl.dart'));
assert.ok(turnPlan.files.some((file) => file.relativePath === 'param/turn_list_param.dart'));
assert.match(turnPlan.files.find((file) => file.relativePath === 'param/turn_list_param.dart')?.content ?? '', /class TurnListParams/);
const turnProvider = turnPlan.files.find((file) => file.relativePath === 'data/datasources/turn_api_provider.dart')?.content ?? '';
assert.match(turnProvider, /import ['"][^'"]*api_request_keys\.dart['"];/);
assert.match(turnProvider, /key: ApiRequestKeys\.turn\.list,/);
assert.match(turnProvider, /key: ApiRequestKeys\.turn\.detail,/);
assert.match(turnProvider, /key: ApiRequestKeys\.turn\.revoke,/);
assert.doesNotMatch(turnProvider, /\bkey:\s*['"]/);
const turnRequestKeysFile = turnPlan.files.find((file) => file.strategy === 'apiRequestKeys');
if (!turnRequestKeysFile?.apiRequestKeysPatch) throw new Error('Turn ApiRequestKeys patch was not generated.');
assert.equal(turnRequestKeysFile.relativePath, 'lib/app/api_network/api_request_keys.dart');
const turnRequestKeysSource = renderApiRequestKeysSource(turnRequestKeysFile.apiRequestKeysPatch);
assert.match(turnRequestKeysSource, /static const Turn turn = Turn\(\);/);
assert.match(turnRequestKeysSource, /String get list => 'turn-list';/);
assert.match(turnRequestKeysSource, /String get detail => 'turn-detail';/);
assert.match(turnRequestKeysSource, /String get revoke => 'turn-revoke';/);
assert.match(turnProvider, /import ['"][^'"]*turn_list_param\.dart['"];?/);
assert.match(turnProvider, /required TurnListParams param/);
assert.match(turnProvider, /ApiEndpoints\.turn\.list\(\s*params: param/);
const turnDetailProvider = turnProvider;
assert.match(turnDetailProvider, /Future<CResponse> getTurnDetail\(\{\s*required int id,/);
assert.match(turnDetailProvider, /ApiEndpoints\.turn\.detail\(\s*id: id/);
assert.doesNotMatch(turnPlan.files.map((file) => file.relativePath).join('\n'), /turn_detail_param\.dart/);
const turnEndpointPatch = turnPlan.files.find((file) => file.strategy === 'apiEndpoints')?.apiEndpointsPatch;
assert.ok(turnEndpointPatch);
assert.match(turnEndpointPatch?.members.join('\n') ?? '', /String list\(\{required TurnListParams params\}\)/);
assert.match(turnEndpointPatch?.members.join('\n') ?? '', /buildQueryResult\(/);
assert.match(turnEndpointPatch?.members.join('\n') ?? '', /baseUrl: '\$_v1\/turn\/vehicle\/\$\{params\.vehicleId\}'/);
assert.match(turnEndpointPatch?.members.join('\n') ?? '', /'index': params\.index/);
assert.match(turnEndpointPatch?.members.join('\n') ?? '', /'exprStatus': params\.exprStatus/);
assert.match(turnEndpointPatch?.members.join('\n') ?? '', /'calculateTotalRecord': params\.calculateTotalRecord/);
assert.match(turnEndpointPatch?.members.join('\n') ?? '', /String detail\(\{required int id\}\)/);
assert.match(turnEndpointPatch?.members.join('\n') ?? '', /\$\{id\}/);
assert.ok(turnEndpointPatch?.imports?.some((value) => value.includes('turn_list_param.dart')));
assert.ok(!turnEndpointPatch?.imports?.some((value) => value.includes('turn_detail_param.dart')));
assert.ok(turnPlan.files.some((file) => file.strategy === 'apiEndpoints' && file.relativePath === 'lib/app/api_network/api_endpoints.dart'));
assert.match(turnPlan.files.find((file) => file.relativePath === 'data/datasources/turn_api_provider.dart')?.content ?? '', /Method\.post/);
assert.match(turnPlan.files.find((file) => file.relativePath === 'data/repositories_impl/turn_repository_impl.dart')?.content ?? '', /innerDataList/);
assert.match(turnPlan.files.find((file) => file.relativePath === 'data/repositories_impl/turn_repository_impl.dart')?.content ?? '', /innerDataMap/);
const turnRepositoryImpl = turnPlan.files.find((file) => file.relativePath === 'data/repositories_impl/turn_repository_impl.dart')?.content ?? '';
assert.match(turnRepositoryImpl, /ApiException\.fromResponse\(response: response\)/);
assert.doesNotMatch(turnRepositoryImpl, /ApiException\.fromResponse\(response\)/);
assert.match(turnPlan.files.find((file) => file.relativePath === 'domain/repositories/turn_repository.dart')?.content ?? '', /Future<void> revokeTurn/);
const turnBinding = turnPlan.files.find((file) => file.relativePath === 'bindings/turn_binding.dart')?.content ?? '';
assert.match(turnBinding, /GetTurnListUseCase/);
assert.match(turnBinding, /GetTurnDetailUseCase/);
assert.match(turnBinding, /PostRevokeTurnUseCase/);
const turnController = turnPlan.files.find((file) => file.relativePath === 'presentation/controllers/turn_controller.dart')?.content ?? '';
assert.match(turnController, /getTurnListUseCase/);
assert.match(turnController, /getTurnDetailUseCase/);
assert.match(turnController, /postRevokeTurnUseCase/);
assert.ok(turnPlan.files.some((file) => file.relativePath === 'domain/use_cases/get_turn_list_use_case.dart'));
assert.ok(turnPlan.files.some((file) => file.relativePath === 'domain/use_cases/get_turn_detail_use_case.dart'));
assert.ok(turnPlan.files.some((file) => file.relativePath === 'domain/use_cases/post_revoke_turn_use_case.dart'));
assert.match(turnPlan.files.find((file) => file.relativePath === 'bindings/turn_binding.dart')?.content ?? '', /cancelTurnRequestsUseCase/);
assert.match(turnPlan.files.find((file) => file.relativePath === 'presentation/controllers/turn_controller.dart')?.content ?? '', /cancelTurnRequestsUseCase/);
assert.ok(turnPlan.files.some((file) => file.relativePath === 'presentation/screen/turn_screen.dart'));
assert.match(turnPlan.files.find((file) => file.relativePath === 'presentation/screen/turn_screen.dart')?.content ?? '', /class TurnScreen extends StatelessWidget/);
const addVehiclePlan = generateOpenApiFeature(turnOpenApiDocument, turnOperations, { featureName: 'add_vehicle' });
const addVehicleScreen = addVehiclePlan.files.find((file) => file.relativePath === 'presentation/screen/add_vehicle_screen.dart')?.content ?? '';
assert.ok(addVehicleScreen.length > 0);
assert.match(addVehicleScreen, /class AddVehicleScreen extends StatelessWidget/);
assert.match(addVehicleScreen, /const AddVehicleScreen\(\{super\.key\}\)/);
assert.doesNotMatch(addVehicleScreen, /class add_vehicle_screen/);
assert.ok(!turnPlan.files.some((file) => file.relativePath.startsWith('presentation/views/')));

assert.equal(turnPlan.files.filter((file) => file.relativePath === 'data/models/turn_list_model.dart').length, 1);
assert.ok(!turnPlan.files.some((file) => file.relativePath.startsWith('data/Models/')));
assert.match(turnPlan.files.find((file) => file.relativePath === 'data/models/turn_list_model.dart')?.content ?? '', /class TurnListData \{/);
assert.match(turnPlan.files.find((file) => file.relativePath === 'domain/entities/turn_list_entity.dart')?.content ?? '', /class TurnListDataEntity \{/);

// The supplied CResponse unwraps a top-level `data` key, so generated getters must target that payload.
const responseEnvelopeDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3', info: { title: 'Response envelope', version: '1.0.0' },
  paths: {
    '/turns': {
      get: {
        operationId: 'getTurnList',
        responses: { '200': { description: 'Envelope', content: { 'application/json': { schema: {
          type: 'object', required: ['data'], properties: {
            data: { type: 'array', items: { $ref: '#/components/schemas/TurnListData' } },
            isSuccess: { type: 'boolean' },
          },
        } } } } },
      },
    },
    '/optional-turns': {
      get: {
        operationId: 'getOptionalTurnList',
        responses: { '200': { description: 'Optional envelope', content: { 'application/json': { schema: {
          type: 'object', properties: { data: { type: 'array', items: { $ref: '#/components/schemas/TurnListData' } } },
        } } } } },
      },
    },
  },
  components: { schemas: { TurnListData: { type: 'object', properties: { id: { type: 'integer' } } } } },
}));
const responseEnvelopePlan = generateOpenApiFeature(responseEnvelopeDocument, getOpenApiSummary(responseEnvelopeDocument).operations, { featureName: 'turn' });
const responseEnvelopeRepository = responseEnvelopePlan.files.find((file) => file.relativePath === 'data/repositories_impl/turn_repository_impl.dart')?.content ?? '';
assert.match(responseEnvelopeRepository, /Future<TurnListEntity> getTurnList/);
assert.match(responseEnvelopeRepository, /innerData: response\.innerDataList/);
assert.match(responseEnvelopeRepository, /Future<OptionalTurnListEntity\?> getOptionalTurnList/);
assert.match(responseEnvelopeRepository, /if \(response\.innerDataValue == null\) return null;/);
assert.doesNotMatch(responseEnvelopeRepository, /response\.data/);
assert.match(responseEnvelopeRepository, /final TurnListModel model = TurnListModel\.fromJson\([\s\S]*?innerData: response\.innerDataList/);

const primitiveResponseDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Primitive responses', version: '1.0.0' },
  paths: {
    '/count': { get: { operationId: 'getCount', responses: { '200': { description: 'count', content: { 'application/json': { schema: { type: 'integer' } } } } } } },
    '/active': { get: { operationId: 'getActive', responses: { '200': { description: 'active', content: { 'application/json': { schema: { type: 'boolean' } } } } } } },
    '/ratio': { get: { operationId: 'getRatio', responses: { '200': { description: 'ratio', content: { 'application/json': { schema: { type: 'number' } } } } } } },
    '/name': { get: { operationId: 'getName', responses: { '200': { description: 'name', content: { 'application/json': { schema: { type: 'string' } } } } } } },
    '/optional': { get: { operationId: 'getOptional', responses: { '200': { description: 'optional', content: { 'application/json': { schema: { type: 'object', nullable: true, properties: { id: { type: 'integer' } } } } } } } } },
  },
}));
const primitivePlan = generateOpenApiFeature(primitiveResponseDocument, getOpenApiSummary(primitiveResponseDocument).operations, { featureName: 'primitive' });
const primitiveRepositoryImpl = primitivePlan.files.find((file) => file.relativePath === 'data/repositories_impl/primitive_repository_impl.dart')?.content ?? '';
assert.match(primitiveRepositoryImpl, /response\.innerDataInt/);
assert.match(primitiveRepositoryImpl, /response\.innerDataBool/);
assert.match(primitiveRepositoryImpl, /response\.innerDataDouble/);
assert.match(primitiveRepositoryImpl, /response\.innerDataString/);
assert.match(primitiveRepositoryImpl, /response\.innerDataMapOrNull/);
assert.match(primitivePlan.files.find((file) => file.relativePath === 'domain/repositories/primitive_repository.dart')?.content ?? '', /Future<OptionalEntity\?> getOptional/);

// Swagger 2.0 body parameters and definitions use the same schema-driven generation path.
const swagger2FeatureDocument = parseOpenApiDocument(JSON.stringify({
  swagger: '2.0',
  info: { title: 'Legacy login API', version: '1.0.0' },
  consumes: ['application/json'],
  produces: ['application/json'],
  paths: {
    '/login': {
      post: {
        operationId: 'login',
        parameters: [{ name: 'credentials', in: 'body', required: true, schema: { $ref: '#/definitions/LoginRequest' } }],
        responses: { '200': { description: 'Logged in', schema: { $ref: '#/definitions/LoginResponse' } } },
      },
    },
  },
  definitions: {
    LoginRequest: { type: 'object', required: ['username'], properties: { username: { type: 'string' }, password: { type: 'string' } } },
    LoginResponse: { type: 'object', required: ['token'], properties: { token: { type: 'string' } } },
  },
}));
const swagger2FeaturePlan = generateOpenApiFeature(swagger2FeatureDocument, getOpenApiSummary(swagger2FeatureDocument).operations, { featureName: 'auth' });
assert.match(swagger2FeaturePlan.files.find((file) => file.relativePath === 'param/login_param.dart')?.content ?? '', /class LoginParams/);
assert.match(swagger2FeaturePlan.files.find((file) => file.relativePath === 'param/login_param.dart')?.content ?? '', /final String username;/);
assert.match(swagger2FeaturePlan.files.find((file) => file.relativePath === 'data/datasources/auth_api_provider.dart')?.content ?? '', /Method\.post/);
assert.match(swagger2FeaturePlan.files.find((file) => file.relativePath === 'data/datasources/auth_api_provider.dart')?.content ?? '', /required LoginParams param/);
assert.match(swagger2FeaturePlan.files.find((file) => file.relativePath === 'data/datasources/auth_api_provider.dart')?.content ?? '', /'username': param\.username/);
assert.match(swagger2FeaturePlan.files.find((file) => file.relativePath === 'data/datasources/auth_api_provider.dart')?.content ?? '', /body: <String, Object\?>/);
const loginRepositoryImpl = swagger2FeaturePlan.files.find((file) => file.relativePath === 'data/repositories_impl/auth_repository_impl.dart')?.content ?? '';
assert.match(loginRepositoryImpl, /required LoginParams param/);
assert.match(loginRepositoryImpl, /param: param/);
assert.doesNotMatch(loginRepositoryImpl, /username: param\.username/);
const loginRepository = swagger2FeaturePlan.files.find((file) => file.relativePath === 'domain/repositories/auth_repository.dart')?.content ?? '';
assert.match(loginRepository, /required LoginParams param/);
const loginUseCase = swagger2FeaturePlan.files.find((file) => file.relativePath === 'domain/use_cases/post_login_use_case.dart')?.content ?? '';
assert.match(loginUseCase, /class PostLoginUseCase/);
assert.match(loginUseCase, /login\(\s*param: param/);
assert.match(swagger2FeaturePlan.files.find((file) => file.relativePath === 'data/datasources/auth_api_provider.dart')?.content ?? '', /if \(param\.password != null\) 'password': param\.password/);
assert.match(swagger2FeaturePlan.files.find((file) => file.relativePath === 'domain/repositories/auth_repository.dart')?.content ?? '', /Future<LoginResponseEntity> login/);

// allOf component inheritance is flattened into the generated Model/Entity fields.
const allOfDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Composed schemas', version: '1.0.0' },
  paths: {
    '/profile': {
      get: {
        operationId: 'getProfile',
        responses: {
          '200': { description: 'OK', content: { 'application/json': { schema: { $ref: '#/components/schemas/Profile' } } } },
        },
      },
    },
  },
  components: { schemas: {
    BaseId: { type: 'object', required: ['id'], properties: { id: { type: 'integer' } } },
    BaseRecord: { allOf: [{ $ref: '#/components/schemas/BaseId' }, { type: 'object', properties: { createdAt: { type: 'string' } } }] },
    Profile: { allOf: [{ $ref: '#/components/schemas/BaseRecord' }, { type: 'object', required: ['name'], properties: { name: { type: 'string' } } }] },
  } },
}));
const allOfPlan = generateOpenApiFeature(allOfDocument, getOpenApiSummary(allOfDocument).operations, { featureName: 'profile' });
const allOfModel = allOfPlan.files.find((file) => file.relativePath === 'data/models/profile_model.dart')?.content ?? '';
assert.match(allOfModel, /final int id;/);
assert.match(allOfModel, /final String name;/);
assert.match(allOfModel, /final String createdAt;/);
assert.deepEqual(getOpenApiSchemaProperties(getOpenApiSchemas(allOfDocument).Profile, allOfDocument).map((field) => field.name), ['createdAt', 'id', 'name']);

// OpenAPI 3.1 nullable type arrays are retained as nullable Dart types.
const nullable31Document = parseOpenApiDocument(JSON.stringify({
  openapi: '3.1.0',
  info: { title: 'Nullable 3.1', version: '1.0.0' },
  paths: {
    '/nullable': {
      get: {
        operationId: 'getNullable',
        responses: { '200': { description: 'OK', content: { 'application/json': { schema: { type: ['string', 'null'] } } } } },
      },
    },
  },
}));
const nullable31Plan = generateOpenApiFeature(nullable31Document, getOpenApiSummary(nullable31Document).operations, { featureName: 'nullable' });
assert.match(nullable31Plan.files.find((file) => file.relativePath === 'domain/repositories/nullable_repository.dart')?.content ?? '', /Future<String\?> getNullable/);

// Swagger nullability is independent from property requiredness when a schema
// omits the `required` array. Explicit nullable fields stay nullable; unmarked
// primitive/object fields are generated as non-nullable. This reproduces the
// common ASP.NET/Swagger model shape used by TicketUserDto.
const ticketNullabilityDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Ticket nullability', version: '1.0.0' },
  paths: {
    '/tickets/user': {
      get: {
        operationId: 'getTicketUser',
        responses: {
          '200': {
            description: 'OK',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/TicketUserDtoApiResult' } } },
          },
        },
      },
    },
  },
  components: { schemas: {
    TicketUserDtoApiResult: {
      type: 'object',
      required: ['data'],
      properties: {
        data: { $ref: '#/components/schemas/TicketUserDto' },
        isSuccess: { type: 'boolean' },
      },
    },
    TicketUserDto: {
      type: 'object',
      // Some fields are required, some are optional, but only nullable: true
      // should make the corresponding Dart value nullable.
      required: ['status', 'id'],
      properties: {
        title: { type: 'string', nullable: true },
        status: { type: 'integer', format: 'int32', enum: [0, 1, 2] },
        type: { type: 'integer', format: 'int32', enum: [0, 1, 2, 3] },
        priority: { type: 'integer', format: 'int32', enum: [0, 1, 2] },
        messages: { type: 'array', nullable: true, items: { $ref: '#/components/schemas/GetTicketMessageDto' } },
        user: { $ref: '#/components/schemas/UserListDto' },
        supportUser: { $ref: '#/components/schemas/SupporterDto' },
        nullableUser: { $ref: '#/components/schemas/NullableUserDto' },
        createdDateTime: { type: 'string', nullable: true },
        modifiedDateTime: { type: 'string', nullable: true },
        isSeen: { type: 'boolean' },
        id: { type: 'integer', format: 'int32' },
        isActive: { type: 'boolean' },
      },
    },
    GetTicketMessageDto: {
      type: 'object',
      properties: {
        content: { type: 'string', nullable: true },
        file: { $ref: '#/components/schemas/FileMetadataDto' },
        messageSender: { type: 'integer', format: 'int32' },
        isNote: { type: 'boolean' },
        id: { type: 'integer', format: 'int32' },
      },
    },
    FileMetadataDto: {
      type: 'object',
      properties: {
        path: { type: 'string', nullable: true },
        link: { type: 'string', nullable: true },
        type: { type: 'string', nullable: true },
      },
    },
    UserListDto: {
      type: 'object',
      properties: {
        fullName: { type: 'string', nullable: true },
        phoneNumber: { type: 'string', nullable: true },
        userType: { type: 'integer', format: 'int32' },
        isSuspended: { type: 'boolean' },
        id: { type: 'integer', format: 'int32' },
      },
    },
    SupporterDto: {
      type: 'object',
      properties: {
        fullName: { type: 'string', nullable: true },
        isAvailable: { type: 'boolean' },
        signature: { type: 'string', nullable: true },
        status: { type: 'integer', format: 'int32' },
        id: { type: 'integer', format: 'int32' },
      },
    },
    NullableUserDto: {
      type: 'object',
      nullable: true,
      properties: { id: { type: 'integer', format: 'int32' } },
    },
  } },
}));
const ticketNullabilityPlan = generateOpenApiFeature(
  ticketNullabilityDocument,
  getOpenApiSummary(ticketNullabilityDocument).operations,
  { featureName: 'ticket' },
);
const ticketNullabilityModel = ticketNullabilityPlan.files.find(
  (file) => file.relativePath === 'data/models/ticket_user_dto_model.dart',
)?.content ?? '';
assert.match(ticketNullabilityModel, /final String\? title;/);
assert.match(ticketNullabilityModel, /final int status;/);
assert.match(ticketNullabilityModel, /final int type;/);
assert.match(ticketNullabilityModel, /final List<TicketUserDtoMessagesItem>\? messages;/);
assert.match(ticketNullabilityModel, /final TicketUserDtoUser user;/);
assert.match(ticketNullabilityModel, /final TicketUserDtoSupportUser supportUser;/);
assert.match(ticketNullabilityModel, /final TicketUserDtoNullableUser\? nullableUser;/);
assert.match(ticketNullabilityModel, /final String\? createdDateTime;/);
assert.match(ticketNullabilityModel, /final bool isSeen;/);
assert.match(ticketNullabilityModel, /final int id;/);
assert.match(ticketNullabilityModel, /final String\? fullName;/);
assert.match(ticketNullabilityModel, /final int userType;/);
assert.match(ticketNullabilityModel, /final bool isAvailable;/);
assert.match(ticketNullabilityModel, /final TicketUserDtoMessagesItemFile\? file;/);
assert.match(ticketNullabilityModel, /final String\? path;/);
assert.match(ticketNullabilityModel, /final String\? link;/);
assert.match(ticketNullabilityModel, /final String\? type;/);
assert.match(ticketNullabilityModel, /fileData == null \? null : TicketUserDtoMessagesItemFile\.fromJson/);
const ticketNullabilityEntity = ticketNullabilityPlan.files.find(
  (file) => file.relativePath === 'domain/entities/ticket_user_dto_entity.dart',
)?.content ?? '';
assert.match(ticketNullabilityEntity, /final String\? title;/);
assert.match(ticketNullabilityEntity, /final int status;/);
assert.match(ticketNullabilityEntity, /final List<TicketUserDtoMessagesItemEntity>\? messages;/);
assert.match(ticketNullabilityEntity, /final TicketUserDtoUserEntity user;/);
assert.match(ticketNullabilityEntity, /final TicketUserDtoMessagesItemFileEntity\? file;/);
assert.match(ticketNullabilityEntity, /final bool isSeen;/);

// Swagger 2 nullable vendor extensions are equivalent to OpenAPI 3 `nullable: true`.
const swagger2NullableDocument = parseOpenApiDocument(JSON.stringify({
  swagger: '2.0',
  info: { title: 'Swagger 2 nullable', version: '1.0.0' },
  paths: {
    '/legacy-ticket': {
      get: {
        operationId: 'getLegacyTicket',
        responses: { '200': { description: 'OK', schema: { $ref: '#/definitions/LegacyTicket' } } },
      },
    },
  },
  definitions: {
    LegacyTicket: {
      type: 'object',
      properties: {
        title: { type: 'string', 'x-nullable': true },
        details: { $ref: '#/definitions/LegacyNullableDetails' },
        status: { type: 'integer' },
      },
    },
    LegacyNullableDetails: {
      type: 'object',
      'x-nullable': true,
      properties: { id: { type: 'integer' } },
    },
  },
}));
const swagger2NullablePlan = generateOpenApiFeature(
  swagger2NullableDocument,
  getOpenApiSummary(swagger2NullableDocument).operations,
  { featureName: 'legacy_ticket' },
);
const legacyTicketModel = swagger2NullablePlan.files.find(
  (file) => file.relativePath === 'data/models/legacy_ticket_model.dart',
)?.content ?? '';
assert.match(legacyTicketModel, /final String\? title;/);
assert.match(legacyTicketModel, /final LegacyTicketDetails\? details;/);
assert.match(legacyTicketModel, /final int status;/);

// Invalid or ambiguous operation metadata fails before any file-writing stage.
const duplicateOperationDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3', info: { title: 'Duplicate operations', version: '1.0.0' },
  paths: {
    '/first': { get: { operationId: 'getThing', responses: { '200': { description: 'OK', content: { 'application/json': { schema: { type: 'string' } } } } } } },
    '/second': { get: { operationId: 'getThing', responses: { '200': { description: 'OK', content: { 'application/json': { schema: { type: 'string' } } } } } } },
  },
}));
assert.throws(() => generateOpenApiFeature(duplicateOperationDocument, getOpenApiSummary(duplicateOperationDocument).operations, { featureName: 'duplicate' }), /same Dart method name/);
const unsupportedSchemaFeaturesDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3', info: { title: 'Unsupported schema features', version: '1.0.0' },
  paths: {
    '/union': {
      get: {
        operationId: 'getUnion',
        responses: { '200': { description: 'Union', content: { 'application/json': { schema: { oneOf: [{ type: 'string' }, { type: 'integer' }] } } } } },
      },
    },
    '/external': {
      get: {
        operationId: 'getExternal',
        responses: { '200': { description: 'External', content: { 'application/json': { schema: { $ref: './shared.yaml#/components/schemas/External' } } } } },
      },
    },
    '/enum': {
      get: {
        operationId: 'getEnum',
        responses: { '200': { description: 'Enum', content: { 'application/json': { schema: { type: 'string', enum: ['one', 'two'] } } } } },
      },
    },
    '/multi-type': {
      get: {
        operationId: 'getMultiType',
        responses: { '200': { description: 'Union', content: { 'application/json': { schema: { type: ['string', 'integer'] } } } } },
      },
    },
  },
}));
const unsupportedSchemaPlan = generateOpenApiFeature(unsupportedSchemaFeaturesDocument, getOpenApiSummary(unsupportedSchemaFeaturesDocument).operations, { featureName: 'schema_review' });
assert.ok(unsupportedSchemaPlan.warnings.some((warning) => warning.includes('oneOf/anyOf')));
assert.ok(unsupportedSchemaPlan.warnings.some((warning) => warning.includes('external schema reference')));
assert.ok(!unsupportedSchemaPlan.warnings.some((warning) => warning.includes('enum constraint')));
assert.ok(unsupportedSchemaPlan.warnings.some((warning) => warning.includes('multi-type JSON Schema union')));

const unsupportedMethodDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3', info: { title: 'Unsupported method', version: '1.0.0' },
  paths: { '/ping': { options: { operationId: 'pingOptions', responses: { '204': { description: 'OK' } } } } },
}));
assert.throws(() => generateOpenApiFeature(unsupportedMethodDocument, getOpenApiSummary(unsupportedMethodDocument).operations, { featureName: 'ping' }), /HTTP method OPTIONS is not supported/);

// Passing only one selected endpoint must not generate methods for other Swagger operations.
const selectedOnlyPlan = generateOpenApiFeature(turnOpenApiDocument, [turnOperations[1]!], { featureName: 'turn' });
const selectedOnlyRepository = selectedOnlyPlan.files.find((file) => file.relativePath === 'domain/repositories/turn_repository.dart')?.content ?? '';
assert.match(selectedOnlyRepository, /getTurnDetail/);
assert.doesNotMatch(selectedOnlyRepository, /getTurnList|revokeTurn/);

// Incremental merges preserve hand-written code and only append missing members/registrations.
const handEditedRepository = `abstract class TurnRepository {\n  // Hand-written project method.\n  void watchTurnEvents();\n}\n`;
const repositoryMerge = mergeDartClassMembers(handEditedRepository, 'TurnRepository', ["import '../entities/turn_entity.dart';"], [
  '  Future<TurnEntity> getTurnDetail({required int id});',
  '  void watchTurnEvents();',
]);
assert.ok(repositoryMerge.content.includes('Hand-written project method'));
assert.ok(repositoryMerge.content.includes('getTurnDetail'));
assert.deepEqual(repositoryMerge.skipped, ['watchTurnEvents']);
const commentedRepository = `// class TurnRepository { void getTurnDetail() {} }\nabstract class TurnRepository {\n  // getTurnDetail() is mentioned here but is not implemented.\n}\n`;
const commentMerge = mergeDartClassMembers(commentedRepository, 'TurnRepository', [], [
  '  Future<TurnEntity> getTurnDetail({required int id});',
]);
assert.equal(commentMerge.added[0], 'getTurnDetail');
assert.ok(commentMerge.content.includes('Future<TurnEntity> getTurnDetail'));
const bindingSource = `class TurnBinding extends Bindings {\n  @override\n  void dependencies() {\n    Get.lazyPut<TurnRepository>(() => TurnRepositoryImpl());\n  }\n}\n`;
const bindingMerge = mergeDartMethodBody(bindingSource, 'TurnBinding', 'dependencies', ["import '../domain/use_cases/get_turn_detail_use_case.dart';"], [
  '    Get.lazyPut<GetTurnDetailUseCase>(() => GetTurnDetailUseCase(Get.find<TurnRepository>()));',
]);
assert.ok(bindingMerge.content.includes('Get.lazyPut<TurnRepository>'));
assert.ok(bindingMerge.content.includes('Get.lazyPut<GetTurnDetailUseCase>'));
assert.deepEqual(bindingMerge.added, ['GetTurnDetailUseCase']);
assert.equal(isUnmodifiedGeneratedFile('same-hash', 'same-hash'), true);
assert.equal(isUnmodifiedGeneratedFile('manual-edit-hash', 'same-hash'), false);
assert.equal(isUnmodifiedGeneratedFile('same-hash', undefined), false);


// Named-parameter method declarations are recognized; calls inside another method are not mistaken for declarations.
const namedParameterRepository = `abstract class UserRepository {
  Future<UserEntity> getUser({required int id});
  void watchUsers() {
    getUser(id: 1);
  }
}
`;
const namedParameterMerge = mergeDartClassMembers(namedParameterRepository, 'UserRepository', [], [
  '  Future<UserEntity> getUser({required int id});',
  '  Future<List<UserEntity>> getUsers();',
]);
assert.deepEqual(namedParameterMerge.skipped, ['getUser']);
assert.deepEqual(namedParameterMerge.added, ['getUsers']);

const oldGeneratedMethod = `  @override
  Future<String> getUser({required int id}) async {
    return 'generated';
  }`;
const newGeneratedMethod = `  @override
  Future<int> getUser({required int id}) async {
    return id;
  }`;
const generatedRepositorySource = `class UserRepositoryImpl {
${oldGeneratedMethod}
}
`;
const extractedGeneratedMethod = extractDartClassMember(generatedRepositorySource, 'UserRepositoryImpl', 'getUser');
assert.ok(extractedGeneratedMethod);
const generatedMemberMerge = mergeDartClassMembers(
  generatedRepositorySource,
  'UserRepositoryImpl',
  [],
  [newGeneratedMethod],
  { getUser: hashDartMember(extractedGeneratedMethod!) },
  { getUser: hashDartMember(`${oldGeneratedMethod}\n`) },
);
assert.deepEqual(generatedMemberMerge.updated, ['getUser']);
assert.match(generatedMemberMerge.content, /Future<int> getUser/);

const manuallyEditedRepositorySource = generatedRepositorySource.replace("return 'generated';", "return 'custom';");
const manuallyEditedMethod = extractDartClassMember(manuallyEditedRepositorySource, 'UserRepositoryImpl', 'getUser');
assert.ok(manuallyEditedMethod);
const protectedMethodMerge = mergeDartClassMembers(
  manuallyEditedRepositorySource,
  'UserRepositoryImpl',
  [],
  [newGeneratedMethod],
  { getUser: hashDartMember(extractedGeneratedMethod!) },
  { getUser: hashDartMember(`${oldGeneratedMethod}\n`) },
);
assert.deepEqual(protectedMethodMerge.conflicts, ['getUser']);
assert.match(protectedMethodMerge.content, /return 'custom';/);
assert.doesNotMatch(protectedMethodMerge.content, /Future<int> getUser/);

const turnLikeRepositorySource = `class TurnRepositoryImpl implements TurnRepository {
  final TurnApiProvider apiProvider;

  const TurnRepositoryImpl({
    required this.apiProvider,
  });

  @override
  Future<Map<String, int>> getDictionary({required Map<String, int> filter}) async {
    if (filter.isEmpty) {
      return <String, int>{};
    }
    return filter;
  }
}
`;
const turnLikeMember = extractDartClassMember(turnLikeRepositorySource, 'TurnRepositoryImpl', 'getDictionary');
assert.ok(turnLikeMember);
const updatedTurnLikeMember = `  @override
  Future<Map<String, int>> getDictionary({required Map<String, int> filter}) async {
    return Map<String, int>.from(filter);
  }`;
const turnLikeMerge = mergeDartClassMembers(
  turnLikeRepositorySource,
  'TurnRepositoryImpl',
  [],
  [updatedTurnLikeMember],
  { getDictionary: hashDartMember(turnLikeMember!) },
  { getDictionary: hashDartMember(`${turnLikeMember!.trimEnd()}\n`) },
);
assert.deepEqual(turnLikeMerge.updated, ['getDictionary']);
assert.match(turnLikeMerge.content, /Map<String, int>\.from\(filter\)/);
assert.match(turnLikeMerge.content, /const TurnRepositoryImpl/);


const requestBodyDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Request body', version: '1.0.0' },
  security: [],
  paths: {
    '/users': {
      post: {
        operationId: 'createUser',
        parameters: [{ name: 'tenantId', in: 'query', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/CreateUserRequest' },
            },
          },
        },
        responses: {
          '201': { description: 'Created', content: { 'application/json': { schema: { $ref: '#/components/schemas/User' } } } },
          '400': { description: 'Invalid', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        },
      },
    },
  },
  components: {
    schemas: {
      CreateUserRequest: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string' },
          age: { type: 'integer' },
          attributes: { type: 'object', additionalProperties: { type: 'string' } },
        },
      },
      User: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'integer' },
          name: { type: 'string' },
          metadata: { type: 'object', additionalProperties: { type: 'string' } },
          profiles: { type: 'object', additionalProperties: { $ref: '#/components/schemas/Profile' } },
        },
      },
      Profile: { type: 'object', properties: { label: { type: 'string' } } },
      ErrorResponse: { type: 'object', properties: { error: { type: 'string' } } },
    },
  },
}));
const requestBodyPlan = generateOpenApiFeature(
  requestBodyDocument,
  getOpenApiSummary(requestBodyDocument).operations,
  { featureName: 'users' },
);
const createUserOperation = getOpenApiSummary(requestBodyDocument).operations.find((operation) => operation.operationId === 'createUser')!;
const createUserSearchTerms = collectOpenApiSchemaSearchTerms(requestBodyDocument, getOpenApiOperationDefinition(requestBodyDocument, createUserOperation));
assert.ok(createUserSearchTerms.includes('attributes'));
assert.ok(createUserSearchTerms.includes('metadata'));
assert.ok(createUserSearchTerms.includes('Profile'));
const createUserParams = requestBodyPlan.files.find((file) => file.relativePath === 'param/user_param.dart')?.content ?? '';
const createUserProvider = requestBodyPlan.files.find((file) => file.relativePath === 'data/datasources/users_api_provider.dart')?.content ?? '';
const createUserRepositoryImpl = requestBodyPlan.files.find((file) => file.relativePath === 'data/repositories_impl/users_repository_impl.dart')?.content ?? '';
const createUserRepository = requestBodyPlan.files.find((file) => file.relativePath === 'domain/repositories/users_repository.dart')?.content ?? '';
assert.doesNotMatch(requestBodyPlan.files.map((file) => file.relativePath).join('\n'), /create_user_body/);
assert.match(createUserParams, /final String name;/);
assert.match(createUserParams, /final int\? age;/);
assert.match(createUserParams, /final Map<String, String>\? attributes;/);
assert.match(createUserProvider, /required UserParams param/);
assert.match(createUserProvider, /params: param/);
assert.match(createUserProvider, /body: <String, Object\?>/);
assert.match(createUserProvider, /'name': param\.name/);
assert.match(createUserProvider, /if \(param\.age != null\) 'age': param\.age/);
assert.match(createUserProvider, /if \(param\.attributes != null\) 'attributes': param\.attributes/);
assert.match(createUserProvider, /import ['"][^'"]*user_param\.dart['"];?/);
assert.match(createUserProvider, /needToken: false/);
assert.match(createUserRepositoryImpl, /required UserParams param/);
assert.match(createUserRepositoryImpl, /param: param/);
assert.doesNotMatch(createUserRepositoryImpl, /tenantId: param\.tenantId/);
assert.doesNotMatch(createUserRepositoryImpl, /name: param\.name/);
assert.doesNotMatch(createUserRepositoryImpl, /age: param\.age/);
assert.match(createUserRepository, /Future<UserEntity> createUser\(\{\s*required UserParams param,/);
assert.match(createUserRepository, /import .*user_param\.dart/);
const createUserUseCase = requestBodyPlan.files.find((file) => file.relativePath === 'domain/use_cases/post_user_use_case.dart')?.content ?? '';
assert.match(createUserUseCase, /class PostUserUseCase/);
assert.match(createUserUseCase, /param: param/);
assert.doesNotMatch(createUserUseCase, /name: param\.name/);
assert.doesNotMatch(createUserRepository, /ErrorResponseEntity/);
const userResponseModel = requestBodyPlan.files.find((file) => file.relativePath === 'data/models/user_model.dart')?.content ?? '';
const userResponseEntity = requestBodyPlan.files.find((file) => file.relativePath === 'domain/entities/user_entity.dart')?.content ?? '';
assert.match(userResponseModel, /Map<String, String> metadata/);
assert.match(userResponseModel, /Map<String, UserProfilesValue> profiles/);
assert.match(userResponseModel, /MapEntry\(key, UserProfilesValue\.fromJson/);
assert.match(userResponseEntity, /Map<String, UserProfilesValueEntity> profiles/);
assert.match(userResponseModel, /value\.toEntity\(\)/);

// Body fields must travel through the same Params object across use case, repository, and API provider.
const ticketCreateDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Ticket create', version: '1.0.0' },
  paths: {
    '/Ticket/create': {
      post: {
        operationId: 'postTicketCreate',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['title', 'type', 'priority'],
                properties: {
                  title: { type: 'string' },
                  type: { type: 'integer', format: 'int32' },
                  priority: { type: 'integer', format: 'int32' },
                  message: { type: 'object', nullable: true, additionalProperties: true },
                  terminalId: { type: 'integer', format: 'int32', nullable: true },
                },
              },
            },
          },
        },
        responses: { '200': { description: 'Created' } },
      },
    },
  },
}));
const ticketCreatePlan = generateOpenApiFeature(
  ticketCreateDocument,
  getOpenApiSummary(ticketCreateDocument).operations,
  { featureName: 'create_ticket' },
);
const ticketCreateParams = ticketCreatePlan.files.find((file) => file.relativePath === 'param/ticket_create_param.dart')?.content ?? '';
const ticketCreateProvider = ticketCreatePlan.files.find((file) => file.relativePath === 'data/datasources/create_ticket_api_provider.dart')?.content ?? '';
const ticketCreateRepositoryImpl = ticketCreatePlan.files.find((file) => file.relativePath === 'data/repositories_impl/create_ticket_repository_impl.dart')?.content ?? '';
assert.match(ticketCreateParams, /class TicketCreateParams/);
assert.match(ticketCreateParams, /final String title;/);
assert.match(ticketCreateParams, /final int type;/);
assert.match(ticketCreateParams, /final int priority;/);
assert.match(ticketCreateParams, /final Map<String, dynamic>\? message;/);
assert.match(ticketCreateParams, /final int\? terminalId;/);
assert.match(ticketCreateProvider, /Future<CResponse> postTicketCreate\(\{\s*required TicketCreateParams param,/);
assert.match(ticketCreateProvider, /key: ApiRequestKeys\.createTicket\.ticketCreate/);
assert.match(ticketCreateProvider, /urlPath: ApiEndpoints\.createTicket\.ticketCreate/);
assert.match(ticketCreateProvider, /body: <String, Object\?>\{/);
assert.match(ticketCreateProvider, /'title': param\.title/);
assert.match(ticketCreateProvider, /'type': param\.type/);
assert.match(ticketCreateProvider, /'priority': param\.priority/);
assert.match(ticketCreateProvider, /if \(param\.message != null\) 'message': param\.message/);
assert.match(ticketCreateProvider, /if \(param\.terminalId != null\) 'terminalId': param\.terminalId/);
assert.match(ticketCreateProvider, /import ['"][^'"]*ticket_create_param\.dart['"];?/);
assert.match(ticketCreateRepositoryImpl, /postTicketCreate\(\s*param: param/);
assert.doesNotMatch(ticketCreateProvider, /required String title/);
assert.doesNotMatch(ticketCreateProvider, /'title': title/);

const mapAndNoContentDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Map and no content', version: '1.0.0' },
  paths: {
    '/settings': {
      get: {
        operationId: 'getSettings',
        responses: {
          '204': { description: 'No content' },
          '400': { description: 'Error', content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'string' } } } } } },
        },
      },
    },
    '/no-content': {
      get: {
        operationId: 'getNoContent',
        responses: {
          '204': { description: 'No content' },
          default: { description: 'Error fallback', content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'string' } } } } } },
        },
      },
    },
    '/dictionary': {
      get: {
        operationId: 'getDictionary',
        responses: { '200': { description: 'Dictionary', content: { 'application/json': { schema: { type: 'object', additionalProperties: { type: 'integer' } } } } } },
      },
    },
    '/empty-dictionary': {
      get: {
        operationId: 'getEmptyDictionary',
        responses: { '200': { description: 'Empty dictionary', content: { 'application/json': { schema: { type: 'object', properties: {}, additionalProperties: { type: 'integer' } } } } } },
      },
    },
  },
}));
const mapAndNoContentPlan = generateOpenApiFeature(mapAndNoContentDocument, getOpenApiSummary(mapAndNoContentDocument).operations, { featureName: 'settings' });
const mapAndNoContentRepository = mapAndNoContentPlan.files.find((file) => file.relativePath === 'domain/repositories/settings_repository.dart')?.content ?? '';
const mapAndNoContentImpl = mapAndNoContentPlan.files.find((file) => file.relativePath === 'data/repositories_impl/settings_repository_impl.dart')?.content ?? '';
assert.match(mapAndNoContentRepository, /Future<void> getSettings/);
assert.match(mapAndNoContentRepository, /Future<Map<String, int>> getDictionary/);
assert.match(mapAndNoContentRepository, /Future<Map<String, int>> getEmptyDictionary/);
assert.match(mapAndNoContentImpl, /innerDataMap/);
assert.match(mapAndNoContentImpl, /MapEntry\(key, \(value as num\)\.toInt\(\)\)/);
assert.doesNotMatch(mapAndNoContentRepository, /ErrorEntity/);
assert.match(mapAndNoContentRepository, /Future<void> getNoContent/);

const queryArrayDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Query arrays', version: '1.0.0' },
  paths: {
    '/items/{id}': {
      get: {
        operationId: 'getItems',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'query', required: true, schema: { type: 'integer' } },
          { name: 'tags', in: 'query', required: true, style: 'form', explode: true, schema: { type: 'array', items: { type: 'string' } } },
        ],
        responses: { '200': { description: 'Items', content: { 'application/json': { schema: { type: 'array', items: { type: 'string' } } } } } },
      },
    },
  },
}));
const queryArrayPlan = generateOpenApiFeature(queryArrayDocument, getOpenApiSummary(queryArrayDocument).operations, { featureName: 'items' });
const queryArrayProvider = queryArrayPlan.files.find((file) => file.relativePath === 'data/datasources/items_api_provider.dart')?.content ?? '';
assert.match(queryArrayProvider, /required ItemsParams param/);
assert.match(queryArrayProvider, /params: param/);
assert.match(queryArrayProvider, /import ['"][^'"]*items_param\.dart['"];?/);
assert.doesNotMatch(queryArrayProvider, /required String pathId/);
assert.match(queryArrayProvider, /ApiEndpoints\.items\.items\(\s*params: param/);
const queryArrayParams = queryArrayPlan.files.find((file) => file.relativePath === 'param/items_param.dart')?.content ?? '';
assert.match(queryArrayParams, /final String pathId;/);
assert.match(queryArrayParams, /final int queryId;/);
assert.match(queryArrayProvider, /ApiEndpoints\.items\.items/);
const queryArrayRepository = queryArrayPlan.files.find((file) => file.relativePath === 'domain/repositories/items_repository.dart')?.content ?? '';
const queryArrayRepositoryImpl = queryArrayPlan.files.find((file) => file.relativePath === 'data/repositories_impl/items_repository_impl.dart')?.content ?? '';
const queryArrayUseCase = queryArrayPlan.files.find((file) => file.relativePath === 'domain/use_cases/get_items_use_case.dart')?.content ?? '';
assert.match(queryArrayRepository, /required ItemsParams param/);
assert.match(queryArrayRepositoryImpl, /required ItemsParams param/);
assert.match(queryArrayRepositoryImpl, /param: param/);
assert.doesNotMatch(queryArrayRepositoryImpl, /pathId: param\.pathId/);
assert.doesNotMatch(queryArrayRepositoryImpl, /queryId: param\.queryId/);
assert.match(queryArrayUseCase, /class GetItemsUseCase/);
assert.match(queryArrayUseCase, /param: param/);
const queryArrayEndpoints = queryArrayPlan.files.find((file) => file.strategy === 'apiEndpoints')?.apiEndpointsPatch?.members.join('\n') ?? '';
assert.match(queryArrayEndpoints, /String items\(\{required ItemsParams params\}\)/);
assert.match(queryArrayEndpoints, /buildQueryResult\(/);
assert.match(queryArrayEndpoints, /baseUrl: '\$_v1\/items\/\$\{params\.pathId\}'/);
assert.match(queryArrayEndpoints, /'queryId': params\.queryId/);
assert.match(queryArrayEndpoints, /'tags': params\.tags/);
assert.doesNotMatch(queryArrayEndpoints, /Uri\(/);
const queryArrayEndpointPatch = queryArrayPlan.files.find((file) => file.strategy === 'apiEndpoints')?.apiEndpointsPatch;
assert.ok(queryArrayEndpointPatch);
const legacyQueryArrayMember = queryArrayEndpointPatch?.legacyMembers?.find((member) => member.includes(' items('));
assert.ok(legacyQueryArrayMember);
const legacyQueryArraySource = `final class ApiEndpoints {
  const ApiEndpoints._();
  static const Items items = Items();
}

final class Items {
  const Items();

${legacyQueryArrayMember!.split('\n').map((line) => `  ${line}`).join('\n')}
}
`;
const migratedQueryArray = mergeApiEndpointsSource(legacyQueryArraySource, queryArrayEndpointPatch!);
assert.ok(migratedQueryArray.updatedMembers.includes('items'));
assert.match(migratedQueryArray.content, /buildQueryResult\(/);
assert.doesNotMatch(migratedQueryArray.content, /queryParameters:/);

const loungePathDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Lounge path params', version: '1.0.0' },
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
const loungePathPlan = generateOpenApiFeature(loungePathDocument, getOpenApiSummary(loungePathDocument).operations, { featureName: 'terminal_shift' });
const loungeParams = loungePathPlan.files.find((file) => file.relativePath === 'param/shifts_by_vehicle_param.dart')?.content ?? '';
const loungeUseCase = loungePathPlan.files.find((file) => file.relativePath === 'domain/use_cases/get_shifts_by_vehicle_use_case.dart')?.content ?? '';
const loungeRepository = loungePathPlan.files.find((file) => file.relativePath === 'domain/repositories/terminal_shift_repository.dart')?.content ?? '';
const loungeRepositoryImpl = loungePathPlan.files.find((file) => file.relativePath === 'data/repositories_impl/terminal_shift_repository_impl.dart')?.content ?? '';
const loungeProvider = loungePathPlan.files.find((file) => file.relativePath === 'data/datasources/terminal_shift_api_provider.dart')?.content ?? '';
const loungeRequestKeys = loungePathPlan.files.find((file) => file.strategy === 'apiRequestKeys')?.apiRequestKeysPatch?.members.join('\n') ?? '';
assert.match(loungeParams, /final int loungeId;/);
assert.match(loungeParams, /final int vehicleId;/);
assert.match(loungeUseCase, /class GetShiftsByVehicleUseCase/);
assert.match(loungeUseCase, /call\(ShiftsByVehicleParams param\)/);
assert.match(loungeUseCase, /terminalShiftRepository\.getLoungeLoungeIdShiftsByVehicleVehicleId\(\s*param: param/);
assert.match(loungeRepository, /getLoungeLoungeIdShiftsByVehicleVehicleId\(\{\s*required ShiftsByVehicleParams param/);
assert.match(loungeRepositoryImpl, /getLoungeLoungeIdShiftsByVehicleVehicleId\(\{\s*required ShiftsByVehicleParams param/);
assert.match(loungeRepositoryImpl, /param: param/);
assert.match(loungeProvider, /key: ApiRequestKeys\.terminalShift\.shiftsByVehicle/);
assert.match(loungeRequestKeys, /String get shiftsByVehicle => 'terminal_shift-lounge-lounge-id-shifts-by-vehicle-vehicle-id';/);
assert.match(loungeProvider, /required ShiftsByVehicleParams param/);
assert.match(loungeProvider, /import ['"][^'"]*shifts_by_vehicle_param\.dart['"];?/);
assert.match(loungeProvider, /ApiEndpoints\.terminalShift\.shiftsByVehicle\(\s*params: param/);
const loungeEndpointMembers = loungePathPlan.files.find((file) => file.strategy === 'apiEndpoints')?.apiEndpointsPatch?.members.join('\n') ?? '';
assert.match(loungeEndpointMembers, /String shiftsByVehicle\(\{required ShiftsByVehicleParams params\}\)/);
assert.match(loungeEndpointMembers, /\$\{params\.loungeId\}/);
assert.match(loungeEndpointMembers, /\$\{params\.vehicleId\}/);

// Route-derived naming removes repeated controller prefixes and path parameter noise.
const subscriptionHistoryDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Subscription history naming', version: '1.0.0' },
  paths: {
    '/driver/driver-terminal/{terminalId}/subscription-history': {
      get: {
        operationId: 'getDriverDriverTerminalIdSubscriptionHistory',
        parameters: [
          { name: 'terminalId', in: 'path', required: true, schema: { type: 'integer' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/DriverDriverTerminalIdSubscriptionHistory' },
              },
            },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      DriverDriverTerminalIdSubscriptionHistory: {
        type: 'object',
        properties: {
          data: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                price: { type: 'integer' },
                startDate: { type: 'string', nullable: true },
                expirationDate: { type: 'string', nullable: true },
                validityTime: { type: 'integer' },
              },
            },
          },
        },
      },
    },
  },
}));
const subscriptionHistoryPlan = generateOpenApiFeature(
  subscriptionHistoryDocument,
  getOpenApiSummary(subscriptionHistoryDocument).operations,
  { featureName: 'driver' },
);
const subscriptionHistoryEntity = subscriptionHistoryPlan.files.find(
  (file) => file.relativePath === 'domain/entities/subscription_history_entity.dart',
)?.content ?? '';
const subscriptionHistoryUseCase = subscriptionHistoryPlan.files.find(
  (file) => file.relativePath === 'domain/use_cases/get_subscription_history_use_case.dart',
)?.content ?? '';
const subscriptionHistoryProvider = subscriptionHistoryPlan.files.find(
  (file) => file.relativePath === 'data/datasources/driver_api_provider.dart',
)?.content ?? '';
const subscriptionHistoryEndpointMembers = subscriptionHistoryPlan.files.find(
  (file) => file.strategy === 'apiEndpoints',
)?.apiEndpointsPatch?.members.join('\n') ?? '';
const subscriptionHistoryRequestKeyMembers = subscriptionHistoryPlan.files.find(
  (file) => file.strategy === 'apiRequestKeys',
)?.apiRequestKeysPatch?.members.join('\n') ?? '';
assert.match(subscriptionHistoryEntity, /class SubscriptionHistoryEntity/);
assert.match(subscriptionHistoryEntity, /List<SubscriptionHistoryDataEntity> data/);
assert.match(subscriptionHistoryUseCase, /class GetSubscriptionHistoryUseCase/);
assert.match(subscriptionHistoryUseCase, /extends UseCase</);
assert.match(subscriptionHistoryProvider, /ApiEndpoints\.driver\.subscriptionHistory\(/);
assert.match(subscriptionHistoryProvider, /required int terminalId/);
assert.match(subscriptionHistoryEndpointMembers, /String subscriptionHistory\(\{required int terminalId\}\)/);
assert.match(subscriptionHistoryRequestKeyMembers, /String get subscriptionHistory => 'driver-driver-terminal-id-subscription-history';/);
assert.ok(subscriptionHistoryPlan.files.some((file) => file.relativePath === 'domain/use_cases/get_subscription_history_use_case.dart'));
assert.ok(subscriptionHistoryPlan.files.every((file) => !file.relativePath.includes('domain/usecases/')));

const schemaNameDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Response schema naming', version: '1.0.0' },
  paths: {
    '/driver/driver-terminal/{terminalId}/subscription-history': {
      get: {
        operationId: 'getDriverDriverTerminalIdSubscriptionHistory',
        parameters: [
          { name: 'terminalId', in: 'path', required: true, schema: { type: 'integer' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/DriverDriverTerminalIdSubscriptionHistory' },
              },
            },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      DriverDriverTerminalIdSubscriptionHistory: {
        type: 'object',
        properties: {
          price: { type: 'integer' },
          startDate: { type: 'string', nullable: true },
        },
      },
    },
  },
}));
const schemaNamePlan = generateOpenApiFeature(
  schemaNameDocument,
  getOpenApiSummary(schemaNameDocument).operations,
  { featureName: 'driver' },
);
const schemaNameEntity = schemaNamePlan.files.find(
  (file) => file.relativePath === 'domain/entities/subscription_history_entity.dart',
)?.content ?? '';
assert.match(schemaNameEntity, /class SubscriptionHistoryEntity/);
assert.doesNotMatch(schemaNameEntity, /DriverDriverTerminalIdSubscriptionHistoryEntity/);

const deepObjectQueryDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Deep object query', version: '1.0.0' },
  paths: {
    '/search': {
      get: {
        operationId: 'searchItems',
        parameters: [{ name: 'filter', in: 'query', style: 'deepObject', schema: { type: 'object', properties: { id: { type: 'integer' } } } }],
        responses: { '200': { description: 'OK', content: { 'application/json': { schema: { type: 'string' } } } } },
      },
    },
  },
}));
const deepObjectQueryPlan = generateOpenApiFeature(deepObjectQueryDocument, getOpenApiSummary(deepObjectQueryDocument).operations, { featureName: 'search' });
const deepObjectEndpoints = deepObjectQueryPlan.files.find((file) => file.strategy === 'apiEndpoints')?.apiEndpointsPatch?.members.join('\n') ?? '';
const deepObjectProvider = deepObjectQueryPlan.files.find((file) => file.relativePath === 'data/datasources/search_api_provider.dart')?.content ?? '';
assert.match(deepObjectProvider, /Future<CResponse> searchItems\(\{\s*Map<String, dynamic>\? filter,/);
assert.match(deepObjectProvider, /ApiEndpoints\.search\.search\(\s*filter: filter/);
assert.doesNotMatch(deepObjectProvider, /SearchItemsParams|params: param/);
assert.match(deepObjectEndpoints, /buildQueryResult\(/);
assert.match(deepObjectEndpoints, /String search\(\{Map<String, dynamic>\? filter\}\)/);
assert.match(deepObjectEndpoints, /'filter': filter/);
assert.doesNotMatch(deepObjectEndpoints, /params\.filter/);
assert.doesNotMatch(deepObjectEndpoints, /queryParameters:/);

const authDefaultDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Auth default', version: '1.0.0' },
  paths: {
    '/private': {
      get: {
        operationId: 'getPrivate',
        responses: { '200': { description: 'OK', content: { 'application/json': { schema: { type: 'string' } } } } },
      },
    },
  },
}));
const authDefaultPlan = generateOpenApiFeature(authDefaultDocument, getOpenApiSummary(authDefaultDocument).operations, { featureName: 'auth' });
const authDefaultProvider = authDefaultPlan.files.find((file) => file.relativePath === 'data/datasources/auth_api_provider.dart')?.content ?? '';
assert.doesNotMatch(authDefaultProvider, /needToken: false/);


const reservedAndCollidingFieldsDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Reserved and colliding fields', version: '1.0.0' },
  paths: {
    '/fields': {
      get: {
        operationId: 'getFields',
        responses: { '200': { description: 'OK', content: { 'application/json': { schema: { type: 'object', properties: {
          'user-id': { type: 'string' },
          'user_id': { type: 'string' },
          class: { type: 'string' },
        } } } } } },
      },
    },
  },
}));
const reservedAndCollidingPlan = generateOpenApiFeature(reservedAndCollidingFieldsDocument, getOpenApiSummary(reservedAndCollidingFieldsDocument).operations, { featureName: 'fields' });
const reservedAndCollidingModel = reservedAndCollidingPlan.files.find((file) => file.relativePath === 'data/models/fields_model.dart')?.content ?? '';
assert.match(reservedAndCollidingModel, /final String userId;/);
assert.match(reservedAndCollidingModel, /final String userId2;/);
assert.match(reservedAndCollidingModel, /final String classValue;/);


// ApiEndpoints integration keeps URL construction out of ApiProvider and extends the central endpoint file safely.
const accessDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.4',
  info: { title: 'Access', version: '1.0.0' },
  security: [{ bearerAuth: [] }],
  paths: {
    '/Access/EnabledAuthorize': {
      get: {
        operationId: 'getAccessEnabledAuthorize',
        responses: { '200': { description: 'OK', content: { 'application/json': { schema: { type: 'boolean' } } } } },
      },
    },
    '/Access/EditRole/{roleId}': {
      put: {
        operationId: 'putAccessEditRoleRoleId',
        parameters: [{ name: 'roleId', in: 'path', required: true, schema: { type: 'integer' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object', required: ['entityType'], properties: {
              entityType: { type: 'integer', enum: [1, 2] },
              title: { type: 'string' },
            },
          } } },
        },
        responses: { '204': { description: 'Updated' } },
      },
    },
  },
}));
const accessPlan = generateOpenApiFeature(accessDocument, getOpenApiSummary(accessDocument).operations, { featureName: 'access' });
const accessProvider = accessPlan.files.find((file) => file.relativePath === 'data/datasources/access_api_provider.dart')?.content ?? '';
const accessParams = accessPlan.files.find((file) => file.relativePath === 'param/access_edit_role_param.dart')?.content ?? '';
const accessEndpointFile = accessPlan.files.find((file) => file.strategy === 'apiEndpoints');
const accessRequestKeysFile = accessPlan.files.find((file) => file.strategy === 'apiRequestKeys');
assert.match(accessProvider, /urlPath: ApiEndpoints\.access\.enabledAuthorize/);
assert.match(accessProvider, /key: ApiRequestKeys\.access\.editRole/);
assert.match(accessProvider, /required AccessEditRoleParams param/);
assert.match(accessProvider, /params: param/);
assert.match(accessProvider, /'entityType': param\.entityType/);
assert.match(accessProvider, /body: <String, Object\?>\{[\s\S]*'entityType': param\.entityType/);
assert.match(accessProvider, /if \(param\.title != null\) 'title': param\.title/);
assert.match(accessProvider, /import ['"][^'"]*access_edit_role_param\.dart['"];?/);
assert.doesNotMatch(accessProvider, /DioConfig\([\s\S]*?data:/);
assert.match(accessProvider, /dioConfig: DioConfig\([\s\S]*?\),\s*body: <String, Object\?>\{/);
assert.match(accessParams, /final int roleId;/);
assert.match(accessParams, /final int entityType;/);
assert.match(accessParams, /final String\? title;/);
assert.ok(accessEndpointFile?.apiEndpointsPatch);
assert.ok(accessRequestKeysFile?.apiRequestKeysPatch);
assert.equal(accessRequestKeysFile?.relativePath, 'lib/app/api_network/api_request_keys.dart');
assert.match(accessRequestKeysFile?.apiRequestKeysPatch?.members.join('\n') ?? '', /String get editRole => 'access-edit-role-role-id';/);
assert.match(accessEndpointFile?.apiEndpointsPatch?.members.join('\n') ?? '', /String get enabledAuthorize => '\$_v1\/Access\/EnabledAuthorize';/);
assert.match(accessEndpointFile?.apiEndpointsPatch?.members.join('\n') ?? '', /String editRole\(\{/);
assert.match(accessEndpointFile?.apiEndpointsPatch?.members.join('\n') ?? '', /'\$_v1\/Access\/EditRole\/\$\{params\.roleId\}'/);
assert.match(accessEndpointFile?.apiEndpointsPatch?.members.join('\n') ?? '', /required AccessEditRoleParams params/);
assert.ok(accessEndpointFile?.apiEndpointsPatch?.imports?.some((value) => value.includes('access_edit_role_param.dart')));
assert.match(accessProvider, /ApiEndpoints\.access\.editRole\(\s*params: param/);
assert.ok(!accessPlan.warnings.some((warning) => warning.includes('security requirement')));
assert.ok(!accessPlan.warnings.some((warning) => warning.includes('enum constraint')));

const rawBodyDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Raw request body', version: '1.0.0' },
  paths: {
    '/token': {
      post: {
        operationId: 'postToken',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'string' } } },
        },
        responses: { '200': { description: 'OK' } },
      },
    },
  },
}));
const rawBodyPlan = generateOpenApiFeature(rawBodyDocument, getOpenApiSummary(rawBodyDocument).operations, { featureName: 'auth' });
const rawBodyProvider = rawBodyPlan.files.find((file) => file.relativePath === 'data/datasources/auth_api_provider.dart')?.content ?? '';
assert.match(rawBodyProvider, /Future<CResponse> postToken\(\{\s*required String body,/);
assert.match(rawBodyProvider, /body: body/);
assert.doesNotMatch(rawBodyProvider, /TokenParams|param\.body/);
assert.doesNotMatch(rawBodyPlan.files.map((file) => file.relativePath).join('\n'), /token_param\.dart/);
assert.doesNotMatch(rawBodyProvider, /DioConfig\([\s\S]*?data:/);
const rawBodyConfigStart = rawBodyProvider.indexOf('dioConfig: DioConfig(');
const rawBodyConfigEnd = rawBodyProvider.indexOf('),\n      body:', rawBodyConfigStart);
assert.ok(rawBodyConfigStart >= 0 && rawBodyConfigEnd > rawBodyConfigStart, 'raw body must follow the closed DioConfig argument');
assert.doesNotMatch(rawBodyProvider.slice(rawBodyConfigStart, rawBodyConfigEnd), /\bbody:/);
assert.match(rawBodyProvider, /dioConfig: DioConfig\([\s\S]*?\),\s*body: body/);

const singleBodyFieldDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3',
  info: { title: 'Single body field', version: '1.0.0' },
  paths: {
    '/notes': {
      post: {
        operationId: 'createNote',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['content'], properties: { content: { type: 'string' } } } } },
        },
        responses: { '200': { description: 'OK' } },
      },
    },
  },
}));
const singleBodyFieldPlan = generateOpenApiFeature(singleBodyFieldDocument, getOpenApiSummary(singleBodyFieldDocument).operations, { featureName: 'notes' });
const singleBodyFieldProvider = singleBodyFieldPlan.files.find((file) => file.relativePath === 'data/datasources/notes_api_provider.dart')?.content ?? '';
assert.match(singleBodyFieldProvider, /Future<CResponse> createNote\(\{\s*required String content,/);
assert.match(singleBodyFieldProvider, /'content': content/);
assert.doesNotMatch(singleBodyFieldProvider, /NoteParams|param\.content/);
assert.doesNotMatch(singleBodyFieldPlan.files.map((file) => file.relativePath).join('\n'), /note_param\.dart/);

const existingApiEndpoints = `final class ApiEndpoints {
  const ApiEndpoints._();
  static const Splash splash = Splash();
}

final class Splash {
  const Splash();
  String get ping => '\$_v1/ping';
}
`;
const mergedApiEndpoints = mergeApiEndpointsSource(existingApiEndpoints, accessEndpointFile!.apiEndpointsPatch!);
assert.equal(mergedApiEndpoints.error, undefined);
assert.match(mergedApiEndpoints.content, /import ['"][^'"]*access_edit_role_param\.dart['"];?/);
assert.match(mergedApiEndpoints.content, /static const Access access = Access\(\);/);
assert.match(mergedApiEndpoints.content, /final class Access/);
assert.match(mergedApiEndpoints.content, /String get enabledAuthorize/);
const mergedAgain = mergeApiEndpointsSource(mergedApiEndpoints.content, accessEndpointFile!.apiEndpointsPatch!);
assert.equal(mergedAgain.content, mergedApiEndpoints.content);
const legacyAccessMember = accessEndpointFile!.apiEndpointsPatch!.legacyMembers?.find((member) => member.includes(' editRole('));
assert.ok(legacyAccessMember);
const legacyAccessSource = `final class ApiEndpoints {
  const ApiEndpoints._();
  static const Access access = Access();
}

final class Access {
  const Access();

${legacyAccessMember!.split('\n').map((line) => `  ${line}`).join('\n')}
}
`;
const migratedAccess = mergeApiEndpointsSource(legacyAccessSource, accessEndpointFile!.apiEndpointsPatch!);
assert.equal(migratedAccess.error, undefined);
assert.ok(migratedAccess.updatedMembers.includes('editRole'));
assert.match(migratedAccess.content, /editRole\(\{required AccessEditRoleParams params\}\)/);
assert.doesNotMatch(migratedAccess.content, /queryParameters:/);
const manualAccessSource = `final class ApiEndpoints {
  const ApiEndpoints._();
  static const Access access = Access();
}

final class Access {
  const Access();
  String get enabledAuthorize => 'manual-path';
  String get customManualEndpoint => '\$_v1/manual';
}
`;
const manualAccessMerged = mergeApiEndpointsSource(manualAccessSource, accessEndpointFile!.apiEndpointsPatch!);
assert.match(manualAccessMerged.content, /enabledAuthorize => 'manual-path'/);
assert.match(manualAccessMerged.content, /customManualEndpoint/);
assert.match(manualAccessMerged.content, /String editRole/);

const newRequestKeysSource = renderApiRequestKeysSource(accessRequestKeysFile!.apiRequestKeysPatch!);
assert.match(newRequestKeysSource, /final class ApiRequestKeys/);
assert.match(newRequestKeysSource, /static const Access access = Access\(\);/);
assert.match(newRequestKeysSource, /String get editRole => 'access-edit-role-role-id';/);
const existingRequestKeys = `final class ApiRequestKeys {
  const ApiRequestKeys._();
  static const Splash splash = Splash();
}

final class Splash {
  const Splash();
  String get checkUpdate => 'splash-common-app-check-update-1-(version)';
}
`;
const mergedRequestKeys = mergeApiRequestKeysSource(existingRequestKeys, accessRequestKeysFile!.apiRequestKeysPatch!);
assert.equal(mergedRequestKeys.error, undefined);
assert.match(mergedRequestKeys.content, /static const Access access = Access\(\);/);
assert.match(mergedRequestKeys.content, /String get editRole => 'access-edit-role-role-id';/);
const mergedRequestKeysAgain = mergeApiRequestKeysSource(mergedRequestKeys.content, accessRequestKeysFile!.apiRequestKeysPatch!);
assert.equal(mergedRequestKeysAgain.content, mergedRequestKeys.content);

// Configurable envelope ignore fields must not leak transport metadata into generated models.
const customEnvelopeDocument = parseOpenApiDocument(JSON.stringify({
  openapi: '3.0.3', info: { title: 'Envelope ignore', version: '1.0.0' },
  paths: { '/result': { get: { operationId: 'getResult', responses: { '200': { description: 'OK', content: { 'application/json': { schema: {
    type: 'object', properties: {
      value: { type: 'string' },
      statusCode: { type: 'integer', enum: [0, 1] },
      trace: { type: 'string' },
    },
  } } } } } } } },
}));
const customEnvelopePlan = generateOpenApiFeature(customEnvelopeDocument, getOpenApiSummary(customEnvelopeDocument).operations, {
  featureName: 'result',
  responseEnvelopeIgnoreFields: ['statusCode', 'trace'],
});
const customEnvelopeModel = customEnvelopePlan.files.find((file) => file.relativePath === 'data/models/result_model.dart')?.content ?? '';
assert.match(customEnvelopeModel, /final String value;/);
assert.doesNotMatch(customEnvelopeModel, /statusCode/);
assert.doesNotMatch(customEnvelopeModel, /trace/);

console.log('All generator tests passed.');
