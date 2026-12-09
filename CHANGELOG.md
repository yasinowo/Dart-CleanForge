# Changelog

## 0.6.1

- Fixed Open View so it opens the contributed Activity Bar container without invoking an unsupported synthetic WebviewView focus command.
- Hardened the activation smoke test to reject unknown VS Code commands and verify that the WebviewView is explicitly shown.
- Removed a disconnected-state Webview handler that referenced a History control that is not rendered until an OpenAPI document is connected.

All notable changes to Dart CleanForge are documented in this file.

## Unreleased

- Fixed the obsolete Turn provider regression assertion after migration to `ApiRequestKeys`; verify all three provider references, registry path and original key values, and reject inline request-key literals. Also align the Swagger 2 login regression with Params forwarding through the repository layers.

- Generate RepositoryImpl API exception handling with the named argument `ApiException.fromResponse(response: response)` and assert that the positional form is not emitted.
- Carry generated Params objects through the UseCase, Repository contract, and Repository implementation using a named `param` argument; Repository implementations unpack fields only when calling the API Provider, which continues to receive direct named parameters.
- Added a grouped `ApiRequestKeys` registry, generated and safely merged at `lib/app/api_network/api_request_keys.dart` (configurable with `dartCleanForge.swaggerApiRequestKeysPath`). API Providers now reference `ApiRequestKeys.<feature>.<operation>` getters instead of inline request-key strings; existing key values and manually maintained registry members are preserved.
- Added regression coverage for path/query/body Params propagation across layers, generated request-key getter names and values, idempotent registry merging, and the new Sidebar path setting.

- Updated the raw scalar request-body regression test for flattened API parameters: the generated Provider accepts `required String body` and forwards it as `_requester.request(body: body)` outside `DioConfig`.
- Corrected generated Model directory casing to `data/models` and changed generated screen widget/constructor names to Dart PascalCase (for example, `AddVehicleScreen`) while retaining snake_case file names.
- Generate feature-specific screen files and matching PascalCase screen classes for JSON and Swagger flows.
- Pass request payloads through `_requester.request(body: ...)` instead of placing them inside `DioConfig`.
- Flatten generated API Provider and Repository method signatures into direct named parameters (for example, `required String phoneNumber`) instead of accepting a generated `...Params param` wrapper. UseCases retain their Params input where required by the project's single-argument `UseCase` contract and forward each field as a named argument.
- Added response previews directly to API Inspector, without requiring Try API: documented OpenAPI/Swagger examples are shown first, and representative JSON is generated from response schemas when no example is supplied. Preview samples are labeled as documented or generated, support copy, and are clearly distinguished from live server responses.
- Added regression coverage for OpenAPI 3 inline and referenced examples, schema-derived previews, Swagger 2 response examples, and empty-body responses.
- Included the existing Swagger UI URL-resolution smoke test in the main `npm test` sequence so the complete regression command covers direct OpenAPI documents and Swagger UI entry points.
- Reorganized API Inspector so endpoint metadata and OpenAPI documentation appear before the Try API form; added collapsible Parameters, Request body, Responses, Related models, and Model detail sections with item counts.
- Improved parameter and response readability with clearer required markers, content-type details, and distinct 2xx/4xx/5xx response badges.
- Added inline Try API preflight feedback for missing required parameters, missing required bodies, and malformed JSON request bodies; invalid fields are highlighted and focused before a request is sent.
- Clarified request execution state with an explicit Executing label, accessible busy/status announcements, and clearer completion/failure feedback.
- Added regression assertions for Inspector sections, inline request validation, and execution-state feedback without changing the API Runner request pipeline or generated Dart output.
- Added a focused smoke test for required-parameter checks, required request bodies, and invalid JSON feedback.
- Improved API Explorer selection feedback with visible/selected counts, disabled action states, and clear empty states when API or Model filters return no results.
- Added method-specific HTTP badges, clearer keyboard focus, and accessible tab/selection announcements without changing the Explorer's existing workflows.
- Generated presentation screen file names from the Feature name for both JSON and Swagger generation.
- Refined the sidebar connection summary with a clearer title/source hierarchy, compact API/Model/Tag counters, and grouped connection actions.
- Collapsed API Runner and Generator settings by default so the OpenAPI Explorer is easier to reach while all existing settings remain available.
- Reduced the visual weight of the classic JSON shortcut and improved the fixed generation bar with a live, singular/plural selection label and an explicit empty-selection prompt.
- Improved keyboard focus visibility, narrow-sidebar wrapping, and spacing without changing existing generator or API Runner behavior.
- Added sidebar regression assertions for the updated layout and default collapsed settings.
- Updated generated RepositoryImpl methods to rely on `response.innerDataValue` null checks for nullable payloads instead of inspecting `response.data` for a missing envelope key.
- Changed the default generated Model directory from `data/model` to `data/models` for both JSON and OpenAPI generation, including generated imports and project settings.
- Pinned selected APIs to the top of the OpenAPI View list and kept their relative order stable as the selection changes.
- Added regression coverage for the nullable RepositoryImpl output, `data/models` paths, and selected-API ordering.
- Improved API Runner discoverability: API Inspector now exposes a prominent **Try API** shortcut and a dedicated, highlighted Try API panel near the top of the inspector.
- Clarified no-input operations with an explicit direct-execution message, renamed the primary action to **Execute request**, and added a one-click shortcut to manage the Bearer token.
- Reworked Saved Requests into a clearly labeled preset card. Load/Delete stay disabled until a preset is selected, empty states explain how to save the first preset, and save/load/delete actions show inline feedback.
- Clarified Request History actions as **Load into Try API** (does not send) and **Run again** (executes immediately), with explanatory text and larger, responsive buttons.
- Added regression assertions for the Try API shortcut, preset states, token management, and history action labels. Kept the package version at `0.6.0`.
- Expanded the OpenAPI Explorer into a daily-use API workspace with Favorites, named Saved Requests, Request History with Load/Run again, Copy as cURL, and schema-derived Generate/Reset request-body actions.
- Added response-schema validation after API Runner execution. Matching responses get a clear success state; mismatches report field paths and reasons such as wrong primitive types, enum violations, or missing required fields.
- Saved Requests and History intentionally never store bearer-token values; tokens remain in VS Code Secret Storage. History is capped at 25 entries with bounded response previews.
- Added regression coverage for response-schema validation, cURL generation, Favorites, Saved Requests, History, and Runner secret-handling.
- Kept the package version at `0.6.0`.

