import { toPascalCase } from '../generator/naming';

export interface FeatureTemplateOptions {
  featureClassName: string;
  modelClassName: string;
  entityClassName: string;
  repositoryImport: string;
  repositoryImplImport: string;
  entityImport: string;
  useCaseBaseImport: string;
}

export interface FeatureTemplateFile {
  key: 'dataSource' | 'repositoryImpl' | 'repository' | 'useCase' | 'view' | 'controller';
  content: string;
}

/**
 * Render the default, intentionally minimal files for a Feature.
 * Existing files are preserved by the VS Code extension; only missing templates are written.
 */
export function renderFeatureTemplates(options: FeatureTemplateOptions): FeatureTemplateFile[] {
  const {
    featureClassName,
    modelClassName,
    entityClassName,
    repositoryImport,
    repositoryImplImport,
    entityImport,
    useCaseBaseImport,
  } = options;

  const useCaseClassName = `${featureClassName}Get${modelClassName}Usecase`;
  const screenClassName = `${toPascalCase(featureClassName)}Screen`;

  return [
    {
      key: 'dataSource',
      content: `abstract class ${featureClassName}RemoteDataSource {\n}\n`,
    },
    {
      key: 'repository',
      content: `abstract class ${featureClassName}Repository {\n}\n`,
    },
    {
      key: 'repositoryImpl',
      content: `import '${repositoryImplImport}';\n\nclass ${featureClassName}RepositoryImpl implements ${featureClassName}Repository {\n  ${featureClassName}RepositoryImpl();\n}\n`,
    },
    {
      key: 'useCase',
      content: [
        `import '${useCaseBaseImport}';`,
        `import '${repositoryImport}';`,
        `import '${entityImport}';`,
        '',
        `class ${useCaseClassName} extends UseCase<${entityClassName}?, dynamic> {`,
        `  final ${featureClassName}Repository repository;`,
        '',
        `  ${useCaseClassName}({required this.repository});`,
        '',
        '  @override',
        `  Future<${entityClassName}?> call(dynamic param) async {`,
        '    // TODO: Replace with the appropriate repository method.',
        '    throw UnimplementedError();',
        '  }',
        '}',
        '',
      ].join('\n'),
    },
    {
      key: 'view',
      content: [
        "import 'package:flutter/material.dart';",
        '',
        `class ${screenClassName} extends StatelessWidget {`,
        `  const ${screenClassName}({super.key});`,
        '',
        '  @override',
        '  Widget build(BuildContext context) {',
        '    return const SizedBox.shrink();',
        '  }',
        '}',
        '',
      ].join('\n'),
    },
    {
      key: 'controller',
      content: `class ${featureClassName}Controller {\n}\n`,
    },
  ];
}
