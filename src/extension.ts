import * as path from 'node:path';
import * as vscode from 'vscode';
import { generateDartFiles } from './generator/dart_generator';
import { renderFeatureTemplates } from './templates/feature_templates';
import { toEntityFileName, toModelFileName, toPascalCase, toSnakeCase } from './generator/naming';
import { GeneratorOptions, ParserOptions } from './generator/types';
import { browseOpenApi, connectOpenApi, getSavedOpenApiConnection, refreshOpenApiConnection } from './openapi/connection';
import { generateFeatureFromOpenApi } from './openapi/feature_generation';
import { CleanForgeSidebarProvider } from './sidebar/sidebar_provider';

interface ExtensionSettings {
  featuresRoot: string;
  dataModelPath: string;
  entityPath: string;
  dataSourcePath: string;
  repositoryImplPath: string;
  repositoryPath: string;
  useCasePath: string;
  viewPath: string;
  controllerPath: string;
  useCaseBaseImport: string;
  generateFeatureStructure: boolean;
  createFoldersIfMissing: boolean;
  fallbackToGeneratedFolder: boolean;
  generatedPath: string;
  modelSuffix: string;
  entitySuffix: string;
  useDataDataWrapper: boolean;
  dataWrapperFunction: string;
  dataConverterPath: string;
  dataConverterImport: string;
  rootParserMode: 'stringResponse' | 'map';
  sampleJsonMode: 'dataData' | 'root' | 'path';
  sampleJsonPath: string;
  nullableByDefault: boolean;
  objectFieldsNullable: boolean;
  listFieldsNullable: boolean;
  nestedDataFieldStyle: 'preserve' | 'prefixParent' | 'suffixParent';
  fieldNameOverrides: Record<string, string>;
  classNameOverrides: Record<string, string>;
  emptyListItemType: string;
  inferDateTime: boolean;
  rootArrayFieldName: string;
  sortFieldsAlphabetically: boolean;
  useConstConstructors: boolean;
  generateMapFactory: boolean;
  generateToJson: boolean;
  fileHeader: string;
  importStyle: 'relative' | 'package';
  packageName: string;
  jsonInputSource: 'auto' | 'selection' | 'clipboard' | 'prompt';
  openAfterGeneration: 'ask' | 'model' | 'entity' | 'none';
  formatGeneratedFiles: boolean;
}

interface FeatureTemplateTarget {
  key: 'dataSource' | 'repositoryImpl' | 'repository' | 'useCase' | 'view' | 'controller';
  uri: vscode.Uri;
  content: string;
}

interface OutputLocations {
  featureDirectory: vscode.Uri;
  modelDirectory: vscode.Uri;
  entityDirectory: vscode.Uri;
  dataSourceDirectory: vscode.Uri;
  repositoryImplDirectory: vscode.Uri;
  repositoryDirectory: vscode.Uri;
  useCaseDirectory: vscode.Uri;
  viewDirectory: vscode.Uri;
  controllerDirectory: vscode.Uri;
  workspaceRoot: vscode.Uri;
}

export function activate(context: vscode.ExtensionContext): void {
  const sidebarProvider = new CleanForgeSidebarProvider(context);
  const sidebarViewDisposable = vscode.window.registerWebviewViewProvider(
    CleanForgeSidebarProvider.viewType,
    sidebarProvider,
    { webviewOptions: { retainContextWhenHidden: true } },
  );

  const disposable = vscode.commands.registerCommand(
    'dartCleanForge.generateModelAndEntity',
    () => runGenerator(),
  );
  const generatorHubDisposable = vscode.commands.registerCommand(
    'dartCleanForge.openGenerator',
    () => openGenerator(context, sidebarProvider),
  );
  const openSidebarDisposable = vscode.commands.registerCommand(
    'dartCleanForge.openSidebar',
    () => sidebarProvider.show(),
  );
  const openApiDisposable = vscode.commands.registerCommand(
    'dartCleanForge.connectOpenApi',
    async () => {
      const connection = await connectOpenApi(context, { openBrowserAfterConnect: false });
      if (connection) {
        await sidebarProvider.applyConnection(connection, { clearSelection: true });
        await sidebarProvider.show(connection);
      }
    },
  );
  const refreshOpenApiDisposable = vscode.commands.registerCommand(
    'dartCleanForge.refreshOpenApi',
    async () => {
      const connection = await refreshOpenApiConnection(context);
      if (connection) await sidebarProvider.applyConnection(connection);
    },
  );
  const browseOpenApiDisposable = vscode.commands.registerCommand(
    'dartCleanForge.browseOpenApi',
    () => browseOpenApi(context),
  );
  const generateFeatureFromOpenApiDisposable = vscode.commands.registerCommand(
    'dartCleanForge.generateFeatureFromOpenApi',
    async () => {
      await generateFeatureFromOpenApi(context);
      sidebarProvider.refresh();
    },
  );
  const configurationDisposable = vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration('dartCleanForge')) sidebarProvider.refresh();
  });

  context.subscriptions.push(
    sidebarViewDisposable,
    disposable,
    generatorHubDisposable,
    openSidebarDisposable,
    openApiDisposable,
    refreshOpenApiDisposable,
    browseOpenApiDisposable,
    generateFeatureFromOpenApiDisposable,
    configurationDisposable,
  );
}