- Added an in-sidebar **API Runner**: detected/overridable Base URL, Bearer token support, per-operation path/query/header/body inputs, Execute, response status/timing/headers, full response preview, and separate top-level `data` preview/copy for CResponse-style envelopes.
- Bearer tokens saved for reuse are stored in VS Code Secret Storage, not workspace settings; a pasted unsaved token can also be used for a one-off request.
- Added schema-derived request examples and an HTTP smoke test covering path/query/header parameters, JSON body, Authorization header, Base URL joining, and inner `data` extraction.

- Added a standalone OpenAPI Explorer in the sidebar with API/model inspectors, method/tag filters, schema relationships, cross-navigation, and copy actions.

- Made the Activity Bar View the primary user-facing workflow: Command Palette now exposes only **Dart CleanForge: Open View** for normal use, while legacy commands remain registered for compatibility and internal View actions.
- Added an in-sidebar **Generator Settings** panel for Features root, `ApiEndpoints` path, endpoint prefix, and ignored response-envelope fields, with workspace Save/Restore Defaults actions and a link to advanced VS Code settings.
- Added sidebar regression coverage that saves settings through the Webview message path, verifies the View re-renders the saved values, and syntax-checks the generated Webview scripts.
- Kept the package version at `0.6.0`.

- Moved Swagger-generated Provider URLs to the project `ApiEndpoints` registry. The generator now safely adds the Feature accessor/class and only missing endpoint members to the configurable `lib/app/api_network/api_endpoints.dart` target; existing manual endpoint members are preserved.
- Flattened JSON object request bodies into generated Params and passed the resulting payload as `_requester.request(body: ...)`, outside `DioConfig`. Swagger request cancellation keys are normalized to kebab-case as well.
- Added configurable response-envelope metadata ignores, defaulting to `isSuccess`, `statusCode`, `code`, `message`, and `totalRecord`, and applied the same payload selection to warning analysis.
- Reduced OpenAPI warning noise by suppressing normal security-requirement and enum-as-primitive notices; previews now show only the first actionable warnings with the remaining count collapsed.
- Kept the package version at `0.6.0`.

- Fixed the Swagger sidebar staying one connection behind after a successful connect/replace. The freshly loaded connection is now pushed directly into the Webview, including the first reveal path, instead of relying on an immediate workspace-state re-read.
- Added a sidebar refresh regression test covering first connect, second connect/replace, and connecting before the View is opened.

- Fixed a startup/activation failure that could make contributed commands appear in VS Code but fail with `command ... not found`. OpenAPI YAML parsing is now loaded lazily, so missing YAML runtime code cannot prevent the extension, commands, or sidebar from activating.
- Fixed VSIX packaging so production `node_modules` dependencies are not excluded by `.vscodeignore`, and normalized lockfile tarball URLs to the public npm registry instead of the build environment's private registry.
- Added an activation smoke test that verifies every contributed command is registered, the `dartCleanForge.sidebar` WebviewView provider renders in disconnected and connected states, and **Dart CleanForge: Open View** reveals and focuses the sidebar.

