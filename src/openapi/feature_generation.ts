import * as crypto from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { toSnakeCase } from '../generator/naming';
import { FeatureGenerationPlan, GeneratedFeatureFile } from './feature_generator';
import { getOpenApiFeatureTemplates } from '../templates/openapi_feature_templates';
import { extractDartClassMember, hashDartMember, isUnmodifiedGeneratedFile, mergeDartClassMembers, mergeDartMethodBody } from './safe_merge';
import { connectOpenApi, getSavedOpenApiConnection, SavedOpenApiConnection } from './connection';
import { collectOpenApiSchemaSearchTerms, getOpenApiOperationDefinition, OpenApiOperationSummary } from './openapi';
import { mergeApiEndpointsSource } from './api_endpoints_merge';
import { mergeApiRequestKeysSource } from './api_request_keys_merge';

interface GeneratedManifest {
  version: 2;
  templateId: string;
  generatedFiles: Record<string, string>;
  generatedMembers: Record<string, string[]>;
  generatedStatements: Record<string, string[]>;
  generatedMemberHashes: Record<string, Record<string, string>>;
  generatedMemberTemplateHashes: Record<string, Record<string, string>>;
  generatedStatementHashes: Record<string, Record<string, string>>;
  operationKeys: string[];
  updatedAt: string;
}

interface OperationPickItem extends vscode.QuickPickItem {
  operation: SavedOpenApiConnection['summary']['operations'][number];
}

interface ApplySummary {
  created: string[];
  updated: string[];
  merged: string[];
  preserved: string[];
  conflicts: string[];
}

export interface GenerateFeatureFromOpenApiOptions {
  selectedOperations?: OpenApiOperationSummary[];
}

