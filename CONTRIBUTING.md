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
- add or update generator tests for every behavior change;
- keep project-specific behavior configurable when a general alternative is reasonable;
- do not add configuration keys that are not implemented;
- run `npm test` and `npm run package`;
- update `CHANGELOG.md` for user-visible changes.

## Generator architecture

- `src/generator/schema_parser.ts` builds the internal schema;
- `src/templates/model_template.ts` renders Models;
- `src/templates/entity_template.ts` renders Entities;
- `src/extension.ts` handles VS Code input, paths, imports, and file writing.

Keep schema inference independent from VS Code APIs so it remains easy to test.
