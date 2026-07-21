# Dart CleanForge

Dart CleanForge is a VS Code extension that generates production-oriented Dart `Model` and domain `Entity` files from JSON for Flutter projects that use a Clean Architecture-style feature structure.

It is template-based and intentionally keeps serialization concerns in Models while Entities contain only immutable fields and constructors.

## Default project contract

The defaults follow this structure:

```text
lib/features/<feature>/data/model/<name>_model.dart
lib/features/<feature>/domain/entities/<name>_entity.dart
```

The default root factory always accepts a string response:

```dart
factory AppConfigModel.fromJson({required String response}) {
  final Map<String, dynamic> json = dataData(data: jsonDecode(response));

  return AppConfigModel(
    // fields inferred from the object returned by dataData(...)
  );
}
```

`dataData(...)` is assumed to extract the API wrapper, usually the root `data` key. Given this sample:

```json
{
  "data": {
    "isActive": false,
    "locationTimeOut": 5
  }
}
```

the default result is a flat `AppConfigModel` and `AppConfigEntity`. Redundant `AppConfigDataModel` and `AppConfigDataEntity` classes are not generated.

Wrapper extraction is used only for schema inference. Generated code does not access `json['data']` again after calling `dataData(...)`.

## Usage

Run **Dart CleanForge: Generate Model & Entity from JSON** from the Command Palette or the editor context menu when JSON is selected.

The extension then:

1. asks for a feature folder, such as `feature_app_config`;
2. asks for a root class, such as `AppConfig`;
3. obtains JSON from selected text, clipboard, or a paste prompt;
4. safely removes trailing commas before `}` and `]`;
5. infers primitives, nested objects, arrays, nullability, missing fields, and optional ISO-8601 `DateTime` values;
6. generates separate Model and Entity files;
7. calculates imports from the actual output paths;
8. creates missing output folders or uses the configured fallback;
9. handles existing files according to the overwrite setting;
10. formats generated Dart files when a formatter is available.

A complete generated example is available in:

```text
examples/app_config_model.dart
examples/app_config_entity.dart
```

## Recommended project settings

These values are the extension defaults:

```json
{
  "dartCleanForge.featuresRoot": "lib/features",
  "dartCleanForge.dataModelPath": "data/model",
  "dartCleanForge.entityPath": "domain/entities",
  "dartCleanForge.createFoldersIfMissing": true,
  "dartCleanForge.fallbackToGeneratedFolder": true,
  "dartCleanForge.generatedPath": "generated",

  "dartCleanForge.rootParserMode": "stringResponse",
  "dartCleanForge.useDataDataWrapper": true,
  "dartCleanForge.dataWrapperFunction": "dataData",
  "dartCleanForge.dataConverterPath": "lib/core/utils/data_converter.dart",
  "dartCleanForge.dataConverterImport": "../../../../core/utils/data_converter.dart",
  "dartCleanForge.sampleJsonMode": "dataData",
  "dartCleanForge.sampleJsonPath": "data",

  "dartCleanForge.modelSuffix": "Model",
  "dartCleanForge.entitySuffix": "Entity",
  "dartCleanForge.useConstConstructors": true,
  "dartCleanForge.generateMapFactory": false,
  "dartCleanForge.generateToJson": false,
  "dartCleanForge.fileHeader": "",

  "dartCleanForge.nullableByDefault": false,
  "dartCleanForge.objectFieldsNullable": true,
  "dartCleanForge.listFieldsNullable": false,
  "dartCleanForge.inferDateTime": false,
  "dartCleanForge.emptyListItemType": "dynamic",
  "dartCleanForge.rootArrayFieldName": "items",
  "dartCleanForge.sortFieldsAlphabetically": false,

  "dartCleanForge.nestedDataFieldStyle": "preserve",
  "dartCleanForge.fieldNameOverrides": {},
  "dartCleanForge.classNameOverrides": {},

  "dartCleanForge.importStyle": "relative",
  "dartCleanForge.packageName": "",
  "dartCleanForge.jsonInputSource": "auto",
  "dartCleanForge.overwriteBehavior": "ask",
  "dartCleanForge.openAfterGeneration": "ask",
  "dartCleanForge.formatGeneratedFiles": true
}
```

## Schema source modes

### `dataData` — default

The pasted JSON is treated as a raw API response. Schema inference uses `sampleJsonPath`, which defaults to `data`, matching the value expected from `dataData(...)`.

Both wrapped and already-unwrapped samples are accepted:

```json
{"data": {"token": {}}}
```

```json
{"token": {}}
```

### `root`

The complete JSON response becomes the schema. Use this when response fields such as `isSuccess`, `message`, and `data` must remain part of the generated classes.

```json
{
  "dartCleanForge.sampleJsonMode": "root"
}
```

### `path`