/** Interactive multi-select API flow and safe incremental Feature generation. */
export async function generateFeatureFromOpenApi(
  context: vscode.ExtensionContext,
  options: GenerateFeatureFromOpenApiOptions = {},
): Promise<boolean> {
  try {
    let connection = getSavedOpenApiConnection(context);
    if (!connection) {
      const action = await vscode.window.showInformationMessage(
        'Connect a Swagger / OpenAPI document before generating a Feature.',
        'Connect Swagger',
      );
      if (action !== 'Connect Swagger') return false;
      await connectOpenApi(context, { openBrowserAfterConnect: false });
      connection = getSavedOpenApiConnection(context);
      if (!connection) return false;
    }

    const workspaceFolder = await chooseWorkspaceFolder();
    if (!workspaceFolder) {
      if (!(vscode.workspace.workspaceFolders?.length)) {
        await vscode.window.showErrorMessage('Open your Flutter project folder in VS Code before generating a Feature.');
      }
      return false;
    }

    const selectedOperations = options.selectedOperations !== undefined
      ? validateProvidedOperations(connection, options.selectedOperations)
      : await selectOperations(connection);
    if (selectedOperations.length === 0) return false;

    const suggestedFeature = suggestFeatureName(selectedOperations);
    const featureInput = await vscode.window.showInputBox({
      title: 'Dart CleanForge — Feature name',
      prompt: 'All selected endpoints will be added to this Feature. Existing files are protected.',
      value: suggestedFeature,
      placeHolder: 'turn',
      ignoreFocusOut: true,
      validateInput: (value: string) => value.trim() ? undefined : 'Feature name is required.',
    });
    if (!featureInput) return false;

    const config = vscode.workspace.getConfiguration('dartCleanForge');
    const featureName = toSnakeCase(featureInput);
    const featureRoot = vscode.Uri.joinPath(
      workspaceFolder.uri,
      ...config.get('featuresRoot', 'lib/features').split(/[\\/]+/).filter(Boolean),
      featureName,
    );
    const useCaseFile = vscode.Uri.joinPath(featureRoot, 'domain', 'use_cases', 'placeholder.dart');
    const useCaseBaseImport = await resolveUseCaseBaseImport(useCaseFile, config.get('swaggerUseCaseBaseImport', '../../../../core/resources/data_state.dart'));
    const availableTemplates = getOpenApiFeatureTemplates();
    let selectedTemplate = availableTemplates[0];
    if (availableTemplates.length > 1) {
      const pickedTemplate = await vscode.window.showQuickPick(
        availableTemplates.map((template) => ({ label: template.label, description: template.description, template })),
        { title: 'Choose Feature template', placeHolder: 'Select the project architecture template', ignoreFocusOut: true },
      );
      if (!pickedTemplate) return false;
      selectedTemplate = pickedTemplate.template;
    }
    if (!selectedTemplate) throw new Error('No OpenAPI Feature template is registered.');
    const plan: FeatureGenerationPlan = selectedTemplate.generate(connection.document, selectedOperations, {
      featureName,
      modelSuffix: config.get('modelSuffix', 'Model'),
      entitySuffix: config.get('entitySuffix', 'Entity'),
      useCaseBaseImport,
      featuresRoot: config.get('featuresRoot', 'lib/features'),
      apiEndpointsPath: config.get('swaggerApiEndpointsPath', 'lib/app/api_network/api_endpoints.dart'),
      apiRequestKeysPath: config.get('swaggerApiRequestKeysPath', 'lib/app/api_network/api_request_keys.dart'),
      apiEndpointPrefix: config.get('swaggerApiEndpointPrefix', '$_v1'),
      responseEnvelopeIgnoreFields: config.get<string[]>('swaggerResponseEnvelopeIgnoreFields', ['isSuccess', 'statusCode', 'code', 'message', 'totalRecord']),
    });

    const manifestUri = vscode.Uri.joinPath(featureRoot, '.dart_cleanforge', 'manifest.json');
    const manifest = await readManifest(manifestUri, selectedTemplate.id);
    if (manifest.templateId !== selectedTemplate.id
      && (Object.keys(manifest.generatedFiles).length > 0 || manifest.operationKeys.length > 0)) {
      const answer = await vscode.window.showWarningMessage(
        `Feature "${featureName}" was previously generated with a different template. Mixing templates in one Feature can create incompatible files.`,
        { modal: true, detail: 'Choose another Feature name or use the original template. Existing files will not be changed.' },
        'Continue anyway',
        'Cancel',
      );
      if (answer !== 'Continue anyway') return false;
    }

    const targetPreview = await previewGenerationTargets(featureRoot, workspaceFolder.uri, plan.files, manifest);
    const operationPreview = selectedOperations.map((operation) => `${operation.method} ${operation.path}${operation.summary ? ` — ${operation.summary}` : ''}`).join('\n');
    const filePreview = plan.files.map((file) => displayGeneratedPath(file)).join('\n');
    const targetPreviewText = [
      `New files: ${targetPreview.created}`,
      `Managed files safe to update: ${targetPreview.updated}`,
      `Existing aggregate files to extend: ${targetPreview.merged}`,
      `Files protected from overwrite: ${targetPreview.preserved}`,
      ...(targetPreview.conflicts.length > 0 ? [`Potential conflicts:\n${targetPreview.conflicts.join('\n')}`] : []),
      ...(targetPreview.notes.length > 0 ? [`Notes:\n${targetPreview.notes.join('\n')}`] : []),
    ].join('\n');
    const warningPreview = formatWarningPreview(plan.warnings);
    const proceed = await vscode.window.showInformationMessage(
      `Generate ${plan.operationCount} selected API operation(s) in Feature "${featureName}"?`,
      {
        modal: true,
        detail: `Only selected APIs are generated. Existing files are never deleted. Untouched generated methods can be updated; manually edited methods/files are preserved.\n\nSelected APIs:\n${operationPreview}\n\nTarget analysis:\n${targetPreviewText}\n\nFiles in plan:\n${filePreview}${warningPreview}`,
      },
      'Generate Feature',
      'Cancel',
    );
    if (proceed !== 'Generate Feature') return false;
    const applied = await applyGenerationPlan(featureRoot, workspaceFolder.uri, plan.files, manifest);
    const result = applied.summary;
    Object.assign(manifest, applied.manifest);

    // Formatting is applied only to managed files. Aggregate files are intentionally not reformatted wholesale.
    if (config.get('formatGeneratedFiles', true)) {
      const managedPaths = new Set(plan.files.filter((file) => file.strategy === 'managed').map((file) => file.relativePath));
      for (const relativePath of [...result.created, ...result.updated]) {
        if (managedPaths.has(relativePath) && isDartFile(relativePath)) {
          await formatGeneratedFile(vscode.Uri.joinPath(featureRoot, ...relativePath.split('/')));
        }
      }
    }

    for (const relativePath of [...result.created, ...result.updated]) {
      const uri = vscode.Uri.joinPath(featureRoot, ...relativePath.split('/'));
      if (await uriExists(uri)) manifest.generatedFiles[relativePath] = hash(Buffer.from(await vscode.workspace.fs.readFile(uri)));
    }
    manifest.templateId = selectedTemplate.id;
    const selectedOperationKeys = selectedOperations.map((operation) => `${operation.method} ${operation.path}${operation.operationId ? ` (${operation.operationId})` : ''}`);
    manifest.operationKeys = [...new Set([...manifest.operationKeys, ...selectedOperationKeys])];
    manifest.updatedAt = new Date().toISOString();
    await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(featureRoot, '.dart_cleanforge'));
    await vscode.workspace.fs.writeFile(manifestUri, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'));

    const message = [
      `Feature "${featureName}" generated from ${plan.operationCount} selected API(s).`,
      `${result.created.length} created`,
      `${result.updated.length} safely updated`,
      `${result.merged.length} existing file(s) extended`,
      `${result.preserved.length} preserved`,
      `${result.conflicts.length} conflict(s) need review`,
    ].join(' · ');
    if (result.conflicts.length > 0 || plan.warnings.length > 0) {
      const warningLines = plan.warnings.slice(0, 3);
      const hiddenWarningCount = Math.max(0, plan.warnings.length - warningLines.length);
      const detail = [
        ...result.conflicts.map((item) => `Preserved: ${item}`),
        ...warningLines,
        ...(hiddenWarningCount > 0 ? [`${hiddenWarningCount} more warning(s) were omitted from this notification.`] : []),
      ].join('\n');
      await vscode.window.showWarningMessage(`${message}\n${detail}`);
    } else {
      await vscode.window.showInformationMessage(message);
    }
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await vscode.window.showErrorMessage(`Dart CleanForge: ${message}`);
    return false;
  }
}