export function deactivate(): void {}

/** Keep the JSON workflow intact while providing one clear entry point for all sources. */
async function openGenerator(
  context: vscode.ExtensionContext,
  sidebarProvider?: CleanForgeSidebarProvider,
): Promise<void> {
  const savedConnection = getSavedOpenApiConnection(context);
  const options: Array<vscode.QuickPickItem & { action: 'json' | 'browse' | 'generateApi' | 'connect' }> = [
    {
      label: '$(braces) Generate from JSON value',
      description: 'Classic workflow — selected JSON, clipboard, or paste',
      action: 'json',
    },
  ];

  if (savedConnection) {
    options.push({
      label: '$(wand) Generate Feature from selected APIs',
      description: 'Select multiple endpoints and generate a Feature without overwriting manual code',
      action: 'generateApi',
    });
    options.push({
      label: '$(database) Browse connected APIs & Models',
      description: `${savedConnection.summary.operationCount} endpoints · ${savedConnection.summary.schemaCount} schemas · ${savedConnection.summary.title}`,
      action: 'browse',
    });
  }

  options.push({
    label: '$(plug) Connect / replace Swagger or OpenAPI',
    description: savedConnection
      ? 'Import a different specification or update the current connection'
      : 'Connect a URL or local JSON / YAML specification',
    action: 'connect',
  });

  const selected = await vscode.window.showQuickPick(options, {
    title: 'Dart CleanForge — Generator Hub',
    placeHolder: 'Choose how you want to provide the model structure',
    ignoreFocusOut: true,
  });

  if (!selected) {
    return;
  }

  switch (selected.action) {
    case 'json':
      await runGenerator();
      break;
    case 'browse':
      await browseOpenApi(context);
      break;
    case 'generateApi':
      await generateFeatureFromOpenApi(context);
      sidebarProvider?.refresh();
      break;
    case 'connect': {
      const connection = await connectOpenApi(context, { openBrowserAfterConnect: false });
      if (connection) {
        if (sidebarProvider) {
          await sidebarProvider.applyConnection(connection, { clearSelection: true });
          await sidebarProvider.show(connection);
        }
      }
      break;
    }
  }
}

