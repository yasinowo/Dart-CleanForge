# Changelog

All notable changes to Dart CleanForge are documented in this file.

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