Only a required custom path becomes the schema:

```json
{
  "dartCleanForge.sampleJsonMode": "path",
  "dartCleanForge.sampleJsonPath": "data.result"
}
```

## Alternative parsing styles

The project default remains:

```dart
factory LoginModel.fromJson({required String response})
```

A project that decodes HTTP responses outside the Model can accept decoded JSON instead:

```json
{
  "dartCleanForge.rootParserMode": "map",
  "dartCleanForge.useDataDataWrapper": false,
  "dartCleanForge.sampleJsonMode": "root"
}
```

For an object root this produces:

```dart
factory LoginModel.fromJson(Map<String, dynamic> json)
```

For an array root it produces a `List<dynamic>` factory and stores the generated list in the field configured by `rootArrayFieldName`.

A reusable helper can also be generated without changing the required string-response factory:

```json
{
  "dartCleanForge.generateMapFactory": true
}
```

This adds `fromMap(...)` for object roots or `fromList(...)` for array roots and delegates the root string factory to it.

## Naming rules

- JSON keys become camelCase fields: `access_token` → `accessToken`.
- Class names use PascalCase.
- File names use snake_case.
- Nested objects generate separate Model and Entity classes.
- Object arrays generate item classes and `List<ItemModel>` / `List<ItemEntity>` fields.
- Nullable array items generate types such as `List<ItemModel?>`.
- Empty arrays use `dynamic` unless `emptyListItemType` is changed.
- Conflicting nested class names are automatically scoped or made unique.

For a nested key named `data`, `nestedDataFieldStyle` supports:

```text
preserve     → data
prefixParent → tokenData
suffixParent → dataToken
```

A field can be renamed explicitly:

```json
{
  "dartCleanForge.fieldNameOverrides": {
    "Token.data": "dataToken"
  }
}
```

A nested class can also be renamed without changing its JSON key or property name:

```json
{
  "dartCleanForge.classNameOverrides": {
    "Token.data": "TokenPayload"
  }
}
```

Full schema paths are supported when the same key appears in multiple locations.

## Nullability and type inference

A single JSON sample cannot prove the complete API contract, so nullability remains configurable:

- an explicit `null` produces a nullable Dart type;
- fields missing from some objects in an array become nullable and constructor-optional;
- `objectFieldsNullable: true` treats nested object fields as nullable and optional by default;
- `listFieldsNullable: true` applies the same policy to lists;
- nullable primitive fields remain constructor-required when the key is present but its value is null;
- JSON numeric values use safe `num` conversion for `int` and `double`;
- mixed incompatible sample types fall back to `dynamic`.

ISO-8601 strings can be converted to `DateTime`:

```json
{
  "dartCleanForge.inferDateTime": true
}
```

This generates `DateTime.parse(...)` and, when `generateToJson` is enabled, `toIso8601String()`.

## Serialization contract

Entities contain only:

- final fields;
- const or regular constructors;
- nested Entity classes for real nested domain data.

Entities never contain `fromJson`, `toJson`, `toMap`, `copyWith`, or `toEntity`.

Models always contain `fromJson` and `toEntity()`. Optional Model-only `toJson()` generation is available:

```json
{
  "dartCleanForge.generateToJson": true
}
```

## Import styles

Relative imports are the default and are calculated from real file locations.

Package imports are also supported:

```json
{
  "dartCleanForge.importStyle": "package"
}
```

Dart CleanForge reads the package name from `pubspec.yaml`. It can be overridden explicitly:

```json
{
  "dartCleanForge.packageName": "my_flutter_app"
}
```

When a target is outside `lib` or the package name cannot be resolved, generation falls back to a relative import.

## Workflow controls

JSON input can be controlled with `jsonInputSource`:

```text
auto | selection | clipboard | prompt
```

Existing target files can be handled with `overwriteBehavior`:

```text
ask | overwrite | skip
```

Post-generation behavior can be controlled with `openAfterGeneration`:

```text
ask | model | entity | none
```

A custom file header can be added to both generated files:

```json
{
  "dartCleanForge.fileHeader": "// Generated by Dart CleanForge."
}
```

## Development

```bash
npm install
npm test
npm run package
```

Open the repository in VS Code and press `F5` to launch an Extension Development Host.

The included GitHub Actions workflow runs the TypeScript build, generator tests, and VSIX packaging on pushes and pull requests.

## Marketplace publishing

Before publishing:

1. create or select a VS Code Marketplace publisher;
2. replace `local-development` in `package.json` with the exact publisher ID;
3. add the final Git repository URL to the `repository` field in `package.json`;
4. run `npm test` and `npm run package`;
5. authenticate VSCE and run `npx @vscode/vsce publish`.

Changing `publisher` changes the full Marketplace extension identifier. It does not change command IDs or the `dartCleanForge.*` settings namespace.