async function runGenerator(): Promise<void> {
  try {
    const settings = readSettings();
    const workspaceFolder = await chooseWorkspaceFolder();
    if (!workspaceFolder) {
      if (!(vscode.workspace.workspaceFolders?.length)) {
        throw new Error('Open your Flutter project folder in VS Code before generating files.');
      }
      return;
    }

    const featureInput = await vscode.window.showInputBox({
      title: 'Dart CleanForge — Step 1 of 3: Feature',
      prompt: 'Choose an existing Feature or enter a new name, for example auth',
      placeHolder: 'auth',
      ignoreFocusOut: true,
      validateInput: validateRequiredName,
    });
    if (!featureInput) {
      return;
    }
    const featureName = toSnakeCase(featureInput);

    const rootInput = await vscode.window.showInputBox({
      title: 'Dart CleanForge — Step 2 of 3: Model name',
      prompt: 'Base name for the generated Model and Entity, without suffixes',
      placeHolder: 'Login',
      ignoreFocusOut: true,
      validateInput: validateRequiredName,
    });
    if (!rootInput) {
      return;
    }
    const rootClassName = toPascalCase(rootInput);

    const jsonText = await getJsonInput(settings.jsonInputSource);
    if (!jsonText) {
      return;
    }

    const output = await resolveOutputLocations(workspaceFolder, featureName, settings);
    const modelUri = vscode.Uri.joinPath(output.modelDirectory, toModelFileName(rootClassName));
    const entityUri = vscode.Uri.joinPath(output.entityDirectory, toEntityFileName(rootClassName));

    const entityImport = await resolveProjectImport(
      modelUri,
      entityUri,
      output.workspaceRoot,
      settings,
    );
    const dataConverterImport = settings.rootParserMode === 'stringResponse' && settings.useDataDataWrapper
      ? await resolveDataConverterImport(modelUri, output.workspaceRoot, settings)
      : undefined;

    const parserOptions: ParserOptions = {
      nullableByDefault: settings.nullableByDefault,
      objectFieldsNullable: settings.objectFieldsNullable,
      listFieldsNullable: settings.listFieldsNullable,
      nestedDataFieldStyle: settings.nestedDataFieldStyle,
      fieldNameOverrides: settings.fieldNameOverrides,
      classNameOverrides: settings.classNameOverrides,
      emptyListItemType: settings.emptyListItemType,
      sampleJsonMode: settings.sampleJsonMode,
      sampleJsonPath: settings.sampleJsonPath,
      inferDateTime: settings.inferDateTime,
      rootArrayFieldName: settings.rootArrayFieldName,
      sortFieldsAlphabetically: settings.sortFieldsAlphabetically,
    };
    const generatorOptions: GeneratorOptions = {
      modelSuffix: settings.modelSuffix,
      entitySuffix: settings.entitySuffix,
      rootParserMode: settings.rootParserMode,
      useDataDataWrapper: settings.useDataDataWrapper,
      dataWrapperFunction: settings.dataWrapperFunction,
      entityImport,
      dataConverterImport,
      useConstConstructors: settings.useConstConstructors,
      generateMapFactory: settings.generateMapFactory,
      generateToJson: settings.generateToJson,
      fileHeader: settings.fileHeader,
    };

    const generated = generateDartFiles(jsonText, rootClassName, parserOptions, generatorOptions);

    const useCaseUri = vscode.Uri.joinPath(
      output.useCaseDirectory,
      `${featureName}_${toSnakeCase(rootClassName)}_use_case.dart`,
    );
    const replaceableTargets = settings.generateFeatureStructure
      ? [modelUri, entityUri, useCaseUri]
      : [modelUri, entityUri];

    if (!(await confirmOverwrite(replaceableTargets))) {
      return;
    }

    const featureTemplateTargets = settings.generateFeatureStructure
      ? await buildFeatureTemplateTargets(
          output,
          featureName,
          rootClassName,
          settings,
        )
      : [];

    const directoriesToCreate = [
      output.modelDirectory,
      output.entityDirectory,
      ...(settings.generateFeatureStructure
        ? [
            output.dataSourceDirectory,
            output.repositoryImplDirectory,
            output.repositoryDirectory,
            output.useCaseDirectory,
            output.viewDirectory,
            output.controllerDirectory,
          ]
        : []),
    ];
    for (const directory of directoriesToCreate) {
      await vscode.workspace.fs.createDirectory(directory);
    }

    await vscode.workspace.fs.writeFile(modelUri, Buffer.from(generated.model, 'utf8'));
    await vscode.workspace.fs.writeFile(entityUri, Buffer.from(generated.entity, 'utf8'));

    const createdTemplateUris: vscode.Uri[] = [];
    for (const target of featureTemplateTargets) {
      const targetExists = await uriExists(target.uri);
      if (targetExists && target.key !== 'useCase') {
        const stat = await vscode.workspace.fs.stat(target.uri);
        if ((stat.type & vscode.FileType.Directory) !== 0) {
          throw new Error(`Cannot create a template because a directory already exists at: ${target.uri.fsPath}`);
        }
        continue;
      }

      await vscode.workspace.fs.writeFile(target.uri, Buffer.from(target.content, 'utf8'));
      createdTemplateUris.push(target.uri);
    }

    if (settings.formatGeneratedFiles) {
      const filesToFormat = [entityUri, modelUri, ...createdTemplateUris];
      for (const uri of filesToFormat) {
        await formatGeneratedFile(uri);
      }
    }

    await handleGeneratedFiles(
      modelUri,
      entityUri,
      settings.openAfterGeneration,
      settings.generateFeatureStructure,
      createdTemplateUris.length,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await vscode.window.showErrorMessage(`Dart CleanForge: ${message}`);
  }
}

function readSettings(): ExtensionSettings {
  const config = vscode.workspace.getConfiguration('dartCleanForge');
  return {
    featuresRoot: config.get('featuresRoot', 'lib/features'),
    dataModelPath: config.get('dataModelPath', 'data/models'),
    entityPath: config.get('entityPath', 'domain/entities'),
    dataSourcePath: config.get('dataSourcePath', 'data/datasources'),
    repositoryImplPath: config.get('repositoryImplPath', 'data/repositories_impl'),
    repositoryPath: config.get('repositoryPath', 'domain/repositories'),
    useCasePath: config.get('useCasePath', 'domain/use_cases'),
    viewPath: config.get('viewPath', 'presentation/screen'),
    controllerPath: config.get('controllerPath', 'presentation/controller'),
    useCaseBaseImport: config.get('useCaseBaseImport', '../../../../core/usecase/usecase.dart'),
    generateFeatureStructure: config.get('generateFeatureStructure', true),
    createFoldersIfMissing: config.get('createFoldersIfMissing', true),
    fallbackToGeneratedFolder: config.get('fallbackToGeneratedFolder', true),
    generatedPath: config.get('generatedPath', 'generated'),
    modelSuffix: config.get('modelSuffix', 'Model'),
    entitySuffix: config.get('entitySuffix', 'Entity'),
    useDataDataWrapper: config.get('useDataDataWrapper', false),
    dataWrapperFunction: config.get('dataWrapperFunction', 'dataData'),
    dataConverterPath: config.get('dataConverterPath', 'lib/core/utils/data_converter.dart'),
    dataConverterImport: config.get('dataConverterImport', '../../../../core/utils/data_converter.dart'),
    rootParserMode: config.get('rootParserMode', 'map'),
    sampleJsonMode: config.get('sampleJsonMode', 'dataData'),
    sampleJsonPath: config.get('sampleJsonPath', 'data'),
    nullableByDefault: config.get('nullableByDefault', false),
    objectFieldsNullable: config.get('objectFieldsNullable', true),
    listFieldsNullable: config.get('listFieldsNullable', false),
    nestedDataFieldStyle: config.get('nestedDataFieldStyle', 'preserve'),
    fieldNameOverrides: config.get<Record<string, string>>('fieldNameOverrides', {}),
    classNameOverrides: config.get<Record<string, string>>('classNameOverrides', {}),
    emptyListItemType: config.get('emptyListItemType', 'dynamic'),
    inferDateTime: config.get('inferDateTime', false),
    rootArrayFieldName: config.get('rootArrayFieldName', 'items'),
    sortFieldsAlphabetically: config.get('sortFieldsAlphabetically', false),
    useConstConstructors: config.get('useConstConstructors', true),
    generateMapFactory: config.get('generateMapFactory', false),
    generateToJson: config.get('generateToJson', false),
    fileHeader: config.get('fileHeader', ''),
    importStyle: config.get('importStyle', 'relative'),
    packageName: config.get('packageName', ''),
    jsonInputSource: config.get('jsonInputSource', 'auto'),
    openAfterGeneration: config.get('openAfterGeneration', 'ask'),
    formatGeneratedFiles: config.get('formatGeneratedFiles', true),
  };
}

async function chooseWorkspaceFolder(): Promise<vscode.WorkspaceFolder | undefined> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length <= 1) {
    return folders[0];
  }

  const picked = await vscode.window.showQuickPick(
    folders.map((folder) => ({ label: folder.name, description: folder.uri.fsPath, folder })),
    { title: 'Choose the Flutter workspace', ignoreFocusOut: true },
  );
  return picked?.folder;
}

