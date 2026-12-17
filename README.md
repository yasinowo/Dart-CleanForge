# Dart CleanForge

Dart CleanForge is a VS Code extension that generates Dart `Model` and domain `Entity` files from JSON, creates a default Clean Architecture feature structure, and adds a Model-based `UseCase` template.

It is template-based and intentionally keeps serialization concerns in Models while Entities contain only immutable fields and constructors.

## Default project contract

The defaults follow this structure:

```text
lib/features/<feature>/
  data/
    datasources/<feature>_remote_data_source.dart
    models/<name>_model.dart
    repositories_impl/<feature>_repository_impl.dart
  domain/
    entities/<name>_entity.dart
    repositories/<feature>_repository.dart
    use_cases/<feature>_<name>_use_case.dart
  presentation/
    screen/<feature>_screen.dart
    controller/<feature>_controller.dart
```

The default root factory accepts the already-extracted API payload as `innerData`:

```dart
factory AppConfigModel.fromJson({required Map<String, dynamic> innerData}) {
  return AppConfigModel(
    // fields are read directly from innerData
  );
}
```

Extract and decode the API response before calling the Model, for example with your shared `extractData<T>()` helper. The Model does not decode a response string or unwrap the API's `data` key. Given this sample:

```json
{
  "data": {
    "isActive": false,
    "locationTimeOut": 5
  }
}
```

the default result is a flat `AppConfigModel` and `AppConfigEntity`. Redundant `AppConfigDataModel` and `AppConfigDataEntity` classes are not generated.

By default, `sampleJsonMode: dataData` still lets the generator infer fields from the `data` object in a raw API response. This affects schema inference only; generated Model code reads the extracted map through `innerData`.

## Usage

Open **Dart CleanForge** from the VS Code Activity Bar. The sidebar is the primary workflow: connect Swagger/OpenAPI, configure generation, search APIs or Models, select multiple endpoints with checkboxes, and press **Generate Feature**. From **Ctrl+Shift+P**, normal use exposes **Dart CleanForge: Open View** so the Command Palette takes you back to the same View instead of starting a separate wizard. Legacy commands stay registered for compatibility and View internals, but are hidden from the normal Command Palette.

The classic JSON workflow is also available from the sidebar and directly from the editor context menu when JSON is selected. It remains supported and continues to use the existing selected-text, clipboard, or paste behavior.

The extension then:

1. asks for a feature folder, such as `auth`;
2. asks for a Model base name, such as `Login` (the extension adds the configured `Model` and `Entity` suffixes);
3. obtains JSON from selected text, clipboard, or a paste prompt;
4. safely removes trailing commas before `}` and `]`;
5. infers primitives, nested objects, arrays, nullability, missing fields, and optional ISO-8601 `DateTime` values;
6. generates separate Model and Entity files;
7. creates the default DataSource, Repository, View, and Controller templates when those files are missing;
8. generates a UseCase template whose return type is the root Entity;
9. calculates imports from the actual output paths and detects a project `UseCase` base class when possible;
10. asks for explicit confirmation before replacing existing Model, Entity, or UseCase files;
11. preserves existing DataSource, Repository, View, and Controller files;
12. formats generated Dart files when a formatter is available.

## OpenAPI Explorer

The Dart CleanForge sidebar is also a standalone OpenAPI browser; generating a feature is optional. After connecting a specification you can:

- Search across paths, operation IDs, tags, parameters, response types, model names and model fields.
- Filter large APIs by HTTP method and tag.
- See how many APIs match the current filters and how many are selected; bulk selection actions disable when they cannot do useful work.
- Distinguish HTTP methods at a glance and get a clear empty state when a search or filter has no matches.
- Click an API to inspect parameters, request body, response status codes and all referenced models.
- Preview response examples without executing the endpoint: documented OpenAPI/Swagger examples are preferred, with a representative JSON sample generated from the response schema when possible. Each preview is labeled as documented or generated and can be copied.
- Click a model to inspect fields, model-to-model references, reverse references and every API that uses it.
- Jump between API and model inspectors without leaving the sidebar.
- Copy endpoint paths, operation IDs and model names.
- Keep the last search, filters and inspected item while the view is re-rendered.

Feature generation remains available from the same view by checking the APIs you want and choosing **Generate Feature**.

### API Runner