- Added a persistent Dart CleanForge Activity Bar sidebar as the primary Swagger workflow, without changing the `0.6.0` package version.
- Added API/Model tabs, shared search, multi-endpoint checkboxes, selection persistence, **Select visible/Clear**, and a fixed **Generate Feature** action.
- Added connect/change-source and refresh controls in the sidebar and view title; refreshing reloads the same Swagger URL/file and prunes stale selected endpoints.
- Wired sidebar selections directly into the existing safe OpenAPI Feature generator so Command Palette and sidebar generation share the same templates, preview, manifest, and merge behavior.
- Kept the classic JSON-value generator available from the sidebar and editor context menu, while retaining the old Generator Hub and searchable QuickPick browser as fallback workflows.

- Aligned RepositoryImpl generation with the supplied `Turn` reference, including `CResponse` envelope unwrapping, typed `innerData*` getters, and `ApiException.fromResponse` handling.
- Added path-segment-safe URL construction and placed `needToken: false` on `_requester.request`, matching the reference API Provider contract.
- Expanded generation preview to classify new, safely updatable, mergeable, and protected files before writing.
- Hardened incremental merge snapshots so untouched generated methods can be updated while hand-edited methods remain protected.
- Expanded regression coverage for Swagger 2.0 request bodies, nested `allOf`, OpenAPI 3.1 nullable/union types, deepObject query parameters, response envelopes, and reference-style RepositoryImpl output.
- Kept the package version at `0.6.0`; these hardening changes do not introduce a version bump.

- Added a Generator Hub to keep the classic JSON-value workflow and Swagger / OpenAPI discovery under one entry point.
- Kept the classic JSON generator available from the editor context menu and the Generator Hub.
- Added a searchable API and Model browser for connected Swagger / OpenAPI documents.
- Added endpoint detail views for parameters, request bodies, responses, and related schema references.
- Added schema detail views with property types, required fields, and referenced schemas.
- Added a command to reopen the connected API and Model browser.

- Added a dedicated command to connect a Swagger 2.0 or OpenAPI 3.x document from a URL or local JSON/YAML file.
- Added specification validation and a read-only overview of paths, operations, and schemas.
- Persisted the parsed specification and source reference in workspace state for future schema-driven generation workflows.
- Added regression tests for OpenAPI 3.x YAML and Swagger 2.0 JSON parsing.

## 0.6.0

- Added searchable multi-select generation from selected Swagger / OpenAPI endpoints.
- Added a Feature-template registry so additional project-specific template layouts can be registered without changing the API selection workflow.
- Added schema-driven generation of multiple Model and Entity files per Feature, including local `$ref` resolution and nested object classes in each operation response file.
- Added Repository, Repository implementation, API Provider, Params, UseCase, Binding, Controller, and View generation for selected operations.
- Added `CResponse` response mapping for object, list, primitive, typed primitive-map, nullable, and void responses; non-2xx response schemas are never used as success return types.
- Added typed JSON request DTOs under `param/`, `toJson()` serialization, primitive/map request body typing, query array and deepObject serialization, and per-segment URI path encoding.
- Added nested `additionalProperties` map support, recursive `allOf` flattening, CResponse-compatible top-level `data` envelope unwrapping, composed schema property browsing, inline/ref schema-field search, Dart keyword and field-name collision protection, and clearer warnings for unsupported OpenAPI constructs.
- Added safe incremental generation with per-method snapshots: untouched generated methods can be updated when a selected API changes, manually edited methods/files are preserved, and new methods/imports are merged without deleting existing code.
- Added preflight path validation and rollback of completed writes if a later generated-file write fails.
- Added a per-Feature `.dart_cleanforge/manifest.json` with file hashes, generated member/statement metadata, and selected operation keys; legacy manifests are upgraded conservatively.
- Preserved the classic JSON-value generation flow and its editor context-menu command.
- Added regression tests for multi-operation generation, schema reuse, response type mapping, and safe code merging.

## 0.5.0

- Added automatic Clean Architecture Feature scaffolding for DataSource, Repository, Repository implementation, View, and Controller templates.
- Added per-Feature UseCase generation based on the root Model and its Entity return type.
- UseCases now return `Future<Entity?>` directly and do not wrap results in `DataState`.
- Added workspace detection for the project's generic `UseCase` base class, with a configurable fallback import.
- Existing scaffold templates are preserved; only missing DataSource, Repository, View, and Controller files are created.
- Existing Model, Entity, and UseCase files require explicit confirmation before replacement.
- Added configurable paths for each Clean Architecture layer and regression tests for the new templates.