async function getJsonInput(
  source: ExtensionSettings['jsonInputSource'],
): Promise<string | undefined> {
  const editor = vscode.window.activeTextEditor;
  const selectedText = editor && !editor.selection.isEmpty
    ? editor.document.getText(editor.selection).trim()
    : '';
  const clipboardText = source === 'selection' || source === 'prompt'
    ? ''
    : (await vscode.env.clipboard.readText()).trim();

  if (source === 'selection') {
    if (!selectedText) {
      throw new Error('No editor text is selected. Select JSON or change jsonInputSource.');
    }
    return selectedText;
  }

  if (source === 'clipboard') {
    if (!clipboardText) {
      throw new Error('The clipboard is empty. Copy JSON or change jsonInputSource.');
    }
    return clipboardText;
  }

  if (source === 'auto') {
    if (looksLikeJson(selectedText)) {
      return selectedText;
    }
    if (looksLikeJson(clipboardText)) {
      return clipboardText;
    }
  }

  return vscode.window.showInputBox({
    title: 'Dart CleanForge — Step 3 of 3: JSON value',
    prompt: 'Paste a JSON object or array. Trailing commas before } or ] are accepted.',
    placeHolder: '{"data": {"isActive": false}}',
    ignoreFocusOut: true,
    validateInput: (value: string) => value.trim() ? undefined : 'JSON is required.',
  });
}