The same Explorer can execute an inspected endpoint without generating code. Configure the detected/overridden Base URL in **API Runner**, optionally paste or securely save a Bearer token, open an API in Inspector, fill path/query/header values and the request body, then press **Execute**. Requests are sent by the VS Code extension host rather than the Webview, so browser CORS restrictions do not apply. Bearer tokens saved for reuse are stored in VS Code Secret Storage and are never written into workspace settings or rendered back into the Webview.

The response panel shows status, elapsed time, headers and the full response body. When a JSON response contains a top-level `data` field, CleanForge also shows that inner value separately with **Copy data**, which matches the project `CResponse.innerDataValue` convention. Request body examples are prefilled from OpenAPI `example`, `default`, enum values, or a small schema-derived sample when possible. API Inspector also previews documented response examples or generates a representative sample from the response schema without sending a request; these are clearly distinguished from the live response returned by Execute.

The Runner also includes daily-use API tooling that is independent from Feature generation:

- Star frequently used operations and filter the API list to **Favorites only**.
- Save named request presets per operation (parameters, body, content type, Base URL, and token usage; the token value itself is never stored in a preset).
- Keep a workspace-scoped request history with status, duration, validation result, a bounded response preview, **Load**, and **Run again** actions.
- Validate JSON responses against the documented OpenAPI response schema and show exact mismatch paths such as `$.data.id` or missing required fields.
- Copy the configured request as a ready-to-run cURL command. If Bearer authentication is enabled, the explicit Copy cURL action includes the active Authorization header.
- Regenerate a schema-derived request body sample or reset the editor back to the original OpenAPI example/sample.

Request history stores at most the latest 25 entries and caps response previews so workspace state does not grow without bound. Saved requests and history never persist bearer-token values; reusable tokens stay only in VS Code Secret Storage.

## Swagger / OpenAPI connection

Use **Connect Swagger / OpenAPI** in the Dart CleanForge sidebar. The normal Command Palette entry is **Dart CleanForge: Open View**, which opens this same sidebar.
The connection flow supports:

- a direct HTTP/HTTPS URL that returns an OpenAPI document (not the Swagger UI HTML page);
- a local `.json`, `.yaml`, or `.yml` specification file;
- Swagger 2.0 and OpenAPI 3.x;
- JSON and YAML document formats.

After importing, CleanForge validates the specification and the sidebar shows connection status, API/Model counts, a shared search box, API checkboxes, and expandable Model fields. Search covers endpoint paths, HTTP methods, summaries, operation IDs, tags, parameter names, schema names, and nested schema field names. Use **Refresh** in the sidebar (or the view title) to reload the same connected URL/file without reconnecting it.

The sidebar also contains **Generator Settings** for the settings that materially affect Swagger generation: Features root, the shared `ApiEndpoints` and `ApiRequestKeys` files, endpoint prefix, and response-envelope fields that must be ignored when generating Models/Entities. These values are saved at workspace scope and are used by the next Generate action immediately. **Advanced settings…** opens the full VS Code settings only for less common/legacy options.

The parsed specification and its source reference are saved in the current VS Code workspace state. Generation uses the actual OpenAPI response schemas and local `$ref` relationships rather than inferring fields from example JSON.

### Generate a Feature from selected APIs

In the sidebar, search and tick the APIs that belong to the Feature, then press **Generate Feature**. The selection is kept in workspace state while you browse between APIs and Models. Search terms include method, path, summary, operation ID, tags, parameter names, inline request/response schema fields, referenced schema names, and nested schema property names. After pressing Generate, enter the Feature name and confirm the safe generation preview.

Only selected endpoints are used. The generator follows the supplied project reference layout: `bindings/`, `data/datasources/`, `data/models/`, `data/repositories_impl/`, `domain/entities/`, `domain/repositories/`, `domain/use_cases/`, `param/`, `presentation/controllers/`, and `presentation/screen/<feature>_screen.dart`. Selected APIs are pinned to the top of the API list in the View while unselected APIs retain their original relative order. The generator creates the API Provider, Model, Entity, Params, Repository contract, Repository implementation, UseCases, Binding, and starter presentation files, including `presentation/screen/<feature>_screen.dart`; the generated widget class uses the Dart PascalCase `<Feature>Screen` identifier while the file name remains `<feature>_screen.dart`. Each distinct selected response schema gets a root Model/Entity pair; shared component schemas are reused, and nested object schemas are emitted as additional classes inside that pair of files, matching the supplied `TurnListModel` pattern. OpenAPI Feature layouts are registered through `OpenApiFeatureTemplate`; the current reference layout is registered by default, and the template picker appears automatically when additional layouts are registered. For OpenAPI response Models, nullability is read from the schema (`nullable: true` in OpenAPI 3, `x-nullable: true` in Swagger 2, or a `null` member in an OpenAPI 3.1 JSON Schema type union). Property presence (`required`) and value nullability are separate: `required` is not used as a proxy for whether a Dart field is nullable. `allOf`-inherited required declarations are retained for schema inspection. For backend compatibility, a nested object property is also inferred nullable when every declared property inside that object is nullable; this handles APIs that return the whole object as `null` despite omitting `nullable: true` on the parent property. Empty objects are not inferred nullable by this rule.

