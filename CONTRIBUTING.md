# Contributing to Dart CleanForge

Thanks for helping improve Dart CleanForge.

## Local setup

```bash
npm ci
npm test
```

Open the repository in VS Code and press `F5` to run an Extension Development Host.

## Before opening a pull request

- keep Entities free of serialization and utility methods;
- keep default Feature scaffold templates minimal and preserve existing scaffold files;
- keep generated UseCases returning Entities directly, without `DataState`;
- add or update generator tests for every behavior change;
- keep project-specific behavior configurable when a general alternative is reasonable;
- do not add configuration keys that are not implemented;
- run `npm test` and `npm run package`;
- update `CHANGELOG.md` for user-visible changes.

## Generator architecture

- `src/generator/schema_parser.ts` builds the internal schema;
- `src/templates/model_template.ts` renders Models;
- `src/templates/entity_template.ts` renders Entities;
- `src/templates/feature_templates.ts` renders the classic JSON workflow scaffold;
- `src/openapi/openapi_schema_parser.ts` converts OpenAPI response schemas and local `$ref` relationships into the shared schema model;
- `src/openapi/feature_generator.ts` renders API-selected Feature files without VS Code dependencies;
- `src/templates/openapi_feature_templates.ts` registers project-specific OpenAPI Feature layouts;
- `src/openapi/feature_generation.ts` owns the VS Code selection flow and safe incremental file writing;
- `src/openapi/safe_merge.ts` adds missing class members and DI registrations without replacing existing code;
- `src/extension.ts` registers commands and keeps the classic JSON workflow available.

Keep schema inference independent from VS Code APIs so it remains easy to test.