async function resolveOutputLocations(
  workspaceFolder: vscode.WorkspaceFolder,
  featureName: string,
  settings: ExtensionSettings,
): Promise<OutputLocations> {
  const featureDirectory = joinConfiguredPath(
    workspaceFolder.uri,
    settings.featuresRoot,
    featureName,
  );
  const configuredModelDirectory = joinConfiguredPath(featureDirectory, settings.dataModelPath);
  const configuredEntityDirectory = joinConfiguredPath(featureDirectory, settings.entityPath);

  const modelExists = await uriExists(configuredModelDirectory);
  const entityExists = await uriExists(configuredEntityDirectory);

  let modelDirectory = configuredModelDirectory;
  let entityDirectory = configuredEntityDirectory;
  if (!((modelExists && entityExists) || settings.createFoldersIfMissing)) {
    if (settings.fallbackToGeneratedFolder) {
      const generatedDirectory = joinConfiguredPath(featureDirectory, settings.generatedPath);
      modelDirectory = generatedDirectory;
      entityDirectory = generatedDirectory;
    } else {
      throw new Error(
        'The configured Model and Entity folders do not exist. Enable createFoldersIfMissing or fallbackToGeneratedFolder, or update the Dart CleanForge folder settings.',
      );
    }
  }

  const dataSourceDirectory = joinConfiguredPath(featureDirectory, settings.dataSourcePath);
  const repositoryImplDirectory = joinConfiguredPath(featureDirectory, settings.repositoryImplPath);
  const repositoryDirectory = joinConfiguredPath(featureDirectory, settings.repositoryPath);
  const useCaseDirectory = joinConfiguredPath(featureDirectory, settings.useCasePath);
  const viewDirectory = joinConfiguredPath(featureDirectory, settings.viewPath);
  const controllerDirectory = joinConfiguredPath(featureDirectory, settings.controllerPath);

  return {
    featureDirectory,
    modelDirectory,
    entityDirectory,
    dataSourceDirectory,
    repositoryImplDirectory,
    repositoryDirectory,
    useCaseDirectory,
    viewDirectory,
    controllerDirectory,
    workspaceRoot: workspaceFolder.uri,
  };
}

