import * as path from 'node:path';
import * as vscode from 'vscode';
import { generateDartFiles } from './generator/dart_generator';
import { toPascalCase, toSnakeCase } from './generator/naming';
import { GeneratorOptions, ParserOptions } from './generator/types';

interface ExtensionSettings {
  featuresRoot: string;
  dataModelPath: string;
  entityPath: string;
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
  overwriteBehavior: 'ask' | 'overwrite' | 'skip';
  openAfterGeneration: 'ask' | 'model' | 'entity' | 'none';
  formatGeneratedFiles: boolean;
}

interface OutputLocations {
  modelDirectory: vscode.Uri;
  entityDirectory: vscode.Uri;
  workspaceRoot?: vscode.Uri;
}

export function activate(context: vscode.ExtensionContext): void {
  const disposable = vscode.commands.registerCommand(
    'dartCleanForge.generateModelAndEntity',
    () => runGenerator(),
  );
  context.subscriptions.push(disposable);
}

export function deactivate(): void {}

async function runGenerator(): Promise<void> {
  try {
    const settings = readSettings();
    const workspaceFolder = await chooseWorkspaceFolder();

    const featureInput = await vscode.window.showInputBox({
      title: 'Dart CleanForge — Feature',
      prompt: 'Feature folder name, for example feature_app_config',
      placeHolder: 'feature_app_config',
      ignoreFocusOut: true,
      validateInput: validateRequiredName,
    });
    if (!featureInput) {
      return;
    }
    const featureName = toSnakeCase(featureInput);

    const rootInput = await vscode.window.showInputBox({
      title: 'Dart CleanForge — Root class',
      prompt: 'Root class name, for example AppConfig',
      placeHolder: 'AppConfig',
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
    const fileBaseName = toSnakeCase(rootClassName);
    const modelUri = vscode.Uri.joinPath(output.modelDirectory, `${fileBaseName}_model.dart`);
    const entityUri = vscode.Uri.joinPath(output.entityDirectory, `${fileBaseName}_entity.dart`);

    if (!(await confirmOverwrite([modelUri, entityUri], settings.overwriteBehavior))) {
      return;
    }

    const entityImport = await resolveProjectImport(
      modelUri,
      entityUri,
      output.workspaceRoot,
      settings,
    );
    const dataConverterImport = settings.useDataDataWrapper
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
      sampleJsonMode: settings.sampleJsonMode === 'dataData' && !settings.useDataDataWrapper
        ? 'root'
        : settings.sampleJsonMode,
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

    await vscode.workspace.fs.createDirectory(output.modelDirectory);
    await vscode.workspace.fs.createDirectory(output.entityDirectory);
    await vscode.workspace.fs.writeFile(modelUri, Buffer.from(generated.model, 'utf8'));
    await vscode.workspace.fs.writeFile(entityUri, Buffer.from(generated.entity, 'utf8'));

    if (settings.formatGeneratedFiles) {
      await formatGeneratedFile(entityUri);
      await formatGeneratedFile(modelUri);
    }

    await handleGeneratedFiles(modelUri, entityUri, settings.openAfterGeneration);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await vscode.window.showErrorMessage(`Dart CleanForge: ${message}`);
  }
}

function readSettings(): ExtensionSettings {
  const config = vscode.workspace.getConfiguration('dartCleanForge');
  return {
    featuresRoot: config.get('featuresRoot', 'lib/features'),
    dataModelPath: config.get('dataModelPath', 'data/model'),
    entityPath: config.get('entityPath', 'domain/entities'),
    createFoldersIfMissing: config.get('createFoldersIfMissing', true),
    fallbackToGeneratedFolder: config.get('fallbackToGeneratedFolder', true),
    generatedPath: config.get('generatedPath', 'generated'),
    modelSuffix: config.get('modelSuffix', 'Model'),
    entitySuffix: config.get('entitySuffix', 'Entity'),
    useDataDataWrapper: config.get('useDataDataWrapper', true),
    dataWrapperFunction: config.get('dataWrapperFunction', 'dataData'),
    dataConverterPath: config.get('dataConverterPath', 'lib/core/utils/data_converter.dart'),
    dataConverterImport: config.get('dataConverterImport', '../../../../core/utils/data_converter.dart'),
    rootParserMode: config.get('rootParserMode', 'stringResponse'),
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
    overwriteBehavior: config.get('overwriteBehavior', 'ask'),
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
    title: 'Dart CleanForge — JSON',
    prompt: 'Paste a JSON object or array. Trailing commas before } or ] are accepted.',
    placeHolder: '{"data": {"isActive": false}}',
    ignoreFocusOut: true,
    validateInput: (value) => value.trim() ? undefined : 'JSON is required.',
  });
}

async function resolveOutputLocations(
  workspaceFolder: vscode.WorkspaceFolder | undefined,
  featureName: string,
  settings: ExtensionSettings,
): Promise<OutputLocations> {
  if (!workspaceFolder) {
    const currentDirectory = currentFileDirectory();
    if (!currentDirectory) {
      throw new Error('Open a workspace or a saved file before generating Dart files.');
    }
    return { modelDirectory: currentDirectory, entityDirectory: currentDirectory };
  }

  const featureDirectory = joinConfiguredPath(
    workspaceFolder.uri,
    settings.featuresRoot,
    featureName,
  );
  const modelDirectory = joinConfiguredPath(featureDirectory, settings.dataModelPath);
  const entityDirectory = joinConfiguredPath(featureDirectory, settings.entityPath);

  const modelExists = await uriExists(modelDirectory);
  const entityExists = await uriExists(entityDirectory);

  if ((modelExists && entityExists) || settings.createFoldersIfMissing) {
    return { modelDirectory, entityDirectory, workspaceRoot: workspaceFolder.uri };
  }

  if (settings.fallbackToGeneratedFolder) {
    const generatedDirectory = joinConfiguredPath(featureDirectory, settings.generatedPath);
    return {
      modelDirectory: generatedDirectory,
      entityDirectory: generatedDirectory,
      workspaceRoot: workspaceFolder.uri,
    };
  }

  const currentDirectory = currentFileDirectory();
  if (currentDirectory) {
    return {
      modelDirectory: currentDirectory,
      entityDirectory: currentDirectory,
      workspaceRoot: workspaceFolder.uri,
    };
  }

  throw new Error('Configured output folders do not exist and no fallback directory is available.');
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

function currentFileDirectory(): vscode.Uri | undefined {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.isUntitled) {
    return undefined;
  }
  return editor.document.uri.with({ path: path.posix.dirname(editor.document.uri.path) });
}

async function uriExists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

async function confirmOverwrite(
  uris: vscode.Uri[],
  behavior: ExtensionSettings['overwriteBehavior'],
): Promise<boolean> {
  const existing: vscode.Uri[] = [];
  for (const uri of uris) {
    if (await uriExists(uri)) {
      existing.push(uri);
    }
  }
  if (existing.length === 0 || behavior === 'overwrite') {
    return true;
  }

  const names = existing.map((uri) => path.posix.basename(uri.path)).join(', ');
  if (behavior === 'skip') {
    await vscode.window.showInformationMessage(
      `Dart CleanForge skipped generation because ${names} already ${existing.length === 1 ? 'exists' : 'exist'}.`,
    );
    return false;
  }

  const answer = await vscode.window.showWarningMessage(
    `${names} already ${existing.length === 1 ? 'exists' : 'exist'}. Overwrite?`,
    { modal: true },
    'Overwrite',
  );
  return answer === 'Overwrite';
}

async function handleGeneratedFiles(
  modelUri: vscode.Uri,
  entityUri: vscode.Uri,
  behavior: ExtensionSettings['openAfterGeneration'],
): Promise<void> {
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
      `Generated ${path.posix.basename(modelUri.path)} and ${path.posix.basename(entityUri.path)}.`,
    );
    return;
  }

  const action = await vscode.window.showInformationMessage(
    `Generated ${path.posix.basename(modelUri.path)} and ${path.posix.basename(entityUri.path)}.`,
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
  return value.trim() ? undefined : 'This value is required.';
}