## 0.4.3

- Standardized every nested Model `fromJson` factory to use the named `innerData` parameter, matching the root Model factory.
- Updated nested Model parsing calls to pass `innerData:` explicitly, including object fields, object arrays, and nested arrays.
- Generate explicitly typed local `Map<String, dynamic>?` variables for nested object fields before constructing a Model.
- Updated legacy `fromMap` / `fromList` helper factories to use named `innerData` parameters and updated their call sites.
- Added regression tests and nested AppConfig examples for independent `FeatureOptionsModel` and `LocationOptionModel` classes.
- Updated the Windows build script to temporarily rewrite private lockfile tarball URLs to the npm registry configured on the developer machine, then restore the original lockfile.

## 0.4.2

- Changed the default root Model factory to accept an already-extracted `Map<String, dynamic> innerData` instead of a raw response String.
- Generate root factories as `fromJson({required Map<String, dynamic> innerData})`; nested Model factories receive positional `Map<String, dynamic> innerData`.
- Removed default `dart:convert`, `jsonDecode`, and `dataData(...)` dependencies from generated Model files. API extraction is handled before Model parsing, for example by a shared `extractData<T>()` helper.
- Kept legacy `stringResponse` parsing available as an explicit setting.
- Kept sample JSON `dataData` schema inference independent from runtime Model parsing.

## 0.4.1

- Clarified the prompt to request a Model base name, making it explicit that the configured Model and Entity suffixes are added automatically.
- Kept Feature entry manual so the same workflow creates a new Feature or adds more Models to an existing Feature.
- Added explicit confirmation before replacing any existing generated Model or Entity file; declining leaves existing files untouched.
- Limited replacement to the matching Model and Entity files, leaving other Models in the Feature unchanged.
- Deprecated the old `overwriteBehavior` setting; it is retained for settings compatibility but no longer allows silent overwrite or automatic skip.
- Required an open VS Code workspace so the entered Feature name is always resolved under the configured Features root.
- Added tests for distinct Model and Entity filenames within one Feature.

## 0.4.0

- Replaced screen-oriented sample naming with domain-oriented `AppConfig` examples across prompts, tests, documentation, and generated sample files.
- Added a simple Marketplace icon under `images/icon.png`.
- Added optional `const` constructors, enabled by default.
- Added working Model-only `toJson()` generation.
- Added optional root `fromMap()` / `fromList()` helper generation while preserving the default `String response` factory.
- Added optional ISO-8601 `DateTime` inference.
- Added nested class name overrides in addition to field name overrides.
- Added configurable root-array field naming and correct root-array factory generation.
- Added optional alphabetical field sorting.
- Added relative or `package:` import styles with automatic `pubspec.yaml` package-name detection.
- Added configurable JSON input source, overwrite behavior, and post-generation open behavior.
- Added optional generated file headers.
- Removed no-op `generateCopyWith` and `generateEquatable` settings so every exposed generation setting now has an implementation.
- Expanded generator tests for the new options and array-root behavior.

## 0.3.0

- Renamed the extension and source project to **Dart CleanForge**.
- Changed the extension package name to `dart-cleanforge`.
- Changed the command identifier to `dartCleanForge.generateModelAndEntity`.
- Changed all configuration keys from `cleanDartGenerator.*` to `dartCleanForge.*`.
- Updated Command Palette labels, UI messages, documentation, and package artifacts.
- Kept the project-standard defaults introduced in 0.2.0: `domain/entities`, a root `String response` factory, and wrapper-aware `dataData(...)` schema inference.

## 0.2.0

- Standardized the default entity path to `domain/entities`.
- Kept the root factory default as `fromJson({required String response})`.
- Added wrapper-aware sample schema inference so `dataData(...)` can extract the root `data` object without generating redundant wrapper classes.
- Added `root`, `dataData`, and custom `path` sample JSON modes.
- Added explicit primitive and object casts in generated Dart parsing code.
- Added nullable list-item support.
- Added nested `data` naming styles.
- Expanded generator tests.

## 0.1.0

- Initial MVP release.

### Swagger URL connection hardening
- Swagger UI page URLs can now be connected directly when their initializer/config exposes the underlying OpenAPI document.
- Supports common `swagger-initializer.js`, `configUrl`, Springdoc `swagger-config`, and multi-URL config shapes.
- JSON-encoded OpenAPI documents are unwrapped before validation.
- Replaces the ambiguous root-object failure for HTML pages with actionable Swagger UI discovery errors.