function validateProvidedOperations(
  connection: SavedOpenApiConnection,
  requested: OpenApiOperationSummary[],
): OpenApiOperationSummary[] {
  const available = new Map(
    connection.summary.operations.map((operation) => [`${operation.method.toUpperCase()} ${operation.path}`, operation]),
  );
  const selected: OpenApiOperationSummary[] = [];
  const seen = new Set<string>();
  for (const operation of requested) {
    const key = `${operation.method.toUpperCase()} ${operation.path}`;
    if (seen.has(key)) continue;
    const current = available.get(key);
    if (!current) {
      throw new Error(`The selected API ${key} no longer exists in the connected Swagger document. Refresh the sidebar and select it again.`);
    }
    seen.add(key);
    selected.push(current);
  }
  return selected;
}

async function selectOperations(
  connection: SavedOpenApiConnection,
): Promise<SavedOpenApiConnection['summary']['operations']> {
  const picker = vscode.window.createQuickPick<OperationPickItem>();
  picker.title = `${connection.summary.title} — Select APIs`;
  picker.placeholder = 'Search endpoints and schema fields; press Space to select multiple APIs, then Enter';
  picker.items = connection.summary.operations.map((operation) => {
    const definition = getOpenApiOperationDefinition(connection.document, operation);
    const pathItem = isRecord(connection.document.paths) && isRecord(connection.document.paths[operation.path])
      ? connection.document.paths[operation.path] as Record<string, unknown>
      : {};
    const parameters = [
      ...asRecordArray(pathItem.parameters),
      ...asRecordArray(definition?.parameters),
    ];
    const parameterNames = parameters.map((parameter) => typeof parameter.name === 'string' ? parameter.name : '');
    const schemaNames = collectSchemaNames([definition, parameters]);
    const schemaFields = collectOpenApiSchemaSearchTerms(connection.document, [definition, parameters]);
    return {
      label: `${operation.method} ${operation.path}`,
      description: operation.summary ?? operation.operationId ?? 'No summary provided',
      detail: [...new Set([operation.operationId, ...operation.tags, ...parameterNames, ...schemaNames, ...schemaFields].filter(Boolean))].join(' · '),
      operation,
    };
  });
  picker.canSelectMany = true;
  picker.matchOnDescription = true;
  picker.matchOnDetail = true;
  picker.ignoreFocusOut = true;

  return new Promise((resolve) => {
    let completed = false;
    const finish = (items: OperationPickItem[]) => {
      if (completed) return;
      completed = true;
      resolve(items.map((item) => item.operation));
      picker.hide();
    };
    const accept = picker.onDidAccept(() => {
      const selected = [...picker.selectedItems];
      if (selected.length === 0) {
        void vscode.window.showWarningMessage('Select at least one API endpoint.');
        return;
      }
      finish(selected);
    });
    const hide = picker.onDidHide(() => {
      if (!completed) {
        completed = true;
        resolve([]);
      }
      accept.dispose();
      hide.dispose();
      picker.dispose();
    });
    picker.show();
  });
}

