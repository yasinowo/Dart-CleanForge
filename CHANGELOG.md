# Changelog

All notable changes to Dart CleanForge are documented in this file.

## Unreleased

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