Response payload shape determines the `CResponse` getter: object responses use `innerDataMap` (or `innerDataMapOrNull` for nullable objects), list responses use `innerDataList`, and primitive responses use the corresponding primitive getter. Because the supplied `CResponse.innerDataValue` unwraps a top-level `data` key, the generator also unwraps a documented response-envelope `data` property before selecting the getter and Model/Entity type; optional envelope data produces a nullable return type and is guarded by checking `response.innerDataValue == null` (or the nullable map getter) rather than inspecting `response.data`. Transport metadata fields are excluded from response Models by default (`isSuccess`, `statusCode`, `code`, `message`, `totalRecord`); customize the list with `dartCleanForge.swaggerResponseEnvelopeIgnoreFields`. Empty responses generate `Future<void>` methods. Root map responses with primitive values generate typed `Map<String, T>` return values; nested map properties (including maps of referenced objects) are represented in Model/Entity fields.

When an operation has two or more inputs, the same generated `...Params` object flows unchanged through UseCase, Repository, Repository implementation, and API Provider as the named `param` argument. A one-input operation uses its native Dart type directly and does not create a one-field Params class. The Provider reads body/path/query values from `param` and passes `body: { ... }` as a separate `_requester.request` argument, using explicit JSON keys such as `'entityType': param.entityType`. The request body is never placed inside `DioConfig`; headers remain in `DioConfig`. Primitive/array/root-map request bodies with a single input use a direct typed `body` argument. Repository implementations forward `param` unchanged (or the single native argument), check `response.isSuccess`, throw `ApiException.fromResponse(response: response)` on failure, read the matching `CResponse.innerData*` getter, convert Model to Entity, and expose `cancelPendingRequests()`.

Swagger-generated Providers no longer build URL strings themselves. The generator safely extends `lib/app/api_network/api_endpoints.dart` (configurable with `dartCleanForge.swaggerApiEndpointsPath`) and `lib/app/api_network/api_request_keys.dart` (configurable with `dartCleanForge.swaggerApiRequestKeysPath`). Provider methods reference grouped keys such as `ApiRequestKeys.terminalShift.shiftsByVehicle` instead of inline string literals, while the registry getter preserves the underlying request-key value. Route-aware naming also removes redundant controller/feature prefixes and path-parameter identifiers from generated Entity/Model names, UseCase names, Params names, and endpoint/key members where the route provides a clear resource/action suffix. For example, `/driver/driver-terminal/{terminalId}/subscription-history` with `getDriverDriverTerminalIdSubscriptionHistory` produces `SubscriptionHistoryEntity` and the `subscriptionHistory` endpoint member. Swagger-generated UseCase class and file names retain the HTTP method prefix: for example, GET produces `GetSubscriptionHistoryUseCase` in `get_subscription_history_use_case.dart`, while POST produces `Post...UseCase` in `post_..._use_case.dart`; Binding registrations and Controller injections use the same names. For endpoints with path/query parameters, the Provider constructs the operation's generated Params object and calls `ApiEndpoints.<feature>.<endpoint>(params: ... )`. The endpoint method interpolates path values from `params` and builds query strings through `buildQueryResult(baseUrl:, filters:)`; make sure `QueryResult` and `buildQueryResult` are available in the shared `api_endpoints.dart` file (or imported by it). The generated endpoint class uses `$_v1` by default; change `dartCleanForge.swaggerApiEndpointPrefix` if the project uses a different prefix expression. Existing manual/edited endpoint members are preserved; unmodified members matching the previous generated `Uri(queryParameters:)` template are migrated to the Params/`buildQueryResult` style.

### Safe incremental generation and manual code

Generation is additive and does not delete files when endpoints are deselected or disappear from a later Swagger document.