async function readManifest(uri: vscode.Uri, templateId: string): Promise<GeneratedManifest> {
  try {
    const parsed = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8')) as Partial<GeneratedManifest>;
    return {
      version: 2,
      templateId: typeof parsed.templateId === 'string' ? parsed.templateId : templateId,
      generatedFiles: isStringRecord(parsed.generatedFiles) ? parsed.generatedFiles : {},
      generatedMembers: isStringArrayRecord(parsed.generatedMembers) ? parsed.generatedMembers : {},
      generatedStatements: isStringArrayRecord(parsed.generatedStatements) ? parsed.generatedStatements : {},
      generatedMemberHashes: isNestedStringRecord(parsed.generatedMemberHashes) ? parsed.generatedMemberHashes : {},
      generatedMemberTemplateHashes: isNestedStringRecord(parsed.generatedMemberTemplateHashes) ? parsed.generatedMemberTemplateHashes : {},
      generatedStatementHashes: isNestedStringRecord(parsed.generatedStatementHashes) ? parsed.generatedStatementHashes : {},
      operationKeys: Array.isArray(parsed.operationKeys) ? parsed.operationKeys.filter((item): item is string => typeof item === 'string') : [],
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return emptyManifest(templateId);
  }
}

function emptyManifest(templateId: string): GeneratedManifest {
  return {
    version: 2,
    templateId,
    generatedFiles: {},
    generatedMembers: {},
    generatedStatements: {},
    generatedMemberHashes: {},
    generatedMemberTemplateHashes: {},
    generatedStatementHashes: {},
    operationKeys: [],
    updatedAt: new Date().toISOString(),
  };
}

interface GenerationTargetPreview {
  created: number;
  updated: number;
  merged: number;
  preserved: number;
  conflicts: string[];
  notes: string[];
}

async function previewGenerationTargets(
  featureRoot: vscode.Uri,
  workspaceRoot: vscode.Uri,
  files: GeneratedFeatureFile[],
  manifest: GeneratedManifest,
): Promise<GenerationTargetPreview> {
  const preview: GenerationTargetPreview = { created: 0, updated: 0, merged: 0, preserved: 0, conflicts: [], notes: [] };
  const rootStat = await statIfExists(featureRoot);
  if (rootStat && (rootStat.type & vscode.FileType.Directory) === 0) {
    throw new Error(`The Feature output path is an existing file, not a directory: ${featureRoot.fsPath}`);
  }
  const controllerFile = files.find((file) => file.base !== 'workspace' && file.relativePath.includes('/controllers/'));
  const controllerUri = controllerFile ? vscode.Uri.joinPath(featureRoot, ...controllerFile.relativePath.split('/')) : undefined;
  const controllerAlreadyExists = controllerUri ? await uriExists(controllerUri) : false;
  if (controllerAlreadyExists) preview.notes.push('An existing Controller will be preserved. New UseCases will be registered in the Binding but not injected into that Controller.');

  const seen = new Set<string>();
  for (const file of files) {
    validateRelativeOutputPath(file.relativePath);
    const targetKey = `${file.base ?? 'feature'}:${file.relativePath}`;
    if (seen.has(targetKey)) throw new Error(`The generation plan contains duplicate output path: ${displayGeneratedPath(file)}`);
    seen.add(targetKey);
    const root = file.base === 'workspace' ? workspaceRoot : featureRoot;
    const segments = file.relativePath.split('/');
    for (let index = 1; index < segments.length; index += 1) {
      const parent = vscode.Uri.joinPath(root, ...segments.slice(0, index));
      const parentStat = await statIfExists(parent);
      if (parentStat && (parentStat.type & vscode.FileType.Directory) === 0) {
        throw new Error(`A file already exists where a directory is required: ${parent.fsPath}`);
      }
    }
    const uri = vscode.Uri.joinPath(root, ...segments);
    const targetStat = await statIfExists(uri);
    if (!targetStat) {
      if (file.strategy === 'apiEndpoints') {
        throw new Error(`ApiEndpoints file was not found at ${file.relativePath}. Create it or change Dart CleanForge: Swagger Api Endpoints Path.`);
      }
      preview.created += 1;
      continue;
    }
    if ((targetStat.type & vscode.FileType.Directory) !== 0) {
      preview.conflicts.push(`${displayGeneratedPath(file)} — a directory already occupies the output path.`);
      preview.preserved += 1;
      continue;
    }
    if (file.base !== 'workspace' && file.relativePath.includes('/controllers/')) {
      preview.preserved += 1;
      continue;
    }

    const currentBytes = await vscode.workspace.fs.readFile(uri);
    const current = Buffer.from(currentBytes).toString('utf8');
    if (file.strategy === 'apiEndpoints' && file.apiEndpointsPatch) {
      const merged = mergeApiEndpointsSource(current, file.apiEndpointsPatch);
      if (merged.error) {
        preview.conflicts.push(`${displayGeneratedPath(file)} — ${merged.error}`);
        preview.preserved += 1;
      } else if (merged.content !== current) {
        preview.merged += 1;
      } else {
        preview.preserved += 1;
      }
      continue;
    }
    if (file.strategy === 'apiRequestKeys' && file.apiRequestKeysPatch) {
      const merged = mergeApiRequestKeysSource(current, file.apiRequestKeysPatch);
      if (merged.error) {
        preview.conflicts.push(`${displayGeneratedPath(file)} — ${merged.error}`);
        preview.preserved += 1;
      } else if (merged.content !== current) {
        preview.merged += 1;
      } else {
        preview.preserved += 1;
      }
      continue;
    }
    if (file.strategy === 'classMembers' && file.className && file.members && file.imports) {
      const merged = mergeDartClassMembers(
        current,
        file.className,
        file.imports,
        file.members,
        manifest.generatedMemberHashes[file.relativePath] ?? {},
        manifest.generatedMemberTemplateHashes[file.relativePath] ?? {},
      );
      if (merged.error) {
        preview.conflicts.push(`${file.relativePath} — ${merged.error}`);
        preview.preserved += 1;
      } else {
        preview.conflicts.push(...merged.conflicts.map((name) => `${file.relativePath} — ${name} is user-owned or manually edited and will be preserved.`));
        if (merged.content !== current) preview.merged += 1;
        else preview.preserved += 1;
      }
      continue;
    }
    if (file.strategy === 'methodBody' && file.className && file.methodName && file.statements && file.imports) {
      const adjusted = controllerAlreadyExists ? withoutControllerWiring(file) : file;
      const merged = mergeDartMethodBody(current, file.className, file.methodName, adjusted.imports ?? file.imports, adjusted.statements ?? file.statements);
      if (merged.error) {
        preview.conflicts.push(`${file.relativePath} — ${merged.error}`);
        preview.preserved += 1;
      } else {
        const knownStatements = manifest.generatedStatements[file.relativePath] ?? [];
        const knownHashes = manifest.generatedStatementHashes[file.relativePath] ?? {};
        const plannedHashes = new Map((adjusted.statements ?? file.statements).map((statement) => [getStatementIdentity(statement), hash(Buffer.from(statement, 'utf8'))]));
        for (const name of merged.skipped) {
          const plannedHash = plannedHashes.get(name);
          if (!knownStatements.includes(name)) {
            preview.conflicts.push(`${file.relativePath} — registration ${name} already exists and will be preserved.`);
          } else if (plannedHash && knownHashes[name] && knownHashes[name] !== plannedHash) {
            preview.conflicts.push(`${file.relativePath} — generated registration ${name} changed and will be preserved for manual review.`);
          }
        }
        if (merged.content !== current) preview.merged += 1;
        else preview.preserved += 1;
      }
      continue;
    }

    if (file.strategy === 'managed' && isUnmodifiedGeneratedFile(hash(currentBytes), manifest.generatedFiles[file.relativePath])) {
      preview.updated += 1;
    } else {
      preview.preserved += 1;
      preview.conflicts.push(`${file.relativePath} — existing file has no matching generated snapshot or contains manual edits; it will be preserved.`);
    }
  }
  return preview;
}

interface PendingWrite {
  uri: vscode.Uri;
  relativePath: string;
  content: Uint8Array;
  original?: Uint8Array;
  category: 'created' | 'updated' | 'merged';
  root: vscode.Uri;
}

interface ApplyResult {
  summary: ApplySummary;
  manifest: GeneratedManifest;
}

async function applyGenerationPlan(
  featureRoot: vscode.Uri,
  workspaceRoot: vscode.Uri,
  files: GeneratedFeatureFile[],
  currentManifest: GeneratedManifest,
): Promise<ApplyResult> {
  const summary: ApplySummary = { created: [], updated: [], merged: [], preserved: [], conflicts: [] };
  const manifest = cloneManifest(currentManifest);
  const pendingWrites: PendingWrite[] = [];
  const memberSnapshots = new Map<string, { className: string; names: Set<string> }>();
  const controllerFile = files.find((file) => file.base !== 'workspace' && file.relativePath.includes('/controllers/'));
  const controllerUri = controllerFile
    ? vscode.Uri.joinPath(featureRoot, ...controllerFile.relativePath.split('/'))
    : undefined;
  const controllerAlreadyExists = controllerUri ? await uriExists(controllerUri) : false;

  const rootStat = await statIfExists(featureRoot);
  if (rootStat && (rootStat.type & vscode.FileType.Directory) === 0) {
    throw new Error(`The Feature output path is an existing file, not a directory: ${featureRoot.fsPath}`);
  }

  const seenPaths = new Set<string>();
  // Preflight all targets and compute all merges before writing any file.
  for (const file of files) {
    validateRelativeOutputPath(file.relativePath);
    const targetKey = `${file.base ?? 'feature'}:${file.relativePath}`;
    if (seenPaths.has(targetKey)) {
      throw new Error(`The generation plan contains the same output file more than once: ${displayGeneratedPath(file)}`);
    }
    seenPaths.add(targetKey);

    const root = file.base === 'workspace' ? workspaceRoot : featureRoot;
    const segments = file.relativePath.split('/');
    for (let index = 1; index < segments.length; index += 1) {
      const parent = vscode.Uri.joinPath(root, ...segments.slice(0, index));
      const parentStat = await statIfExists(parent);
      if (parentStat && (parentStat.type & vscode.FileType.Directory) === 0) {
        throw new Error(`A file already exists where a directory is required: ${parent.fsPath}`);
      }
    }

    const uri = vscode.Uri.joinPath(root, ...segments);
    const targetStat = await statIfExists(uri);
    if (targetStat && (targetStat.type & vscode.FileType.Directory) !== 0) {
      throw new Error(`A directory already exists where a Dart file is expected: ${uri.fsPath}`);
    }
    if (!targetStat && file.strategy === 'apiEndpoints') {
      throw new Error(`ApiEndpoints file was not found at ${file.relativePath}. Create it or change Dart CleanForge: Swagger Api Endpoints Path.`);
    }

    if (targetStat && file.base !== 'workspace' && file.relativePath.includes('/controllers/')) {
      summary.preserved.push(file.relativePath);
      continue;
    }

    if (!targetStat) {
      const adjusted = file.strategy === 'methodBody' && controllerAlreadyExists
        ? withoutControllerWiring(file)
        : file;
      pendingWrites.push({
        uri,
        relativePath: file.relativePath,
        content: Buffer.from(adjusted.content, 'utf8'),
        category: 'created',
        root,
      });
      recordNewAggregateMetadata(manifest, adjusted);
      if (adjusted.strategy === 'classMembers' && adjusted.className && adjusted.members) {
        memberSnapshots.set(adjusted.relativePath, {
          className: adjusted.className,
          names: new Set(adjusted.members.map(getMemberName).filter((name): name is string => Boolean(name))),
        });
      }
      continue;
    }

    const currentBytes = await vscode.workspace.fs.readFile(uri);
    const current = Buffer.from(currentBytes).toString('utf8');

    if (file.strategy === 'apiEndpoints' && file.apiEndpointsPatch) {
      const merged = mergeApiEndpointsSource(current, file.apiEndpointsPatch);
      if (merged.error) {
        summary.preserved.push(displayGeneratedPath(file));
        summary.conflicts.push(`${displayGeneratedPath(file)} — ${merged.error}`);
        continue;
      }
      if (merged.content !== current) {
        pendingWrites.push({ uri, relativePath: displayGeneratedPath(file), content: Buffer.from(merged.content, 'utf8'), original: currentBytes, category: 'merged', root });
      } else {
        summary.preserved.push(displayGeneratedPath(file));
      }
      continue;
    }
    if (file.strategy === 'apiRequestKeys' && file.apiRequestKeysPatch) {
      const merged = mergeApiRequestKeysSource(current, file.apiRequestKeysPatch);
      if (merged.error) {
        summary.preserved.push(displayGeneratedPath(file));
        summary.conflicts.push(`${displayGeneratedPath(file)} — ${merged.error}`);
        continue;
      }
      if (merged.content !== current) {
        pendingWrites.push({ uri, relativePath: displayGeneratedPath(file), content: Buffer.from(merged.content, 'utf8'), original: currentBytes, category: 'merged', root });
      } else {
        summary.preserved.push(displayGeneratedPath(file));
      }
      continue;
    }

    if (file.strategy === 'classMembers' && file.className && file.members && file.imports) {
      const merged = mergeDartClassMembers(
        current,
        file.className,
        file.imports,
        file.members,
        manifest.generatedMemberHashes[file.relativePath] ?? {},
        manifest.generatedMemberTemplateHashes[file.relativePath] ?? {},
      );
      if (merged.error) {
        summary.preserved.push(file.relativePath);
        summary.conflicts.push(`${file.relativePath} — ${merged.error}`);
        continue;
      }
      for (const conflictName of merged.conflicts) {
        summary.conflicts.push(`${file.relativePath} — member "${conflictName}" is user-owned or manually edited; it was preserved.`);
      }
      const changedMembers = [...merged.added, ...merged.updated];
      recordMergedMembers(manifest, file.relativePath, file.members, changedMembers);
      if (changedMembers.length > 0) {
        memberSnapshots.set(file.relativePath, { className: file.className, names: new Set(changedMembers) });
      }
      if (merged.content !== current) {
        pendingWrites.push({ uri, relativePath: file.relativePath, content: Buffer.from(merged.content, 'utf8'), original: currentBytes, category: 'merged', root });
      } else {
        summary.preserved.push(file.relativePath);
      }
      continue;
    }

    if (file.strategy === 'methodBody' && file.className && file.methodName && file.statements && file.imports) {
      const adjusted = controllerAlreadyExists ? withoutControllerWiring(file) : file;
      const merged = mergeDartMethodBody(
        current,
        file.className,
        file.methodName,
        adjusted.imports ?? file.imports,
        adjusted.statements ?? file.statements,
      );
      if (merged.error) {
        summary.preserved.push(file.relativePath);
        summary.conflicts.push(`${file.relativePath} — ${merged.error}`);
        continue;
      }
      const knownNames = manifest.generatedStatements[file.relativePath] ?? [];
      const knownHashes = manifest.generatedStatementHashes[file.relativePath] ?? {};
      const plannedStatements = adjusted.statements ?? file.statements;
      const plannedByName = new Map(plannedStatements.map((statement) => [getStatementIdentity(statement), hash(Buffer.from(statement, 'utf8'))]));
      for (const skippedName of merged.skipped) {
        const plannedHash = plannedByName.get(skippedName);
        if (!knownNames.includes(skippedName)) {
          summary.conflicts.push(`${file.relativePath} — existing registration "${skippedName}" is user-owned and was preserved.`);
        } else if (plannedHash && knownHashes[skippedName] && knownHashes[skippedName] !== plannedHash) {
          summary.conflicts.push(`${file.relativePath} — generated registration "${skippedName}" changed; the existing registration was preserved for manual review.`);
        }
      }
      recordMergedStatements(manifest, file.relativePath, plannedStatements, merged.added);
      if (merged.content !== current) {
        pendingWrites.push({ uri, relativePath: file.relativePath, content: Buffer.from(merged.content, 'utf8'), original: currentBytes, category: 'merged', root });
      } else {
        summary.preserved.push(file.relativePath);
      }
      continue;
    }

    const lastGeneratedHash = manifest.generatedFiles[file.relativePath];
    if (file.strategy === 'managed' && isUnmodifiedGeneratedFile(hash(currentBytes), lastGeneratedHash)) {
      pendingWrites.push({ uri, relativePath: file.relativePath, content: Buffer.from(file.content, 'utf8'), original: currentBytes, category: 'updated', root });
    } else {
      summary.preserved.push(file.relativePath);
      summary.conflicts.push(`${file.relativePath} — file is user-owned or has manual edits; it was not overwritten.`);
    }
  }

  // Create directories only after every target has passed preflight.
  for (const write of pendingWrites) {
    const parent = vscode.Uri.joinPath(write.root, ...write.relativePath.replace(/^\[workspace\]\s*/, '').split('/').slice(0, -1));
    await vscode.workspace.fs.createDirectory(parent);
  }

  const written: PendingWrite[] = [];
  try {
    for (const write of pendingWrites) {
      await vscode.workspace.fs.writeFile(write.uri, write.content);
      written.push(write);
      summary[write.category].push(write.relativePath);
    }
  } catch (error) {
    const rollbackErrors: string[] = [];
    for (const write of written.reverse()) {
      try {
        if (write.original) await vscode.workspace.fs.writeFile(write.uri, write.original);
        else await vscode.workspace.fs.delete(write.uri, { useTrash: false });
      } catch (rollbackError) {
        rollbackErrors.push(`${write.relativePath}: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`);
      }
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Feature generation failed and ${written.length} completed write(s) were rolled back: ${detail}${rollbackErrors.length ? ` Rollback issues: ${rollbackErrors.join('; ')}` : ''}`);
  }

  for (const [relativePath, snapshot] of memberSnapshots) {
    const uri = vscode.Uri.joinPath(featureRoot, ...relativePath.split('/'));
    const content = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
    const hashes = manifest.generatedMemberHashes[relativePath] ?? {};
    for (const name of snapshot.names) {
      const member = extractDartClassMember(content, snapshot.className, name);
      if (member !== undefined) hashes[name] = hashDartMember(member);
    }
    manifest.generatedMemberHashes[relativePath] = hashes;
  }

  return { summary, manifest };
}

function cloneManifest(manifest: GeneratedManifest): GeneratedManifest {
  return {
    ...manifest,
    generatedFiles: { ...manifest.generatedFiles },
    generatedMembers: cloneStringArrayRecord(manifest.generatedMembers),
    generatedStatements: cloneStringArrayRecord(manifest.generatedStatements),
    generatedMemberHashes: cloneNestedStringRecord(manifest.generatedMemberHashes),
    generatedMemberTemplateHashes: cloneNestedStringRecord(manifest.generatedMemberTemplateHashes),
    generatedStatementHashes: cloneNestedStringRecord(manifest.generatedStatementHashes),
    operationKeys: [...manifest.operationKeys],
  };
}

function recordNewAggregateMetadata(manifest: GeneratedManifest, file: GeneratedFeatureFile): void {
  if (file.strategy === 'classMembers' && file.members) {
    const names = file.members.map(getMemberName).filter((name): name is string => Boolean(name));
    recordMergedMembers(manifest, file.relativePath, file.members, names);
  }
  if (file.strategy === 'methodBody' && file.statements) {
    recordMergedStatements(manifest, file.relativePath, file.statements, file.statements.map(getStatementIdentity).filter((name): name is string => Boolean(name)));
  }
}

function recordMergedMembers(manifest: GeneratedManifest, filePath: string, members: string[], trackedNames: string[]): void {
  const names = manifest.generatedMembers[filePath] ?? [];
  const templateHashes = manifest.generatedMemberTemplateHashes[filePath] ?? {};
  for (const member of members) {
    const name = getMemberName(member);
    if (!name || !trackedNames.includes(name)) continue;
    if (!names.includes(name)) names.push(name);
    templateHashes[name] = hashDartMember(`${member.trimEnd()}\n`);
  }
  manifest.generatedMembers[filePath] = names;
  manifest.generatedMemberTemplateHashes[filePath] = templateHashes;
}

function recordMergedStatements(manifest: GeneratedManifest, filePath: string, statements: string[], addedNames: string[]): void {
  const names = manifest.generatedStatements[filePath] ?? [];
  const hashes = manifest.generatedStatementHashes[filePath] ?? {};
  for (const statement of statements) {
    const name = getStatementIdentity(statement);
    if (!name || !addedNames.includes(name)) continue;
    if (!names.includes(name)) names.push(name);
    hashes[name] = hash(Buffer.from(statement, 'utf8'));
  }
  manifest.generatedStatements[filePath] = names;
  manifest.generatedStatementHashes[filePath] = hashes;
}

function getMemberName(member: string): string | undefined {
  const index = member.indexOf('(');
  if (index < 0) return undefined;
  return member.slice(0, index).trim().match(/([A-Za-z_$][\w$]*)\s*$/)?.[1];
}

function getStatementIdentity(statement: string): string | undefined {
  return statement.match(/Get\.(?:lazyPut|put|putAsync)<([^>]+)>/)?.[1];
}

function displayGeneratedPath(file: GeneratedFeatureFile): string {
  return file.base === 'workspace' ? `[workspace] ${file.relativePath}` : file.relativePath;
}

function formatWarningPreview(warnings: string[]): string {
  if (warnings.length === 0) return '';
  const visible = warnings.slice(0, 5);
  const hidden = warnings.length - visible.length;
  return `\n\nReview needed (${warnings.length}):\n${visible.join('\n')}${hidden > 0 ? `\n… ${hidden} more warning(s) hidden to keep this preview readable.` : ''}`;
}

function validateRelativeOutputPath(relativePath: string): void {
  const segments = relativePath.replace(/\\/g, '/').split('/');
  if (!relativePath || relativePath.startsWith('/') || /^[A-Za-z]:/.test(relativePath)
    || segments.some((segment) => segment === '..' || segment === '' || segment === '.')) {
    throw new Error(`Unsafe generated output path: ${relativePath}`);
  }
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((item) => typeof item === 'string');
}

function isStringArrayRecord(value: unknown): value is Record<string, string[]> {
  return isRecord(value) && Object.values(value).every((item) => Array.isArray(item) && item.every((entry) => typeof entry === 'string'));
}

function isNestedStringRecord(value: unknown): value is Record<string, Record<string, string>> {
  return isRecord(value) && Object.values(value).every((item) => isStringRecord(item));
}

function cloneStringArrayRecord(value: Record<string, string[]>): Record<string, string[]> {
  return Object.fromEntries(Object.entries(value).map(([key, items]) => [key, [...items]]));
}

function cloneNestedStringRecord(value: Record<string, Record<string, string>>): Record<string, Record<string, string>> {
  return Object.fromEntries(Object.entries(value).map(([key, items]) => [key, { ...items }]));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function statIfExists(uri: vscode.Uri): Promise<vscode.FileStat | undefined> {
  try {
    return await vscode.workspace.fs.stat(uri);
  } catch (error) {
    if (isFileNotFoundError(error)) return undefined;
    throw error;
  }
}

function isFileNotFoundError(error: unknown): boolean {
  if (!isRecord(error)) return false;
  return error.code === 'FileNotFound' || error.name === 'FileNotFound'
    || error.code === 'EntryNotFound' || error.name === 'EntryNotFound';
}

function withoutControllerWiring(file: GeneratedFeatureFile): GeneratedFeatureFile {
  const featureClassName = file.className?.replace(/Binding$/, '');
  if (!featureClassName || !file.imports || !file.statements) return file;
  const controllerImport = file.imports.filter((item) => item.includes('/presentation/controllers/'));
  const controllerStatement = file.statements.filter((item) => item.includes(`Get.lazyPut<${featureClassName}Controller>`));
  let content = file.content;
  for (const item of controllerImport) content = content.replace(`${item}\n`, '');
  for (const item of controllerStatement) content = content.replace(item, '');
  content = content.replace(/\n{3,}/g, '\n\n');
  return {
    ...file,
    content,
    imports: file.imports.filter((item) => !controllerImport.includes(item)),
    statements: file.statements.filter((item) => !controllerStatement.includes(item)),
  };
}

function suggestFeatureName(operations: SavedOpenApiConnection['summary']['operations']): string {
  const tags = [...new Set(operations.flatMap((operation) => operation.tags))];
  if (tags.length === 1) return toSnakeCase(tags[0]!);
  const firstOperation = operations[0];
  if (firstOperation?.operationId) {
    return toSnakeCase(firstOperation.operationId.replace(/^(get|fetch|list|create|update|delete|post|put|patch)/i, ''));
  }
  return 'new_feature';
}

function collectSchemaNames(value: unknown): string[] {
  const names = new Set<string>();
  const visited = new Set<object>();
  const visit = (current: unknown): void => {
    if (Array.isArray(current)) {
      for (const item of current) visit(item);
      return;
    }
    if (!isRecord(current) || visited.has(current)) return;
    visited.add(current);
    if (typeof current.$ref === 'string') {
      const name = current.$ref.split('/').pop()?.replace(/~1/g, '/').replace(/~0/g, '~');
      if (name) names.add(name);
    }
    for (const child of Object.values(current)) visit(child);
  };
  visit(value);
  return [...names];
}

function asRecordArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

async function chooseWorkspaceFolder(): Promise<vscode.WorkspaceFolder | undefined> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length <= 1) return folders[0];
  const selected = await vscode.window.showQuickPick(
    folders.map((folder) => ({ label: folder.name, description: folder.uri.fsPath, folder })),
    { title: 'Choose Flutter workspace', ignoreFocusOut: true },
  );
  return selected?.folder;
}

async function resolveUseCaseBaseImport(useCaseFile: vscode.Uri, fallback: string): Promise<string> {
  try {
    const candidates = await vscode.workspace.findFiles(
      '**/*use*case*.dart',
      '**/{build,.dart_tool,.fvm,node_modules}/**',
      100,
    );
    for (const candidate of candidates) {
      try {
        const content = Buffer.from(await vscode.workspace.fs.readFile(candidate)).toString('utf8');
        if (/\bclass\s+UseCase\s*</.test(content)) {
          return relativeDartImport(useCaseFile, candidate);
        }
      } catch {
        // Continue to the next candidate.
      }
    }
  } catch {
    // Use configured fallback below.
  }
  return fallback.trim();
}

function relativeDartImport(from: vscode.Uri, to: vscode.Uri): string {
  const relative = path.posix.relative(path.posix.dirname(from.path), to.path).replace(/\\/g, '/');
  return relative.startsWith('.') ? relative : `./${relative}`;
}

async function formatGeneratedFile(uri: vscode.Uri): Promise<void> {
  try {
    const edits = await vscode.commands.executeCommand<vscode.TextEdit[]>(
      'vscode.executeFormatDocumentProvider',
      uri,
      { tabSize: 2, insertSpaces: true },
    );
    if (!edits?.length) return;
    const edit = new vscode.WorkspaceEdit();
    edit.set(uri, edits);
    await vscode.workspace.applyEdit(edit);
    const document = await vscode.workspace.openTextDocument(uri);
    await document.save();
  } catch {
    // Formatter is optional; generated Dart remains readable without it.
  }
}

async function uriExists(uri: vscode.Uri): Promise<boolean> {
  return Boolean(await statIfExists(uri));
}

function hash(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function isDartFile(value: string): boolean {
  return value.endsWith('.dart');
}
