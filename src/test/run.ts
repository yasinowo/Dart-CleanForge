import * as assert from 'node:assert/strict';
import { generateDartFiles } from '../generator/dart_generator';
import { sanitizeJsonText } from '../generator/schema_parser';
import { GeneratorOptions, ParserOptions } from '../generator/types';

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
  rootParserMode: 'stringResponse',
  useDataDataWrapper: true,
  dataWrapperFunction: 'dataData',
  entityImport: '../../domain/entities/app_config_entity.dart',
  dataConverterImport: '../../../../core/utils/data_converter.dart',
  useConstConstructors: true,
  generateMapFactory: false,
  generateToJson: false,
  fileHeader: '',
};

assert.doesNotThrow(() => JSON.parse(sanitizeJsonText(appConfigJson)));
const generated = generateDartFiles(appConfigJson, 'AppConfig', parserOptions, generatorOptions);

// dataData mode infers the root class from response.data, without generating a redundant Data class.
assert.match(generated.entity, /class AppConfigEntity/);
assert.match(generated.entity, /const AppConfigEntity\(/);
assert.match(generated.entity, /final bool isActive;/);
assert.match(generated.entity, /final int locationTimeOut;/);
assert.doesNotMatch(generated.entity, /AppConfigDataEntity/);
assert.doesNotMatch(generated.entity, /fromJson|toJson|copyWith|toEntity/);

assert.match(generated.model, /import '\.\.\/\.\.\/domain\/entities\/app_config_entity\.dart';/);
assert.match(generated.model, /factory AppConfigModel\.fromJson\(\{required String response\}\)/);
assert.match(generated.model, /final Map<String, dynamic> json = dataData\(data: jsonDecode\(response\)\);/);
assert.match(generated.model, /isActive: json\['isActive'\] as bool/);
assert.match(generated.model, /locationTimeOut: \(json\['locationTimeOut'\] as num\)\.toInt\(\)/);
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
assert.match(listGenerated.model, /displayName: json\['display_name'\] as String\?/);
assert.match(listGenerated.entity, /final String\? displayName;/);
assert.match(listGenerated.entity, /final double\? score;/);
assert.match(listGenerated.model, /\(json\['score'\] as num\?\)\?\.toDouble\(\)/);
assert.match(listGenerated.model, /ItemModel\.fromJson\(item as Map<String, dynamic>\)/);

const nullableListItems = generateDartFiles(
  '{"data":{"items":[{"id":1},null]}}',
  'Feed',
  parserOptions,
  generatorOptions,
);
assert.match(nullableListItems.model, /final List<ItemModel\?> items;/);
assert.match(nullableListItems.entity, /final List<ItemEntity\?> items;/);
assert.match(nullableListItems.model, /item != null \? ItemModel\.fromJson/);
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
assert.match(renamedGenerated.model, /dataToken: json\['data'\] != null/);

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
assert.match(mapModeGenerated.model, /factory PlainModel\.fromJson\(Map<String, dynamic> json\)/);
assert.doesNotMatch(mapModeGenerated.model, /dart:convert|dataData|String response/);

const standardHelpersGenerated = generateDartFiles(
  '{"data":{"id":1,"created_at":"2026-07-21T10:15:30Z"}}',
  'AuditRecord',
  { ...parserOptions, inferDateTime: true },
  {
    ...generatorOptions,
    generateMapFactory: true,
    generateToJson: true,
    fileHeader: '// Generated by Dart CleanForge.',
  },
);
assert.match(standardHelpersGenerated.model, /^\/\/ Generated by Dart CleanForge\./);
assert.match(standardHelpersGenerated.model, /final DateTime createdAt;/);
assert.match(standardHelpersGenerated.model, /return AuditRecordModel\.fromMap\(json\);/);
assert.match(standardHelpersGenerated.model, /factory AuditRecordModel\.fromMap\(Map<String, dynamic> json\)/);
assert.match(standardHelpersGenerated.model, /DateTime\.parse\(json\['created_at'\] as String\)/);
assert.match(standardHelpersGenerated.model, /'created_at': createdAt\.toIso8601String\(\)/);
assert.doesNotMatch(standardHelpersGenerated.entity, /toJson/);

const rootArrayGenerated = generateDartFiles(
  '[{"id":1},{"id":2}]',
  'UserCollection',
  { ...parserOptions, sampleJsonMode: 'root', rootArrayFieldName: 'users' },
  { ...generatorOptions, generateMapFactory: true },
);
assert.match(rootArrayGenerated.model, /final List<UserModel> users;/);
assert.match(rootArrayGenerated.model, /final List<dynamic> json = dataData\(data: jsonDecode\(response\)\) as List<dynamic>;/);
assert.match(rootArrayGenerated.model, /return UserCollectionModel\.fromList\(json\);/);
assert.match(rootArrayGenerated.model, /factory UserCollectionModel\.fromList\(List<dynamic> json\)/);

const sortedGenerated = generateDartFiles(
  '{"zeta":1,"alpha":2}',
  'Sorted',
  { ...parserOptions, sampleJsonMode: 'root', sortFieldsAlphabetically: true },
  generatorOptions,
);
assert.ok(sortedGenerated.entity.indexOf('alpha') < sortedGenerated.entity.indexOf('zeta'));

console.log('All generator tests passed.');