- New files are created only when their target does not already exist.
- Existing API Provider, Repository, and Repository implementation files merge new methods and imports while preserving user-owned members.
- A previously generated method is updated only when its current source still matches the last generated snapshot and its Swagger-derived template has changed. If the method body has manual edits, it is preserved and a conflict is reported. A same-named method without a matching manifest snapshot is treated as user-owned.
- Existing Binding files receive new UseCase registrations. Existing Controllers are preserved; newly generated UseCases are not injected into an existing Controller automatically, so add those constructor fields/injections manually when the UI needs them.
- Model, Entity, Params, UseCase, Controller, and View files are tracked in `lib/features/<feature>/.dart_cleanforge/manifest.json` by content hash. A generated file is updated only while its contents still match the last generated version. If it has manual edits, CleanForge preserves it and reports a conflict instead of overwriting it.
- Aggregate methods have per-method snapshots. An untouched generated method can be safely regenerated when its selected Swagger operation changes; a manually edited method is never replaced.
- Deselecting an API or removing it from Swagger never deletes its previously generated files or methods. Refresh the connected specification and select an operation again to update its generated code.
- Generation preflights all output paths and rolls back completed file writes if a later write fails. Existing files are never deleted.

This means adding a new API does not recreate the whole Feature and does not remove custom code. The manifest is project-local metadata; if it is deleted, existing files are treated as user-owned and are preserved.

The classic JSON workflow remains independent and unchanged.

Local JSON Pointer `$ref` relationships and recursive `allOf` composition are resolved. Current limitations: authenticated Swagger-spec URLs (custom request headers) and external URL/file `$ref` resolution are not included; use a public spec URL or local file. The connected source itself can be refreshed from the sidebar without reconnecting it. OpenAPI security schemes are not translated into new authentication code: declared security requirements leave the API client's default authentication behaviour intact, while an explicit empty `security: []` disables `needToken`. `oneOf`/`anyOf` unions, enum value enforcement, binary uploads, cookie/formData parameters, and some nonstandard path/header/query serialization styles and HTTP methods outside GET/POST/PUT/PATCH/DELETE are not fully modeled; unsupported methods stop generation, while only correctness-impacting unsupported shapes/styles are surfaced as warnings. Enum-as-primitive and normal security requirements are intentionally not shown as preview warnings. Root map responses with complex object/list values are exposed as `dynamic` map values. The API Provider follows the supplied requester pattern: `needToken: false` and request `body` are passed as separate `_requester.request` arguments (not inside `DioConfig`); optional headers and `urlPath` are placed in `DioConfig`, and `urlPath` comes from `ApiEndpoints`. The API base URL remains the responsibility of the existing `apiClient` configuration. Confirm that your networking layer accepts the `_requester.request(body: ...)` argument and exposes `DioConfig.headers` before generating endpoints that use them.

The manifest format is upgraded automatically when the Feature is generated again. If a Feature has a legacy manifest without per-method snapshots, existing aggregate methods are conservatively treated as user-owned: new methods can still be added, but existing methods are not automatically rewritten. If the manifest is deleted, existing files and methods are likewise treated as user-owned. No automatic cleanup/deletion is performed.

You can generate multiple independent Models inside one Feature by entering the same Feature name each time and using a different Model base name. For example, `auth` + `Login` creates `login_model.dart` and `login_entity.dart`; `auth` + `Register` creates separate `register_model.dart` and `register_entity.dart` files. Reusing the same Model base name triggers a confirmation before those two target files are replaced.

A complete generated example is available in:

```text
examples/app_config_model.dart
examples/app_config_entity.dart
```

## Feature structure and UseCase template

When `generateFeatureStructure` is enabled (the default), CleanForge creates missing folders and starter files for the configured Feature. The DataSource, Repository contract, Repository implementation, View, and Controller files are intentionally minimal starting points; they do not invent API methods or application-specific behavior.

The Model and Entity files are generated from the supplied JSON. The UseCase is generated from the Feature name and root Model name, and returns the corresponding Entity directly:

```dart
class AuthGetLoginUsecase extends UseCase<LoginEntity?, dynamic> {
  final AuthRepository repository;

  AuthGetLoginUsecase({required this.repository});

  @override
  Future<LoginEntity?> call(dynamic param) async {
    // TODO: Replace with the appropriate repository method.
    throw UnimplementedError();
  }
}
```

There is no `DataState` wrapper. The `dynamic param` and `UnimplementedError` are deliberate placeholders: a JSON response describes the output Entity, but it cannot tell the generator what input parameters or repository operation a particular UseCase needs. Replace them with the operation's real parameter and repository call.