async function buildFeatureTemplateTargets(
  output: OutputLocations,
  featureName: string,
  modelClassName: string,
  settings: ExtensionSettings,
): Promise<FeatureTemplateTarget[]> {
  const featureClassName = toPascalCase(featureName);
  const modelFileName = toSnakeCase(modelClassName);
  const entityClassName = `${modelClassName}${settings.entitySuffix}`;

  const repositoryUri = vscode.Uri.joinPath(
    output.repositoryDirectory,
    `${featureName}_repository.dart`,
  );
  const repositoryImplUri = vscode.Uri.joinPath(
    output.repositoryImplDirectory,
    `${featureName}_repository_impl.dart`,
  );
  const useCaseUri = vscode.Uri.joinPath(
    output.useCaseDirectory,
    `${featureName}_${modelFileName}_use_case.dart`,
  );
  const entityUri = vscode.Uri.joinPath(
    output.entityDirectory,
    toEntityFileName(modelClassName),
  );

  const repositoryImport = await resolveProjectImport(
    useCaseUri,
    repositoryUri,
    output.workspaceRoot,
    settings,
  );
  const repositoryImplImport = await resolveProjectImport(
    repositoryImplUri,
    repositoryUri,
    output.workspaceRoot,
    settings,
  );
  const entityImport = await resolveProjectImport(
    useCaseUri,
    entityUri,
    output.workspaceRoot,
    settings,
  );
  const useCaseBaseImport = await resolveUseCaseBaseImport(
    useCaseUri,
    output.workspaceRoot,
    settings,
  );

  const rendered = renderFeatureTemplates({
    featureClassName,
    modelClassName,
    entityClassName,
    repositoryImport,
    repositoryImplImport,
    entityImport,
    useCaseBaseImport,
  });

  const locations: Record<FeatureTemplateTarget['key'], vscode.Uri> = {
    dataSource: vscode.Uri.joinPath(
      output.dataSourceDirectory,
      `${featureName}_remote_data_source.dart`,
    ),
    repositoryImpl: repositoryImplUri,
    repository: repositoryUri,
    useCase: useCaseUri,
    view: vscode.Uri.joinPath(output.viewDirectory, `${toSnakeCase(toPascalCase(featureName))}_screen.dart`),
    controller: vscode.Uri.joinPath(
      output.controllerDirectory,
      `${featureName}_controller.dart`,
    ),
  };

  return rendered.map((file) => ({
    key: file.key,
    uri: locations[file.key],
    content: file.content,
  }));
}

async function resolveUseCaseBaseImport(
  fromFile: vscode.Uri,
  workspaceRoot: vscode.Uri,
  settings: ExtensionSettings,
): Promise<string> {
  try {
    const candidates = await vscode.workspace.findFiles(
      '**/*use*case*.dart',
      '**/{build,.dart_tool,.fvm,node_modules}/**',
      100,
    );

    for (const candidate of candidates) {
      try {
        const bytes = await vscode.workspace.fs.readFile(candidate);
        const content = Buffer.from(bytes).toString('utf8');
        if (/\bclass\s+UseCase\s*</.test(content)) {
          return resolveProjectImport(fromFile, candidate, workspaceRoot, settings);
        }
      } catch {
        // Ignore unreadable candidates and continue searching.
      }
    }
  } catch {
    // Fall back to the configured import when workspace search is unavailable.
  }

  return normalizeImport(settings.useCaseBaseImport.trim());
}

async function resolveDataConverterImport(
  modelUri: vscode.Uri,
  workspaceRoot: vscode.Uri | undefined,
  settings: ExtensionSettings,
): Promise<string | undefined> {
  if (workspaceRoot && settings.dataConverterPath.trim()) {
    const converterUri = joinConfiguredPath(workspaceRoot, settings.dataConverterPath);
    if (await uriExists(converterUri)) {
      return resolveProjectImport(modelUri, converterUri, workspaceRoot, settings);
    }
  }
  return normalizeImport(settings.dataConverterImport.trim()) || undefined;
}

async function resolveProjectImport(
  fromFile: vscode.Uri,
  toFile: vscode.Uri,
  workspaceRoot: vscode.Uri | undefined,
  settings: ExtensionSettings,
): Promise<string> {
  if (settings.importStyle === 'package' && workspaceRoot) {
    const packageName = settings.packageName.trim() || await readPubspecPackageName(workspaceRoot);
    const libRoot = vscode.Uri.joinPath(workspaceRoot, 'lib');
    if (packageName && isUriInside(toFile, libRoot)) {
      const packagePath = path.posix.relative(libRoot.path, toFile.path);
      return `package:${packageName}/${normalizeImport(packagePath)}`;
    }
  }

  return relativeDartImport(fromFile, toFile);
}

async function readPubspecPackageName(workspaceRoot: vscode.Uri): Promise<string | undefined> {
  try {
    const pubspecUri = vscode.Uri.joinPath(workspaceRoot, 'pubspec.yaml');
    const bytes = await vscode.workspace.fs.readFile(pubspecUri);
    const content = Buffer.from(bytes).toString('utf8');
    const match = content.match(/^name:\s*([A-Za-z0-9_]+)\s*(?:#.*)?$/m);
    return match?.[1];
  } catch {
    return undefined;
  }
}

function isUriInside(candidate: vscode.Uri, parent: vscode.Uri): boolean {
  const relative = path.posix.relative(parent.path, candidate.path);
  return relative !== '' && relative !== '..' && !relative.startsWith('../');
}

function relativeDartImport(fromFile: vscode.Uri, toFile: vscode.Uri): string {
  const relative = path.posix.relative(path.posix.dirname(fromFile.path), toFile.path);
  return normalizeImport(relative);
}

function normalizeImport(value: string): string {
  return value.replace(/\\/g, '/');
}

function joinConfiguredPath(base: vscode.Uri, ...parts: string[]): vscode.Uri {
  const segments = parts
    .flatMap((part) => part.split(/[\\/]+/))
    .filter((segment) => segment.length > 0 && segment !== '.');
  return vscode.Uri.joinPath(base, ...segments);
}

async function uriExists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

async function confirmOverwrite(uris: vscode.Uri[]): Promise<boolean> {
  const existing: vscode.Uri[] = [];
  for (const uri of uris) {
    let stat: vscode.FileStat;
    try {
      stat = await vscode.workspace.fs.stat(uri);
    } catch {
      // A missing target file is expected for a new Model, Entity, or UseCase.
      continue;
    }

    if ((stat.type & vscode.FileType.Directory) !== 0) {
      throw new Error(`Cannot generate a file because a directory already exists at: ${uri.fsPath}`);
    }
    existing.push(uri);
  }

  if (existing.length === 0) {
    return true;
  }

  const fileList = existing
    .map((uri) => `• ${vscode.workspace.asRelativePath(uri, false)}`)
    .join('\n');
  const answer = await vscode.window.showWarningMessage(
    'One or more Model, Entity, or UseCase files already exist. Replace them?',
    {
      modal: true,
      detail: `The listed Model, Entity, or UseCase file(s) will be completely replaced. Existing DataSource, Repository, View, and Controller templates are preserved; missing templates are created.\n\n${fileList}`, 
    },
    'Replace files',
    'Cancel',
  );

  return answer === 'Replace files';
}

async function handleGeneratedFiles(
  modelUri: vscode.Uri,
  entityUri: vscode.Uri,
  behavior: ExtensionSettings['openAfterGeneration'],
  featureStructureGenerated: boolean,
  createdTemplateCount: number,
): Promise<void> {
  const structureSummary = featureStructureGenerated
    ? ` Feature templates created: ${createdTemplateCount}. Existing scaffold files were preserved.`
    : '';
  if (behavior === 'model') {
    await openFile(modelUri);
    return;
  }
  if (behavior === 'entity') {
    await openFile(entityUri);
    return;
  }
  if (behavior === 'none') {
    await vscode.window.showInformationMessage(
      `Generated ${path.posix.basename(modelUri.path)} and ${path.posix.basename(entityUri.path)}.${structureSummary}`,
    );
    return;
  }

  const action = await vscode.window.showInformationMessage(
    `Generated ${path.posix.basename(modelUri.path)} and ${path.posix.basename(entityUri.path)}.${structureSummary}`,
    'Open Model',
    'Open Entity',
  );
  if (action === 'Open Model') {
    await openFile(modelUri);
  } else if (action === 'Open Entity') {
    await openFile(entityUri);
  }
}

async function formatGeneratedFile(uri: vscode.Uri): Promise<void> {
  try {
    const edits = await vscode.commands.executeCommand<vscode.TextEdit[]>(
      'vscode.executeFormatDocumentProvider',
      uri,
      { tabSize: 2, insertSpaces: true },
    );
    if (!edits || edits.length === 0) {
      return;
    }
    const workspaceEdit = new vscode.WorkspaceEdit();
    workspaceEdit.set(uri, edits);
    await vscode.workspace.applyEdit(workspaceEdit);
    const document = await vscode.workspace.openTextDocument(uri);
    await document.save();
  } catch {
    // Formatting is best-effort; generated source is already valid and readable.
  }
}

async function openFile(uri: vscode.Uri): Promise<void> {
  const document = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(document, { preview: false });
}

function looksLikeJson(value: string): boolean {
  const trimmed = value.trim();
  return (trimmed.startsWith('{') && trimmed.endsWith('}'))
    || (trimmed.startsWith('[') && trimmed.endsWith(']'));
}

function validateRequiredName(value: string): string | undefined {
  if (!value.trim()) {
    return 'This value is required.';
  }
  if (!/[A-Za-z0-9]/.test(value)) {
    return 'Enter at least one letter or number.';
  }
  return undefined;
}