CleanForge searches the workspace for a Dart file declaring `UseCase<...>` and uses that import when found. If it cannot detect the base class, it uses `dartCleanForge.useCaseBaseImport`; adjust that setting if your base class lives elsewhere. Existing Model, Entity, and UseCase files are replaced only after confirmation. Existing scaffold files are never overwritten; only missing ones are created.

## Recommended project settings

These values are the extension defaults:

```json
{
  "dartCleanForge.featuresRoot": "lib/features",
  "dartCleanForge.dataModelPath": "data/models",
  "dartCleanForge.entityPath": "domain/entities",
  "dartCleanForge.dataSourcePath": "data/datasources",
  "dartCleanForge.repositoryImplPath": "data/repositories_impl",
  "dartCleanForge.repositoryPath": "domain/repositories",
  "dartCleanForge.useCasePath": "domain/use_cases",
  "dartCleanForge.viewPath": "presentation/screen",
  "dartCleanForge.controllerPath": "presentation/controller",
  "dartCleanForge.generateFeatureStructure": true,
  "dartCleanForge.useCaseBaseImport": "../../../../core/usecase/usecase.dart",
  "dartCleanForge.swaggerUseCaseBaseImport": "../../../../core/resources/data_state.dart",
  "dartCleanForge.createFoldersIfMissing": true,
  "dartCleanForge.fallbackToGeneratedFolder": true,
  "dartCleanForge.generatedPath": "generated",

  "dartCleanForge.rootParserMode": "map",
  "dartCleanForge.useDataDataWrapper": false,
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
  "dartCleanForge.openAfterGeneration": "ask",
  "dartCleanForge.formatGeneratedFiles": true
}
```

## Schema source modes

### `dataData` — default

The pasted JSON is treated as a raw API response. Schema inference uses `sampleJsonPath`, which defaults to `data`. This only selects the object used to infer fields; the generated Model receives that extracted object as `innerData`.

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

## Model input contract

The recommended default is `rootParserMode: map`. For an object root, this generates:

```dart
factory LoginModel.fromJson({required Map<String, dynamic> innerData}) {
  return LoginModel(
    accessToken: innerData['access_token'] as String,
  );
}
```

Nested Models use the same named `innerData` parameter. Nested object maps are assigned to explicitly typed local variables before constructing the parent Model:

```dart
factory LoginModel.fromJson({required Map<String, dynamic> innerData}) {
  final Map<String, dynamic>? tokenData =
      innerData['token'] as Map<String, dynamic>?;

  return LoginModel(
    token: tokenData == null
        ? null
        : TokenModel.fromJson(innerData: tokenData),
  );
}

factory TokenModel.fromJson({required Map<String, dynamic> innerData}) {
  return TokenModel(
    value: innerData['value'] as String,
  );
}
```

This keeps responsibilities separate: a shared `extractData<Map<String, dynamic>>(data: response)` helper extracts the API payload, and each Model only maps `innerData` to typed fields. The Entity remains independent of JSON parsing.

For backward compatibility, `rootParserMode: stringResponse` remains available. It generates the legacy `fromJson({required String response})` factory and can use `dataWrapperFunction` / `dataConverterPath` to decode and unwrap the response inside the Model.

```json
{
  "dartCleanForge.rootParserMode": "stringResponse",
  "dartCleanForge.useDataDataWrapper": false,
  "dartCleanForge.dataWrapperFunction": "dataData"
}
```

`generateMapFactory` is retained for the legacy string-response mode; it adds a reusable named-parameter `fromMap({required Map<String, dynamic> innerData})` or `fromList({required List<dynamic> innerData})` helper and delegates the response factory to it. The `useDataDataWrapper` option is also legacy-only and defaults to `false`.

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

If either generated target file already exists, Dart CleanForge always shows a modal confirmation before writing. Confirming replaces only the existing target file(s) with the newly generated content; declining leaves both targets untouched. Other Models and files in the Feature are not modified.

The old `dartCleanForge.overwriteBehavior` setting is retained only for compatibility with existing VS Code settings and is ignored. Silent overwrite and automatic skip are no longer supported.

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

## Local build

On Windows, configure your preferred npm registry (if you use a mirror), then run the included build script:

```powershell
npm config set registry https://your-npm-mirror.example/
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
```

The script installs the locked dependencies, compiles TypeScript, runs VSIX packaging, and writes the extension package to `dist/`. If `node_modules` is already installed, use `-SkipInstall` to skip `npm ci`. When the lockfile contains absolute tarball URLs from the build environment, the script temporarily rewrites those URLs to the registry currently configured in npm and restores the original lockfile after dependency installation.
