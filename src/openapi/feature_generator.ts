import { renderEntityFile } from '../templates/entity_template';
import { renderModelFile, renderRequestParamFile } from '../templates/model_template';
import { GeneratorOptions, ParsedSchema, PrimitiveDartType } from '../generator/types';
import { singularize, splitWords, toCamelCase, toPascalCase, toSnakeCase } from '../generator/naming';
import { OpenApiDocument, OpenApiOperationSummary } from './openapi';
import { parseOpenApiResponseSchema, resolveLocalReference, resolveOpenApiSchema } from './openapi_schema_parser';
import { ApiEndpointsPatch } from './api_endpoints_merge';
import { ApiRequestKeysPatch, renderApiRequestKeysSource } from './api_request_keys_merge';

type JsonRecord = Record<string, unknown>;

export interface FeatureGeneratorOptions {
  featureName: string;
  modelSuffix?: string;
  entitySuffix?: string;
  useCaseBaseImport?: string;
  featuresRoot?: string;
  apiEndpointsPath?: string;
  apiRequestKeysPath?: string;
  apiEndpointPrefix?: string;
  responseEnvelopeIgnoreFields?: string[];
}

export interface GeneratedFeatureFile {
  relativePath: string;
  content: string;
  strategy: 'managed' | 'classMembers' | 'methodBody' | 'apiEndpoints' | 'apiRequestKeys';
  base?: 'feature' | 'workspace';
  className?: string;
  methodName?: string;
  imports?: string[];
  members?: string[];
  statements?: string[];
  apiEndpointsPatch?: ApiEndpointsPatch;
  apiRequestKeysPatch?: ApiRequestKeysPatch;
}

export interface FeatureGenerationPlan {
  featureName: string;
  files: GeneratedFeatureFile[];
  operationCount: number;
  warnings: string[];
}

interface OperationInput {
  name: string;
  semanticName: string;
  className: string;
  dartName: string;
  path: string;
  httpMethod: string;
  parameters: OperationParameter[];
  requestBody?: OperationParameter;
  requestKey: string;
  paramsBaseName: string;
  needToken?: boolean;
  response: OperationResponse;
  useParamsClass: boolean;
  endpointMemberName: string;
}

interface OperationParameter {
  name: string;
  dartName: string;
  location: string;
  dartType: string;
  required: boolean;
  defaultValue?: string;
  schema?: unknown;
  providerDartType?: string;
  bodyModelClassName?: string;
  bodyModelPath?: string;
  bodyModelSchema?: ParsedSchema;
  contentType?: string;
  style?: string;
  explode?: boolean;
}

interface OperationResponse {
  kind: 'void' | 'primitive' | 'model' | 'map';
  primitiveType?: PrimitiveDartType;
  mapValueType?: string;
  mapValueNullable?: boolean;
  innerDataGetter?: string;
  nullable?: boolean;
  modelBaseName?: string;
  entityClassName?: string;
  modelClassName?: string;
  parsedSchema?: ParsedSchema;
}

/** Generate a complete, API-driven Feature plan. Existing files are handled by the safe writer. */
export function generateOpenApiFeature(
  document: OpenApiDocument,
  selectedOperations: OpenApiOperationSummary[],
  options: FeatureGeneratorOptions,
): FeatureGenerationPlan {
  if (selectedOperations.length === 0) throw new Error('Select at least one API endpoint to generate a Feature.');

  const featureName = toSnakeCase(options.featureName);
  const featureClassName = toPascalCase(featureName);
  const modelSuffix = options.modelSuffix ?? 'Model';
  const entitySuffix = options.entitySuffix ?? 'Entity';
  const useCaseBaseImport = options.useCaseBaseImport ?? '../../../../core/resources/data_state.dart';
  const featuresRoot = (options.featuresRoot ?? 'lib/features').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const providerWorkspacePath = `${featuresRoot}/${featureName}/data/datasources/${featureName}_api_provider.dart`;
  const apiEndpointsPath = options.apiEndpointsPath ?? 'lib/app/api_network/api_endpoints.dart';
  const apiRequestKeysPath = options.apiRequestKeysPath ?? 'lib/app/api_network/api_request_keys.dart';
  const apiEndpointPrefix = options.apiEndpointPrefix ?? '\$_v1';
  const responseEnvelopeIgnoreFields = options.responseEnvelopeIgnoreFields ?? ['isSuccess', 'statusCode', 'code', 'message', 'totalRecord'];
  const warnings: string[] = [];
  const modelNameRegistry = new Map<string, string>();
  const operations = selectedOperations.map((summary) => buildOperation(
    document,
    summary,
    featureName,
    modelSuffix,
    entitySuffix,
    warnings,
    modelNameRegistry,
    responseEnvelopeIgnoreFields,
  ));
  disambiguateSemanticNames(operations, featureName);
  assertUniqueOperations(operations, featureName);

  const providerMembers = operations.map((operation) => renderProviderMethod(operation, featureName));
  const repositoryMembers = operations.map((operation) => renderRepositoryMethod(operation));
  const repositoryImplMembers = operations.map((operation) => renderRepositoryImplMethod(operation, featureName));
  const useCaseFiles: GeneratedFeatureFile[] = [];
  const paramFiles: GeneratedFeatureFile[] = [];
  const modelFiles = new Map<string, GeneratedFeatureFile>();
  const entityFiles = new Map<string, GeneratedFeatureFile>();
  const bindingRegistrations: string[] = [];
  const bindingImports: string[] = ["import 'package:get/get.dart';"];

  for (const operation of operations) {
    if (operation.response.kind === 'model' && operation.response.parsedSchema && operation.response.modelBaseName) {
      const modelBase = operation.response.modelBaseName;
      const modelPath = `data/models/${toSnakeCase(modelBase)}_model.dart`;
      const entityPath = `domain/entities/${toSnakeCase(modelBase)}_entity.dart`;
      const generatorOptions: GeneratorOptions = {
        modelSuffix,
        nestedModelSuffix: '',
        entitySuffix,
        rootParserMode: 'map',
        useDataDataWrapper: false,
        dataWrapperFunction: 'dataData',
        entityImport: relativeImport(modelPath, entityPath),
        useConstConstructors: true,
        generateMapFactory: false,
        generateToJson: false,
        fileHeader: '',
      };
      const modelContent = renderModelFile(operation.response.parsedSchema, generatorOptions);
      const entityContent = renderEntityFile(operation.response.parsedSchema, generatorOptions);
      if (!modelFiles.has(modelPath)) {
        modelFiles.set(modelPath, { relativePath: modelPath, content: modelContent, strategy: 'managed' });
      } else if (modelFiles.get(modelPath)?.content !== modelContent) {
        warnings.push(`API responses generated conflicting Model definitions for "${modelBase}"; the first selected definition was kept.`);
      }
      if (!entityFiles.has(entityPath)) {
        entityFiles.set(entityPath, { relativePath: entityPath, content: entityContent, strategy: 'managed' });
      } else if (entityFiles.get(entityPath)?.content !== entityContent) {
        warnings.push(`API responses generated conflicting Entity definitions for "${modelBase}"; the first selected definition was kept.`);
      }
    }

    if (operation.requestBody?.bodyModelSchema && operation.requestBody.bodyModelClassName && operation.requestBody.bodyModelPath) {
      const requestOptions: GeneratorOptions = {
        modelSuffix: '',
        nestedModelSuffix: '',
        entitySuffix: '',
        rootParserMode: 'map',
        useDataDataWrapper: false,
        dataWrapperFunction: 'dataData',
        entityImport: '',
        useConstConstructors: true,
        generateMapFactory: false,
        generateToJson: true,
        fileHeader: '',
      };
      paramFiles.push({
        relativePath: operation.requestBody.bodyModelPath,
        content: renderRequestParamFile(operation.requestBody.bodyModelSchema, requestOptions),
        strategy: 'managed',
      });
    }

    if (operation.useParamsClass) {
      const paramsClassName = `${operationParamsBaseName(operation)}Params`;
      const paramsPath = `param/${toSnakeCase(operationParamsBaseName(operation))}_param.dart`;
      paramFiles.push({
        relativePath: paramsPath,
        content: renderParamsClass(paramsClassName, operation.parameters, operation.requestBody),
        strategy: 'managed',
      });
    }

    const useCase = renderUseCase(operation, featureClassName, useCaseBaseImport);
    useCaseFiles.push({
      relativePath: `domain/use_cases/${operationUseCaseFileName(operation)}`,
      content: useCase.content,
      strategy: 'managed',
    });
    bindingImports.push(...useCase.imports);
    bindingRegistrations.push(useCase.registration);
  }

  const providerBodyImports = unique(operations
    .filter((operation) => operation.requestBody?.bodyModelPath)
    .map((operation) => `import '${relativeImport(`data/datasources/${featureName}_api_provider.dart`, operation.requestBody!.bodyModelPath!)}';`)).sort();
  const providerParamsImports = unique(operations
    .filter((operation) => operation.useParamsClass)
    .map((operation) => `import '${relativeImport(providerWorkspacePath, `${featuresRoot}/${featureName}/param/${toSnakeCase(operationParamsBaseName(operation))}_param.dart`)}';`)).sort();
  const providerImports = [
    "import '../../../../app/api_network/api_client.dart';",
    `import '${relativeImport(providerWorkspacePath, apiEndpointsPath)}';`,
    `import '${relativeImport(providerWorkspacePath, apiRequestKeysPath)}';`,
    "import '../../../../app/api_network/cancelable_api_requester.dart';",
    "import '../../../../app/api_network/classes/cresponse.dart';",
    ...providerBodyImports,
    ...providerParamsImports,
  ];
  const entityImports = unique(operations.flatMap((operation) => operation.response.kind === 'model'
    ? [`import '${relativeImport('data/repositories_impl/feature_repository_impl.dart', `domain/entities/${toSnakeCase(operation.response.modelBaseName ?? '')}_entity.dart`)}';`]
    : [])).sort();
  const modelImports = unique(operations.filter((operation) => operation.response.kind === 'model')
    .map((operation) => `import '${relativeImport('data/repositories_impl/feature_repository_impl.dart', `data/models/${toSnakeCase(operation.response.modelBaseName ?? '')}_model.dart`)}';`)).sort();
  const requestBodyImports = unique(operations
    .filter((operation) => operation.requestBody?.bodyModelPath)
    .map((operation) => `import '${relativeImport('data/repositories_impl/feature_repository_impl.dart', operation.requestBody!.bodyModelPath!)}';`)).sort();
  const repositoryParamsImports = operations.filter((operation) => operation.useParamsClass)
    .map((operation) => `import '${relativeImport('data/repositories_impl/feature_repository_impl.dart', `param/${toSnakeCase(operationParamsBaseName(operation))}_param.dart`)}';`);
  const repositoryImports = unique([
    "import '../../../../app/api_network/api_exception.dart';",
    "import '../../../../app/api_network/classes/cresponse.dart';",
    ...entityImports,
    `import '${relativeImport('data/repositories_impl/feature_repository_impl.dart', `domain/repositories/${featureName}_repository.dart`)}';`,
    ...requestBodyImports,
    ...repositoryParamsImports,
    `import '${relativeImport('data/repositories_impl/feature_repository_impl.dart', `data/datasources/${featureName}_api_provider.dart`)}';`,
    ...modelImports,
  ]);
  const repositoryInterfaceImports = unique([
    ...operations.filter((operation) => operation.useParamsClass)
      .map((operation) => `import '${relativeImport(`domain/repositories/${featureName}_repository.dart`, `param/${toSnakeCase(operationParamsBaseName(operation))}_param.dart`)}';`),
    ...operations.filter((operation) => operation.requestBody?.bodyModelPath)
      .map((operation) => `import '${relativeImport(`domain/repositories/${featureName}_repository.dart`, operation.requestBody!.bodyModelPath!)}';`),
    ...operations.filter((operation) => operation.response.kind === 'model')
      .map((operation) => `import '${relativeImport(`domain/repositories/${featureName}_repository.dart`, `domain/entities/${toSnakeCase(operation.response.modelBaseName ?? '')}_entity.dart`)}';`),
  ]).sort();

  const repositoryImplMethods = repositoryImplMembers;
  const repositoryMembersWithCancel = [...repositoryMembers, renderCancelRepositoryMethod()];
  const providerMembersWithCancel = [...providerMembers, renderCancelProviderMethod(featureClassName)];
  const repositoryImplMembersWithCancel = [...repositoryImplMethods, renderCancelRepositoryImplMethod()];

  const bindingFile = renderBinding(featureClassName, featureName, operations, bindingImports, bindingRegistrations);
  const bindingUseCaseImports = bindingFile.imports;
  const bindingUseCaseStatements = bindingFile.statements;

  const apiEndpointsPatch: ApiEndpointsPatch = {
    relativePath: apiEndpointsPath,
    rootClassName: 'ApiEndpoints',
    featureClassName,
    accessorName: toCamelCase(featureName),
    accessorDeclaration: `static const ${featureClassName} ${toCamelCase(featureName)} = ${featureClassName}();`,
    featureConstructor: `const ${featureClassName}();`,
    imports: unique(operations
      .filter((operation) => operation.useParamsClass
        && operation.parameters.some((parameter) => parameter.location === 'path' || parameter.location === 'query'))
      .map((operation) => `import '${relativeImport(apiEndpointsPath, `${featuresRoot}/${featureName}/param/${toSnakeCase(operationParamsBaseName(operation))}_param.dart`)}';`)).sort(),
    members: operations.map((operation) => renderApiEndpointMember(operation, apiEndpointPrefix)),
    legacyMembers: operations.map((operation) => renderLegacyApiEndpointMember(operation, apiEndpointPrefix)),
  };
  const apiRequestKeysPatch: ApiRequestKeysPatch = {
    relativePath: apiRequestKeysPath,
    rootClassName: 'ApiRequestKeys',
    featureClassName,
    accessorName: toCamelCase(featureName),
    accessorDeclaration: `static const ${featureClassName} ${toCamelCase(featureName)} = ${featureClassName}();`,
    featureConstructor: `const ${featureClassName}();`,
    members: operations.map((operation) => renderApiRequestKeyMember(operation, featureName)),
  };

  const files: GeneratedFeatureFile[] = [
    {
      relativePath: apiRequestKeysPath,
      content: renderApiRequestKeysSource(apiRequestKeysPatch),
      strategy: 'apiRequestKeys',
      base: 'workspace',
      apiRequestKeysPatch,
    },
    {
      relativePath: apiEndpointsPath,
      content: '',
      strategy: 'apiEndpoints',
      base: 'workspace',
      apiEndpointsPatch,
    },
    {
      relativePath: `data/datasources/${featureName}_api_provider.dart`,
      content: renderProviderFile(featureClassName, providerImports, providerMembersWithCancel),
      strategy: 'classMembers',
      className: `${featureClassName}ApiProvider`,
      imports: providerImports,
      members: providerMembersWithCancel,
    },
    {
      relativePath: `domain/repositories/${featureName}_repository.dart`,
      content: renderRepositoryFile(featureClassName, repositoryInterfaceImports, repositoryMembersWithCancel),
      strategy: 'classMembers',
      className: `${featureClassName}Repository`,
      imports: repositoryInterfaceImports,
      members: repositoryMembersWithCancel,
    },
    {
      relativePath: `data/repositories_impl/${featureName}_repository_impl.dart`,
      content: renderRepositoryImplFile(featureClassName, featureName, repositoryImports, repositoryImplMembersWithCancel),
      strategy: 'classMembers',
      className: `${featureClassName}RepositoryImpl`,
      imports: repositoryImports,
      members: repositoryImplMembersWithCancel,
    },
    {
      relativePath: `bindings/${featureName}_binding.dart`,
      content: bindingFile.content,
      strategy: 'methodBody',
      className: `${featureClassName}Binding`,
      methodName: 'dependencies',
      imports: bindingUseCaseImports,
      statements: bindingUseCaseStatements,
    },
    ...[...modelFiles.values(), ...entityFiles.values(), ...paramFiles, ...useCaseFiles],
    {
      relativePath: `domain/use_cases/cancel_${featureName}_requests_use_case.dart`,
      content: renderCancelUseCase(featureClassName),
      strategy: 'managed',
    },
    {
      relativePath: `presentation/controllers/${featureName}_controller.dart`,
      content: renderController(featureClassName, operations),
      strategy: 'managed',
    },
    {
      relativePath: `presentation/screen/${toSnakeCase(featureClassName)}_screen.dart`,
      content: renderView(featureClassName),
      strategy: 'managed',
    },
  ];

  return { featureName, files, operationCount: operations.length, warnings };
}

function assertUniqueOperations(operations: OperationInput[], featureName: string): void {
  const names = new Map<string, OperationInput>();
  const paramsNames = new Map<string, OperationInput>();
  const requestKeys = new Map<string, OperationInput>();
  const requestKeyMembers = new Map<string, OperationInput>();
  const endpointNames = new Map<string, OperationInput>();
  for (const operation of operations) {
    if (operation.name === 'cancelPendingRequests') {
      throw new Error('The operationId "cancelPendingRequests" is reserved by the API Provider and Repository cancellation method. Rename this operationId in Swagger.');
    }
    const reservedCancelUseCase = `Cancel${toPascalCase(featureName)}RequestsUseCase`;
    if (operationUseCaseClassName(operation) === reservedCancelUseCase) {
      throw new Error(`The operation "${operation.name}" collides with the generated ${reservedCancelUseCase}. Rename its operationId in Swagger.`);
    }
    const existing = names.get(operation.name);
    if (existing) {
      throw new Error(`The selected APIs generate the same Dart method name "${operation.name}" (${existing.httpMethod.toUpperCase()} ${existing.path} and ${operation.httpMethod.toUpperCase()} ${operation.path}). Give the operations unique operationId values in Swagger before generating.`);
    }
    names.set(operation.name, operation);
    const requestKeyOwner = requestKeys.get(operation.requestKey);
    if (requestKeyOwner) {
      throw new Error(`The selected APIs generate the same CancelableApiRequester key "${operation.requestKey}". Use unique operationId values to avoid request cancellation collisions.`);
    }
    requestKeys.set(operation.requestKey, operation);
    const requestKeyMemberName = buildRequestKeyMemberName(featureName, operation.semanticName);
    const requestKeyMemberOwner = requestKeyMembers.get(requestKeyMemberName);
    if (requestKeyMemberOwner) {
      throw new Error(`The selected APIs generate the same ApiRequestKeys member "${requestKeyMemberName}". Give the operations distinct operationId values.`);
    }
    requestKeyMembers.set(requestKeyMemberName, operation);
    const endpointOwner = endpointNames.get(operation.endpointMemberName);
    if (endpointOwner) {
      throw new Error(`The selected APIs generate the same ApiEndpoints member "${operation.endpointMemberName}" (${endpointOwner.httpMethod.toUpperCase()} ${endpointOwner.path} and ${operation.httpMethod.toUpperCase()} ${operation.path}). Give the operations distinct operationId values.`);
    }
    endpointNames.set(operation.endpointMemberName, operation);
    if (operation.useParamsClass) {
      const paramsName = operationParamsBaseName(operation);
      const previous = paramsNames.get(paramsName);
      if (previous) {
        throw new Error(`The selected APIs generate the same Params class "${paramsName}Params". Rename their operationId values so each operation has a unique Params class.`);
      }
      paramsNames.set(paramsName, operation);
    }
  }
}

/**
 * Prefer the meaningful resource/action suffix from the route over verbose
 * operationIds that repeat controller names and path parameter identifiers.
 * Example: /driver/driver-terminal/{terminalId}/subscription-history
 * becomes subscriptionHistory rather than driverDriverTerminalIdSubscriptionHistory.
 */
function deriveSemanticOperationName(path: string, operationId: string | undefined, featureName: string): string {
  const segments = path.split('/').filter(Boolean);
  const firstParameterIndex = segments.findIndex((segment) => /^\{[^}]+\}$/.test(segment));
  let candidates: string[];

  if (firstParameterIndex >= 0) {
    candidates = segments
      .slice(firstParameterIndex + 1)
      .filter((segment) => !/^\{[^}]+\}$/.test(segment));
  } else {
    candidates = stripLeadingRouteContext(segments, featureName);
  }

  const routeName = toCamelCase(candidates.join('_'));
  if (routeName && routeName !== 'value') return routeName;

  const fallbackWords = splitWords(operationId ?? '');
  const verbs = new Set([
    'get', 'fetch', 'list', 'create', 'add', 'post', 'put', 'patch', 'delete',
    'update', 'revoke', 'cancel', 'send', 'upload', 'download', 'search',
    'find', 'check', 'validate', 'verify', 'accept', 'reject', 'remove',
  ]);
  if (fallbackWords.length > 0 && verbs.has(fallbackWords[0]!)) fallbackWords.shift();

  const featureWords = splitWords(featureName);
  if (startsWithWords(fallbackWords, featureWords)) fallbackWords.splice(0, featureWords.length);

  for (const segment of segments.filter((item) => /^\{[^}]+\}$/.test(item))) {
    removeWordSequence(fallbackWords, splitWords(segment.slice(1, -1)));
  }
  while (fallbackWords[0] === 'by') fallbackWords.shift();
  while (fallbackWords[fallbackWords.length - 1] === 'by') fallbackWords.pop();

  const fallback = toCamelCase(fallbackWords.join('_'));
  return fallback && fallback !== 'value' ? fallback : toCamelCase(featureName);
}

function stripLeadingRouteContext(segments: string[], featureName: string): string[] {
  const result = [...segments];
  const featureWords = splitWords(featureName);
  const structural = /^(?:api|apis|swagger|openapi|v\d+)$/i;

  while (result.length > 0 && structural.test(result[0]!)) result.shift();
  while (result.length > 1) {
    const firstWords = splitWords(result[0]!).map((word) => singularize(word));
    if (firstWords.length === 0) {
      result.shift();
      continue;
    }
    if (featureWords.length > 0 && startsWithWords(firstWords, featureWords)) {
      result.shift();
      continue;
    }
    break;
  }
  if (result.length === 1 && featureWords.length > 0) {
    const remainingWords = splitWords(result[0]!).map((word) => singularize(word));
    if (remainingWords.length > featureWords.length && startsWithWords(remainingWords, featureWords)) {
      result[0] = remainingWords.slice(featureWords.length).join('_');
    }
  }
  return result;
}

/**
 * Remove route/controller and path-parameter noise from response component
 * names while preserving the meaningful schema suffix.
 */
function normalizeResponseModelName(
  preferredName: string,
  semanticName: string,
  path: string,
): string {
  let words = splitWords(preferredName);
  const segments = path.split('/').filter(Boolean);
  const firstParameterIndex = segments.findIndex((segment) => /^\{[^}]+\}$/.test(segment));
  let removedRouteContext = false;

  if (firstParameterIndex >= 0) {
    const routePrefixWords = segments
      .slice(0, firstParameterIndex)
      .flatMap((segment) => splitWords(segment));
    if (startsWithWords(words, routePrefixWords)) {
      words = words.slice(routePrefixWords.length);
      removedRouteContext = routePrefixWords.length > 0;
    }

    const parameterWordGroups = segments
      .filter((segment) => /^\{[^}]+\}$/.test(segment))
      .map((segment) => splitWords(segment.slice(1, -1)));
    for (const parameterWords of parameterWordGroups) {
      const beforeRemoval = words.length;
      removeWordSequence(words, parameterWords);
      if (words.length !== beforeRemoval) removedRouteContext = true;

      // When a route prefix already consumed the first word of a parameter
      // (e.g. route `driver-terminal/{terminalId}`), remove the remaining `id`.
      let overlap = 0;
      for (let size = Math.min(routePrefixWords.length, parameterWords.length); size > 0; size -= 1) {
        if (routePrefixWords.slice(-size).every((word, index) => word === parameterWords[index])) {
          overlap = size;
          break;
        }
      }
      const remainder = parameterWords.slice(overlap);
      if (remainder.length > 0 && startsWithWords(words, remainder)) {
        words = words.slice(remainder.length);
        removedRouteContext = true;
      }
    }
  }

  const verbs = new Set(['get', 'fetch', 'list', 'create', 'add', 'post', 'put', 'patch', 'delete', 'update', 'revoke', 'cancel']);
  if (words.length > 1 && verbs.has(words[0]!)) words.shift();

  const noisySuffixes = removedRouteContext
    ? [['api', 'result'], ['response'], ['result'], ['dto'], ['model']]
    : [];
  for (const suffix of noisySuffixes) {
    if (endsWithWords(words, suffix)) words = words.slice(0, -suffix.length);
  }

  const normalized = toPascalCase(words.join('_'));
  return normalized && normalized !== 'Generated' ? normalized : toPascalCase(semanticName);
}

function startsWithWords(words: string[], prefix: string[]): boolean {
  return prefix.length > 0 && prefix.length <= words.length
    && prefix.every((word, index) => words[index] === word);
}

function endsWithWords(words: string[], suffix: string[]): boolean {
  return suffix.length > 0 && suffix.length <= words.length
    && suffix.every((word, index) => words[words.length - suffix.length + index] === word);
}

function removeWordSequence(words: string[], sequence: string[]): void {
  if (sequence.length === 0) return;
  for (let index = 0; index <= words.length - sequence.length; index += 1) {
    if (sequence.every((word, offset) => words[index + offset] === word)) {
      words.splice(index, sequence.length);
      return;
    }
  }
}

function disambiguateSemanticNames(operations: OperationInput[], featureName: string): void {
  const groups = new Map<string, OperationInput[]>();
  for (const operation of operations) {
    const group = groups.get(operation.semanticName) ?? [];
    group.push(operation);
    groups.set(operation.semanticName, group);
  }

  for (const [baseName, group] of groups) {
    if (group.length < 2) continue;
    const used = new Set<string>();
    for (const operation of group) {
      const scope = deriveRouteScope(operation.path, featureName);
      const scopedName = scope ? `${scope}${toPascalCase(baseName)}` : `${operation.httpMethod}${toPascalCase(baseName)}`;
      let candidate = toCamelCase(scopedName);
      if (used.has(candidate)) candidate = toCamelCase(`${operation.httpMethod}_${baseName}`);
      if (used.has(candidate)) candidate = toCamelCase(`${operation.name}_${operation.httpMethod}`);
      operation.semanticName = candidate;
      operation.endpointMemberName = candidate;
      operation.className = toPascalCase(candidate);
      operation.paramsBaseName = operation.className;
      used.add(candidate);
    }
  }
}

function deriveRouteScope(path: string, featureName: string): string {
  const segments = path.split('/').filter(Boolean);
  const firstParameterIndex = segments.findIndex((segment) => /^\{[^}]+\}$/.test(segment));
  const prefix = firstParameterIndex >= 0 ? segments.slice(0, firstParameterIndex) : segments.slice(0, -1);
  const stripped = stripLeadingRouteContext(prefix, featureName);
  const last = stripped[stripped.length - 1];
  return last ? toCamelCase(last) : '';
}

function deriveDomainClassName(
  path: string,
  operationName: string,
  featureName: string,
  semanticName: string,
): string {
  const segments = path.split('/').filter(Boolean);
  const firstParameterIndex = segments.findIndex((segment) => /^\{[^}]+\}$/.test(segment));
  const hasRouteSuffix = firstParameterIndex >= 0
    && segments.slice(firstParameterIndex + 1).some((segment) => !/^\{[^}]+\}$/.test(segment));
  const actionOnlyNames = new Set([
    'create', 'add', 'post', 'put', 'patch', 'delete', 'update', 'revoke',
    'cancel', 'activate', 'deactivate', 'close', 'open', 'remove', 'upload',
    'download', 'accept', 'reject', 'verify', 'validate', 'check',
  ]);

  if (hasRouteSuffix && !actionOnlyNames.has(semanticName.toLowerCase())) {
    return toPascalCase(semanticName);
  }
  if (actionOnlyNames.has(semanticName.toLowerCase())) {
    return buildParamsBaseName(featureName, operationName);
  }

  const words = splitWords(operationName);
  const verbs = new Set([
    'get', 'fetch', 'list', 'create', 'add', 'post', 'put', 'patch', 'delete',
    'update', 'revoke', 'cancel', 'send', 'upload', 'download', 'search',
    'find', 'check', 'validate', 'verify', 'accept', 'reject', 'remove',
  ]);
  if (words.length > 1 && verbs.has(words[0]!)) words.shift();
  for (const segment of segments.filter((item) => /^\{[^}]+\}$/.test(item))) {
    removeWordSequence(words, splitWords(segment.slice(1, -1)));
  }
  while (words[words.length - 1] === 'by') words.pop();
  const normalized = toPascalCase(words.join('_'));
  return normalized && normalized !== 'Generated' ? normalized : buildParamsBaseName(featureName, operationName);
}

function normalizeParameterNames(parameters: OperationParameter[]): OperationParameter[] {
  const counts = new Map<string, number>();
  for (const parameter of parameters) counts.set(parameter.dartName, (counts.get(parameter.dartName) ?? 0) + 1);
  const used = new Set<string>();
  return parameters.map((parameter) => {
    let name = parameter.dartName;
    if ((counts.get(name) ?? 0) > 1 && parameter.location !== 'body') {
      name = `${toCamelCase(parameter.location)}${toPascalCase(parameter.dartName)}`;
    }
    if (used.has(name)) {
      let suffix = 2;
      while (used.has(`${name}${suffix}`)) suffix += 1;
      name = `${name}${suffix}`;
    }
    used.add(name);
    return { ...parameter, dartName: name };
  });
}

function buildOperation(
  document: OpenApiDocument,
  summary: OpenApiOperationSummary,
  featureName: string,
  modelSuffix: string,
  entitySuffix: string,
  warnings: string[],
  modelNameRegistry: Map<string, string>,
  responseEnvelopeIgnoreFields: string[],
): OperationInput {
  const paths = isRecord(document.paths) ? document.paths : {};
  const pathItem = isRecord(paths[summary.path]) ? paths[summary.path] as JsonRecord : {};
  const operation = isRecord(pathItem[summary.method.toLowerCase()])
    ? pathItem[summary.method.toLowerCase()] as JsonRecord
    : {};
  const httpMethod = summary.method.toLowerCase();
  if (!['get', 'post', 'put', 'patch', 'delete'].includes(httpMethod)) {
    throw new Error(`HTTP method ${summary.method} is not supported by the current API Provider template. Select GET, POST, PUT, PATCH, or DELETE endpoints.`);
  }

  const name = toCamelCase(summary.operationId || `${summary.method}_${summary.path.replace(/[{}]/g, '')}`);
  const semanticName = deriveSemanticOperationName(summary.path, summary.operationId, featureName);
  const className = deriveDomainClassName(summary.path, name, featureName, semanticName);
  const resolvedParameters = [
    ...asRecordArray(pathItem.parameters),
    ...asRecordArray(operation.parameters),
  ].map((raw) => {
    const parameter = resolveParameter(document, raw);
    if (!parameter && typeof raw.$ref === 'string') {
      warnings.push(`${summary.method} ${summary.path}: parameter reference "${raw.$ref}" could not be resolved; it was omitted.`);
    }
    return parameter;
  }).filter((item): item is OperationParameter => Boolean(item));

  for (const parameter of resolvedParameters) {
    if (!['path', 'query', 'header', 'body'].includes(parameter.location)) {
      warnings.push(`${summary.method} ${summary.path}: parameter "${parameter.name}" in "${parameter.location}" is not generated and was omitted.`);
    }
    if (['path', 'header'].includes(parameter.location)
      && isRecord(parameter.schema)
      && ['array', 'object'].includes(schemaType(parameter.schema) ?? '')) {
      warnings.push(`${summary.method} ${summary.path}: complex ${parameter.location} parameter "${parameter.name}" uses simple serialization; verify its OpenAPI style/explode rules.`);
    }
    if (parameter.location === 'query' && isRecord(parameter.schema) && schemaType(parameter.schema) === 'object'
      && !(parameter.style === 'deepObject' || (parameter.style === 'form' && (parameter.explode === true || parameter.explode === false)))) {
      warnings.push(`${summary.method} ${summary.path}: query object parameter "${parameter.name}" uses unsupported style "${parameter.style}"; generated serialization may need manual adjustment.`);
    }
    if (parameter.location === 'query' && isRecord(parameter.schema) && schemaType(parameter.schema) === 'array'
      && !['form', 'spaceDelimited', 'pipeDelimited'].includes(parameter.style ?? 'form')) {
      warnings.push(`${summary.method} ${summary.path}: query array parameter "${parameter.name}" uses unsupported style "${parameter.style}"; generated serialization may need manual adjustment.`);
    }
    if (parameter.location === 'query' && isRecord(parameter.schema) && schemaType(parameter.schema) === 'array'
      && isRecord(parameter.schema.items) && schemaType(parameter.schema.items) === 'object') {
      warnings.push(`${summary.method} ${summary.path}: query array parameter "${parameter.name}" contains objects; verify item serialization.`);
    }
    if (isRecord(parameter.schema) && (Array.isArray(parameter.schema.oneOf) || Array.isArray(parameter.schema.anyOf))) {
      warnings.push(`${summary.method} ${summary.path}: parameter "${parameter.name}" uses oneOf/anyOf and is exposed as dynamic.`);
    }
    collectSchemaWarnings(document, parameter.schema, `${summary.method} ${summary.path} parameter "${parameter.name}"`, warnings);
  }

  const requestBodyParameters = extractRequestBodyParameters(document, operation, resolvedParameters, warnings, summary);
  const queryPathHeaderParameters = dedupeParameters(resolvedParameters);
  const allInputs = normalizeParameterNames([
    ...queryPathHeaderParameters,
    ...requestBodyParameters,
  ]);
  const normalizedRequestBody = allInputs.find((parameter) => parameter.location === 'body');
  const pathParameters = allInputs.filter((parameter) => parameter.location === 'path');
  const declaredPathNames = new Set(pathParameters.map((parameter) => parameter.name));
  const pathPlaceholders = [...summary.path.matchAll(/\{([^}]+)\}/g)].map((match) => match[1]!);
  const missingPathParameters = pathPlaceholders.filter((name) => !declaredPathNames.has(name));
  if (missingPathParameters.length > 0) {
    throw new Error(`${summary.method} ${summary.path} declares path placeholder(s) without matching parameters: ${missingPathParameters.join(', ')}.`);
  }

  for (const bodyParameter of allInputs.filter((parameter) => parameter.location === 'body' || parameter.location === 'bodyField')) {
    if (bodyParameter.schema) collectSchemaWarnings(document, bodyParameter.schema, `${summary.method} ${summary.path} request body`, warnings);
  }
  const responseSchema = extractResponseSchema(document, operation, warnings, summary);
  const responseWarningSchema = responsePayloadSchema(document, responseSchema, responseEnvelopeIgnoreFields);
  if (responseWarningSchema) {
    collectSchemaWarnings(document, responseWarningSchema, `${summary.method} ${summary.path} response`, warnings);
  }
  const response = buildResponse(
    document,
    responseSchema,
    className,
    featureName,
    modelSuffix,
    entitySuffix,
    warnings,
    summary,
    modelNameRegistry,
    responseEnvelopeIgnoreFields,
  );

  const hasOperationSecurity = Array.isArray(operation.security);
  const hasGlobalSecurity = Array.isArray(document.security);
  const operationSecurity = hasOperationSecurity
    ? operation.security as unknown[]
    : hasGlobalSecurity
      ? document.security as unknown[]
      : undefined;
  const paramsBaseName = className;
  return {
    name,
    semanticName,
    className,
    dartName: name,
    path: summary.path,
    httpMethod,
    // Keep the underlying CancelableApiRequester key stable; only its grouped
    // Dart getter name is normalized from the semantic route name.
    requestKey: buildRequestKey(featureName, name),
    paramsBaseName,
    ...(operationSecurity && operationSecurity.length === 0 ? { needToken: false } : {}),
    parameters: allInputs,
    ...(normalizedRequestBody ? { requestBody: normalizedRequestBody } : {}),
    response,
    // Keep a single input as its native Dart type. Create a Params class only
    // when an operation has two or more independent inputs.
    useParamsClass: allInputs.length > 1,
    endpointMemberName: toCamelCase(semanticName),
  };
}

function resolveParameter(document: OpenApiDocument, raw: JsonRecord): OperationParameter | undefined {
  const parameter = typeof raw.$ref === 'string'
    ? resolveLocalReference(document, raw.$ref)
    : raw;
  if (!isRecord(parameter) || typeof parameter.name !== 'string') return undefined;
  const parameterContent = isRecord(parameter.content) ? parameter.content : {};
  const contentType = Object.keys(parameterContent).find((key) => key.toLowerCase().includes('json')) ?? Object.keys(parameterContent)[0];
  const content = contentType ? parameterContent[contentType] : undefined;
  const schema = isRecord(parameter.schema)
    ? parameter.schema
    : isRecord(content) && isRecord(content.schema)
      ? content.schema
      : parameter;
  const location = typeof parameter.in === 'string' ? parameter.in : 'query';
  const required = parameter.required === true || location === 'path';
  const dartName = toCamelCase(parameter.name);
  const resolvedSchema = resolveSchemaDeep(document, schema);
  const baseDartType = openApiDartType(resolvedSchema, document);
  const defaultValueValue = required ? undefined : (parameter.default !== undefined ? parameter.default : (isRecord(schema) ? schema.default : undefined));
  const defaultValue = defaultValueValue !== undefined ? dartLiteral(defaultValueValue, baseDartType) : undefined;
  const style = typeof parameter.style === 'string' ? parameter.style : (location === 'query' ? 'form' : 'simple');
  const explode = typeof parameter.explode === 'boolean' ? parameter.explode : style === 'form';
  const parameterNullable = isRecord(resolvedSchema) && isSchemaNullable(resolvedSchema);
  const dartType = parameterNullable || (!required && defaultValue === undefined)
    ? nullableType(baseDartType, resolvedSchema)
    : baseDartType;
  return {
    name: parameter.name,
    dartName,
    location,
    dartType,
    required,
    ...(defaultValue !== undefined ? { defaultValue } : {}),
    schema: resolvedSchema,
    style,
    explode,
  };
}

function extractRequestBodyParameters(
  document: OpenApiDocument,
  operation: JsonRecord,
  parameters: OperationParameter[],
  warnings: string[],
  summary: OpenApiOperationSummary,
): OperationParameter[] {
  const swaggerBody = parameters.find((parameter) => parameter.location === 'body');
  if (swaggerBody) {
    const consumes = Array.isArray(operation.consumes)
      ? operation.consumes.find((item): item is string => typeof item === 'string')
      : Array.isArray(document.consumes)
        ? document.consumes.find((item): item is string => typeof item === 'string')
        : undefined;
    return createRequestBodyParameters(document, swaggerBody.schema, swaggerBody.required, consumes, warnings, summary);
  }

  if (!isRecord(operation.requestBody)) return [];
  const requestBody = typeof operation.requestBody.$ref === 'string'
    ? resolveLocalReference(document, operation.requestBody.$ref)
    : operation.requestBody;
  if (!isRecord(requestBody)) {
    warnings.push(`${summary.method} ${summary.path}: request body reference could not be resolved; generated an untyped body parameter.`);
    return createRequestBodyParameters(document, undefined, true, undefined, warnings, summary);
  }

  const content = isRecord(requestBody.content) ? requestBody.content : {};
  const mediaType = Object.keys(content).find((key) => key.toLowerCase().includes('json')) ?? Object.keys(content)[0];
  const media = mediaType ? content[mediaType] : undefined;
  const schema = isRecord(media) && isRecord(media.schema) ? media.schema : undefined;
  if (!schema) {
    warnings.push(`${summary.method} ${summary.path}: request body has no supported schema; generated an untyped body parameter.`);
  }
  return createRequestBodyParameters(
    document,
    schema,
    requestBody.required !== false,
    mediaType,
    warnings,
    summary,
  );
}

function createRequestBodyParameters(
  document: OpenApiDocument,
  schema: unknown,
  requestBodyRequired: boolean,
  contentType: string | undefined,
  warnings: string[],
  summary: OpenApiOperationSummary,
): OperationParameter[] {
  if (contentType && !contentType.toLowerCase().includes('json')) {
    warnings.push(`${summary.method} ${summary.path}: request content type "${contentType}" is not JSON; generated body serialization may need manual adjustment.`);
  }

  const resolved = resolveSchemaDeep(document, schema);
  if (isRecord(schema) && typeof schema.$ref === 'string' && isRecord(resolved) && resolved.$ref === schema.$ref) {
    warnings.push(`${summary.method} ${summary.path}: request body schema reference "${schema.$ref}" could not be resolved locally.`);
  }

  if (isRecord(resolved) && schemaType(resolved) === 'object' && hasSchemaProperties(resolved)) {
    const properties = isRecord(resolved.properties) ? resolved.properties : {};
    const requiredFields = new Set(
      Array.isArray(resolved.required)
        ? resolved.required.filter((value): value is string => typeof value === 'string')
        : [],
    );
    return Object.entries(properties).map(([jsonKey, propertySchema]) => {
      const property = resolveSchemaDeep(document, propertySchema);
      const propertyRequired = requestBodyRequired && requiredFields.has(jsonKey);
      const propertyNullable = isRecord(property) && isSchemaNullable(property);
      const baseType = requestBodyFieldDartType(property, document);
      const dartType = propertyRequired && !propertyNullable ? baseType : nullableType(baseType, property);
      return {
        name: jsonKey,
        dartName: toCamelCase(jsonKey),
        location: 'bodyField',
        dartType,
        required: propertyRequired,
        schema: property,
        contentType,
      };
    });
  }

  if (isRecord(resolved) && (Array.isArray(resolved.oneOf) || Array.isArray(resolved.anyOf) || schemaType(resolved) === 'union')) {
    warnings.push(`${summary.method} ${summary.path}: request body uses a union/oneOf/anyOf schema and is exposed as dynamic.`);
  }

  const bodyNullable = isRecord(resolved) && isSchemaNullable(resolved);
  const baseType = schema ? requestBodyFieldDartType(resolved, document) : 'Map<String, dynamic>';
  return [{
    name: 'body',
    dartName: 'body',
    location: 'body',
    dartType: requestBodyRequired && !bodyNullable ? baseType : nullableType(baseType, resolved),
    required: requestBodyRequired,
    schema: resolved,
    contentType,
  }];
}

function requestBodyFieldDartType(schema: unknown, document: OpenApiDocument): string {
  const resolved = resolveSchemaDeep(document, schema);
  if (!isRecord(resolved)) return 'dynamic';
  const type = schemaType(resolved);
  if (type === 'array') {
    const itemSchema = resolveSchemaDeep(document, resolved.items);
    const itemType = requestBodyFieldDartType(itemSchema, document);
    const nullableItem = isRecord(itemSchema) && isSchemaNullable(itemSchema) && itemType !== 'dynamic' ? '?' : '';
    return `List<${itemType}${nullableItem}>`;
  }
  if (type === 'object') {
    if (!hasSchemaProperties(resolved) && isRecord(resolved.additionalProperties)) {
      const valueSchema = resolveSchemaDeep(document, resolved.additionalProperties);
      const valueType = requestBodyFieldDartType(valueSchema, document);
      const nullableValue = isRecord(valueSchema) && isSchemaNullable(valueSchema) && valueType !== 'dynamic' ? '?' : '';
      return `Map<String, ${valueType}${nullableValue}>`;
    }
    return 'Map<String, dynamic>';
  }
  return openApiDartType(resolved, document);
}

function extractResponseSchema(
  document: OpenApiDocument,
  operation: JsonRecord,
  warnings: string[],
  summary: OpenApiOperationSummary,
): unknown {
  const responses = isRecord(operation.responses) ? operation.responses : {};
  const keys = Object.keys(responses);
  const successful = keys
    .filter((key) => /^2(?:\d\d|XX)$/i.test(key))
    .sort((left, right) => {
      if (left.toUpperCase() === '2XX') return 1;
      if (right.toUpperCase() === '2XX') return -1;
      return Number(left) - Number(right);
    });
  // Error responses are deliberately excluded: a 400 schema must never become the success return type.
  if (successful.length > 1) {
    warnings.push(`${summary.method} ${summary.path}: multiple successful response codes are documented (${successful.join(', ')}); the first successful response with a schema is used.`);
  }
  const candidates = successful.length > 0 ? successful : (keys.includes('default') ? ['default'] : []);
  if (successful.length === 0 && candidates.includes('default')) {
    warnings.push(`${summary.method} ${summary.path}: no explicit 2xx response is documented; the default response schema is being used as a best-effort return type.`);
  }

  for (const status of candidates) {
    let response = responses[status];
    if (isRecord(response) && typeof response.$ref === 'string') {
      const reference = response.$ref;
      response = resolveLocalReference(document, reference);
      if (!isRecord(response)) {
        warnings.push(`${summary.method} ${summary.path}: response reference "${reference}" could not be resolved locally.`);
        continue;
      }
    }
    if (!isRecord(response)) continue;

    if (document.swagger === '2.0') {
      if (isRecord(response.schema)) return response.schema;
      continue;
    }

    const content = isRecord(response.content) ? response.content : {};
    const mediaType = Object.keys(content).find((key) => key.toLowerCase().includes('json')) ?? Object.keys(content)[0];
    const media = mediaType ? content[mediaType] : undefined;
    if (isRecord(media) && isRecord(media.schema)) return media.schema;
    if (Object.keys(content).length > 0 && !warnings.some((warning) => warning.startsWith(`${summary.method} ${summary.path}: response content`))) {
      warnings.push(`${summary.method} ${summary.path}: response content is not a supported schema; checking other successful responses.`);
    }
  }
  return undefined;
}

function collectSchemaWarnings(
  document: OpenApiDocument,
  schema: unknown,
  context: string,
  warnings: string[],
): void {
  const visitedObjects = new Set<object>();
  const visitedRefs = new Set<string>();
  const add = (message: string): void => {
    if (!warnings.includes(message)) warnings.push(message);
  };

  const visit = (value: unknown, path: string, depth: number): void => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}[${index}]`, depth + 1));
      return;
    }
    if (!isRecord(value) || visitedObjects.has(value)) return;
    visitedObjects.add(value);

    if (typeof value.$ref === 'string') {
      const reference = value.$ref;
      if (!reference.startsWith('#/')) {
        add(`${context}: external schema reference "${reference}" at ${path} is not resolved; affected fields may become dynamic.`);
      } else if (!visitedRefs.has(reference)) {
        visitedRefs.add(reference);
        const resolved = resolveLocalReference(document, reference);
        if (!resolved) add(`${context}: local schema reference "${reference}" at ${path} could not be resolved.`);
        else visit(resolved, path, depth + 1);
      }
    }

    if ((Array.isArray(value.oneOf) || Array.isArray(value.anyOf)) && depth > 0) {
      add(`${context}: nested oneOf/anyOf schema at ${path} is represented as dynamic.`);
    }
    if (Array.isArray(value.type) && value.type.filter((item) => item !== 'null' && typeof item === 'string').length > 1) {
      add(`${context}: multi-type JSON Schema union at ${path} is represented as dynamic.`);
    }
    if (hasSchemaProperties(value) && value.additionalProperties !== undefined && value.additionalProperties !== false) {
      add(`${context}: additionalProperties alongside declared properties at ${path} is not emitted as a separate map field.`);
    }
    if (isRecord(value.patternProperties)) {
      add(`${context}: patternProperties at ${path} is not represented in generated Dart types.`);
    }
    if (value.not !== undefined) {
      add(`${context}: JSON Schema not constraint at ${path} is not represented in generated Dart types.`);
    }
    if (isRecord(value.discriminator)) {
      add(`${context}: discriminator at ${path} is not used to generate polymorphic Dart classes.`);
    }
    if (value.format === 'binary' || value.type === 'file') {
      add(`${context}: binary/file schema at ${path} requires manual Dio FormData handling.`);
    }

    if (isRecord(value.properties)) {
      for (const [name, property] of Object.entries(value.properties)) visit(property, `${path}.${name}`, depth + 1);
    }
    if (value.items !== undefined) visit(value.items, `${path}[]`, depth + 1);
    if (value.additionalProperties !== undefined && value.additionalProperties !== true && value.additionalProperties !== false) {
      visit(value.additionalProperties, `${path}.*`, depth + 1);
    }
    for (const key of ['allOf', 'oneOf', 'anyOf'] as const) {
      if (Array.isArray(value[key])) visit(value[key], `${path}.${key}`, depth + 1);
    }
  };

  visit(schema, '$', 0);
}

function responsePayloadSchema(
  document: OpenApiDocument,
  schema: unknown,
  ignoredFields: string[],
): unknown {
  const resolved = resolveOpenApiSchema(document, schema) ?? resolveSchemaDeep(document, schema);
  if (!isRecord(resolved) || !isRecord(resolved.properties)) return schema;
  const properties = resolved.properties;
  if (isRecord(properties.data)) return properties.data;

  const ignored = new Set(ignoredFields);
  const filteredEntries = Object.entries(properties).filter(([name]) => !ignored.has(name));
  if (filteredEntries.length === Object.keys(properties).length || filteredEntries.length === 0) return schema;

  const required = Array.isArray(resolved.required)
    ? resolved.required.filter((name): name is string => typeof name === 'string' && !ignored.has(name))
    : undefined;
  return {
    ...resolved,
    properties: Object.fromEntries(filteredEntries),
    ...(required ? { required } : {}),
  };
}

function buildResponse(
  document: OpenApiDocument,
  schema: unknown,
  operationName: string,
  featureName: string,
  modelSuffix: string,
  entitySuffix: string,
  warnings: string[],
  summary: OpenApiOperationSummary,
  modelNameRegistry: Map<string, string>,
  responseEnvelopeIgnoreFields: string[],
): OperationResponse {
  if (!schema) return { kind: 'void', nullable: false };

  const outerSchema = resolveOpenApiSchema(document, schema) ?? resolveSchemaDeep(document, schema);
  let payloadSchemaInput: unknown = responsePayloadSchema(document, schema, responseEnvelopeIgnoreFields) ?? schema;
  let resolved = resolveOpenApiSchema(document, payloadSchemaInput) ?? resolveSchemaDeep(document, payloadSchemaInput);
  let nullableFromEnvelope = isRecord(outerSchema) && isSchemaNullable(outerSchema);

  // CResponse.innerDataValue unwraps a top-level `data` key. Generate against that exact payload schema.
  const outerRecord = isRecord(outerSchema) ? outerSchema : undefined;
  const outerProperties = outerRecord && isRecord(outerRecord.properties) ? outerRecord.properties : undefined;
  if (outerRecord && outerProperties && hasSchemaProperties(outerRecord) && isRecord(outerProperties.data)) {
    payloadSchemaInput = outerProperties.data;
    resolved = resolveOpenApiSchema(document, payloadSchemaInput) ?? resolveSchemaDeep(document, payloadSchemaInput);
    const dataIsRequired = Array.isArray(outerRecord.required) && outerRecord.required.includes('data');
    if (!dataIsRequired) {
      nullableFromEnvelope = true;
      warnings.push(`${summary.method} ${summary.path}: response envelope contains an optional top-level data field; the generated return type is nullable and checks the extracted inner data for null.`);
    }
    if (isRecord(resolved) && isSchemaNullable(resolved)) nullableFromEnvelope = true;
  }

  if (!isRecord(resolved)) {
    warnings.push(`${summary.method} ${summary.path}: response schema could not be resolved; generated a dynamic response.`);
    return { kind: 'primitive', primitiveType: 'dynamic', innerDataGetter: 'innerDataValue', nullable: nullableFromEnvelope };
  }

  const type = schemaType(resolved);
  const nullable = nullableFromEnvelope || isSchemaNullable(resolved);
  if (Array.isArray(resolved.oneOf) || Array.isArray(resolved.anyOf)) {
    warnings.push(`${summary.method} ${summary.path}: response uses oneOf/anyOf; generated it as dynamic and requires manual review.`);
    return { kind: 'primitive', primitiveType: 'dynamic', innerDataGetter: 'innerDataValue', nullable };
  }
  if (type === 'union') {
    warnings.push(`${summary.method} ${summary.path}: response type is a multi-type JSON Schema union; it is exposed as dynamic.`);
    return { kind: 'primitive', primitiveType: 'dynamic', innerDataGetter: 'innerDataValue', nullable };
  }
  if (type === 'object' && !hasSchemaProperties(resolved) && resolved.additionalProperties !== undefined) {
    const valueSchema = isRecord(resolved.additionalProperties) ? resolveSchemaDeep(document, resolved.additionalProperties) : undefined;
    const rawValueType = valueSchema ? openApiDartType(valueSchema, document) : 'dynamic';
    const supportedValueType = ['String', 'int', 'double', 'bool', 'dynamic'].includes(rawValueType);
    if (!supportedValueType) {
      warnings.push(`${summary.method} ${summary.path}: map response values use ${rawValueType}; values are exposed as dynamic.`);
    }
    return {
      kind: 'map',
      mapValueType: supportedValueType ? rawValueType : 'dynamic',
      mapValueNullable: isRecord(valueSchema) ? isSchemaNullable(valueSchema) : true,
      nullable,
    };
  }
  if (['string', 'integer', 'number', 'boolean'].includes(type ?? '')) {
    const primitiveType = openApiDartType(resolved, document) as PrimitiveDartType;
    const getter: Record<string, OperationResponse['innerDataGetter']> = {
      String: 'innerDataString',
      int: 'innerDataInt',
      double: 'innerDataDouble',
      bool: 'innerDataBool',
    };
    return {
      kind: 'primitive',
      primitiveType,
      innerDataGetter: getter[primitiveType] ?? 'innerDataValue',
      nullable,
    };
  }

  const rawPreferredName = rootComponentName(payloadSchemaInput)
    ?? (typeof resolved.title === 'string' ? toPascalCase(resolved.title) : operationName);
  const preferredName = normalizeResponseModelName(rawPreferredName, operationName, summary.path);
  const modelBaseName = reserveModelName(preferredName, payloadSchemaInput, modelNameRegistry, warnings, summary);
  const parsedSchema = parseOpenApiResponseSchema(document, payloadSchemaInput, modelBaseName);
  if (!parsedSchema) {
    warnings.push(`${summary.method} ${summary.path}: response schema is not a supported object/array; generated a dynamic response.`);
    return { kind: 'primitive', primitiveType: 'dynamic', innerDataGetter: 'innerDataValue', nullable };
  }

  return {
    kind: 'model',
    modelBaseName,
    modelClassName: `${modelBaseName}${modelSuffix}`,
    entityClassName: `${modelBaseName}${entitySuffix}`,
    parsedSchema,
    nullable,
  };
}

function openApiDartType(schema: unknown, document?: OpenApiDocument): string {
  const resolved = document ? resolveSchemaDeep(document, schema) : schema;
  if (!isRecord(resolved)) return 'dynamic';
  switch (schemaType(resolved)) {
    case 'string': return 'String';
    case 'integer': return 'int';
    case 'number': return 'double';
    case 'boolean': return 'bool';
    case 'array': {
      const itemSchema = document ? resolveSchemaDeep(document, resolved.items) : resolved.items;
      const itemType = openApiDartType(itemSchema, document);
      const nullableItem = isRecord(itemSchema) && isSchemaNullable(itemSchema) && itemType !== 'dynamic' ? '?' : '';
      return `List<${itemType}${nullableItem}>`;
    }
    case 'object': {
      if (!hasSchemaProperties(resolved) && isRecord(resolved.additionalProperties)) {
        const valueSchema = document ? resolveSchemaDeep(document, resolved.additionalProperties) : resolved.additionalProperties;
        const valueType = openApiDartType(valueSchema, document);
        const nullableValue = isRecord(valueSchema) && isSchemaNullable(valueSchema) && valueType !== 'dynamic' ? '?' : '';
        return `Map<String, ${valueType}${nullableValue}>`;
      }
      return 'Map<String, dynamic>';
    }
    default: return 'dynamic';
  }
}

function renderProviderMethod(operation: OperationInput, featureName: string): string {
  const params = operation.parameters;
  const paramsClassName = `${operationParamsBaseName(operation)}Params`;
  const signature = params.length === 0
    ? `  Future<CResponse> ${operation.dartName}()`
    : operation.useParamsClass
      ? `  Future<CResponse> ${operation.dartName}({\n    required ${paramsClassName} param,\n  })`
      : `  Future<CResponse> ${operation.dartName}({\n${params.map((parameter) => `    ${parameter.required ? 'required ' : ''}${parameter.dartType} ${parameter.dartName}${parameter.defaultValue !== undefined ? ` = ${parameter.defaultValue}` : ''},`).join('\n')}\n  })`;

  const endpointParameters = params.filter((parameter) => parameter.location === 'path' || parameter.location === 'query');
  const endpointAccess = `ApiEndpoints.${toCamelCase(featureName)}.${operation.endpointMemberName}`;
  const endpointArguments = operation.useParamsClass
    ? 'params: param'
    : endpointParameters.map((parameter) => `${parameter.dartName}: ${parameter.dartName}`).join(', ');
  const urlPath = endpointParameters.length > 0
    ? `${endpointAccess}(\n          ${endpointArguments},\n        )`
    : endpointAccess;

  const bodyFields = params.filter((parameter) => parameter.location === 'bodyField');
  const rawBody = params.find((parameter) => parameter.location === 'body');
  const headers = params.filter((parameter) => parameter.location === 'header');
  const configArgs = [
    `        method: Method.${operationMethod(operation)},`,
    `        urlPath: ${urlPath},`,
    ...(headers.length > 0 ? [`        headers: { ${headers.map((parameter) => {
      const value = operationParameterExpression(operation, parameter);
      return `${parameter.required ? '' : `if (${value} != null) `}'${escapeDart(parameter.name)}': ${headerParameterValueExpression(parameter, value)},`;
    }).join(' ')} },`] : []),
  ];
  const requestBodyArgument = bodyFields.length > 0
    ? `\n      body: <String, Object?>{\n${bodyFields.map((parameter) => renderBodyFieldEntry(operation, parameter)).join('\n')}\n      },`
    : rawBody
      ? `\n      body: ${operationParameterExpression(operation, rawBody)},`
      : '';
  const requestOptions = operation.needToken === false ? '\n      needToken: false,' : '';
  return `${signature} async {\n    return _requester.request(\n      key: ApiRequestKeys.${toCamelCase(featureName)}.${buildRequestKeyMemberName(featureName, operation.semanticName)},\n      dioConfig: DioConfig(\n${configArgs.join('\n')}\n      ),${requestBodyArgument}${requestOptions}\n    );\n  }`;
}

function renderBodyFieldEntry(operation: OperationInput, parameter: OperationParameter): string {
  const value = operationParameterExpression(operation, parameter);
  const guard = parameter.required || parameter.defaultValue !== undefined ? '' : `if (${value} != null) `;
  return `        ${guard}'${escapeDart(parameter.name)}': ${value},`;
}

function operationParameterExpression(operation: OperationInput, parameter: OperationParameter): string {
  return operation.useParamsClass ? `param.${parameter.dartName}` : parameter.dartName;
}

function renderApiEndpointMember(operation: OperationInput, prefix: string): string {
  const params = operation.parameters.filter((parameter) => parameter.location === 'path' || parameter.location === 'query');
  const pathParams = params.filter((parameter) => parameter.location === 'path');
  const queryParams = params.filter((parameter) => parameter.location === 'query');
  const rawPath = `${normalizeEndpointPrefix(prefix)}${operation.path.startsWith('/') ? operation.path : `/${operation.path}`}`;
  let dartPath = escapeEndpointPath(rawPath);
  const parameterExpression = (parameter: OperationParameter): string =>
    operation.useParamsClass ? `params.${parameter.dartName}` : parameter.dartName;

  for (const parameter of pathParams) {
    const placeholder = `{${parameter.name}}`;
    const value = parameterExpression(parameter);
    const interpolation = parameter.dartType.replace(/\?$/, '').startsWith('List<')
      ? `\${${value}.map((item) => item.toString()).join(',')}`
      : `\${${value}}`;
    dartPath = dartPath.replaceAll(escapeEndpointPath(placeholder), interpolation);
  }

  if (params.length === 0) {
    return `String get ${operation.endpointMemberName} => '${dartPath}';`;
  }

  let signature: string;
  if (operation.useParamsClass) {
    const paramsClassName = `${operationParamsBaseName(operation)}Params`;
    signature = `String ${operation.endpointMemberName}({required ${paramsClassName} params})`;
  } else {
    // useParamsClass is false only when there is at most one operation input.
    // A single path/query input is exposed directly instead of wrapping it.
    const parameter = params[0]!;
    const required = parameter.required && parameter.defaultValue === undefined ? 'required ' : '';
    const defaultValue = parameter.defaultValue !== undefined ? ` = ${parameter.defaultValue}` : '';
    signature = `String ${operation.endpointMemberName}({${required}${parameter.dartType} ${parameter.dartName}${defaultValue}})`;
  }

  if (queryParams.length === 0) {
    return `${signature} => '${dartPath}';`;
  }

  const filters = queryParams
    .map((parameter) => `      '${escapeDart(parameter.dartName)}': ${parameterExpression(parameter)},`)
    .join('\n');
  return `${signature} {\n  final QueryResult result = buildQueryResult(\n    baseUrl: '${dartPath}',\n    filters: <String, dynamic>{\n${filters}\n    },\n  );\n\n  return result.fullUrl;\n}`;
}

function renderLegacyApiEndpointMember(operation: OperationInput, prefix: string): string {
  const params = operation.parameters.filter((parameter) => parameter.location === 'path' || parameter.location === 'query');
  const pathParams = params.filter((parameter) => parameter.location === 'path');
  const queryParams = params.filter((parameter) => parameter.location === 'query');
  const rawPath = `${normalizeEndpointPrefix(prefix)}${operation.path.startsWith('/') ? operation.path : `/${operation.path}`}`;
  let dartPath = escapeEndpointPath(rawPath);
  for (const parameter of pathParams) {
    const placeholder = `{${parameter.name}}`;
    const interpolation = parameter.dartType.replace(/\?$/, '').startsWith('List<')
      ? `\${${parameter.dartName}.map((item) => item.toString()).join(',')}`
      : `$${parameter.dartName}`;
    dartPath = dartPath.replaceAll(escapeEndpointPath(placeholder), interpolation);
  }
  if (params.length === 0) return `String get ${operation.endpointMemberName} => '${dartPath}';`;

  const signature = params.map((parameter) => {
    const required = parameter.required && parameter.defaultValue === undefined ? 'required ' : '';
    const defaultValue = parameter.defaultValue !== undefined ? ` = ${parameter.defaultValue}` : '';
    return `  ${required}${parameter.dartType} ${parameter.dartName}${defaultValue},`;
  }).join('\n');
  if (queryParams.length === 0) return `String ${operation.endpointMemberName}({\n${signature}\n}) => '${dartPath}';`;
  const queryMap = queryParams.map((parameter) => endpointQueryParameterEntry(parameter)).join('\n');
  return `String ${operation.endpointMemberName}({\n${signature}\n}) => Uri(\n  path: '${dartPath}',\n  queryParameters: {\n${queryMap}\n  },\n).toString();`;
}

function endpointQueryParameterEntry(parameter: OperationParameter): string {
  const optionalGuard = parameter.required || parameter.defaultValue !== undefined
    ? ''
    : `if (${parameter.dartName} != null) `;
  const baseType = parameter.dartType.replace(/\?$/, '');
  if (baseType.startsWith('List<')) {
    const values = `${parameter.dartName}.map((value) => value.toString())`;
    if (parameter.style === 'spaceDelimited') return `    ${optionalGuard}'${escapeDart(parameter.name)}': ${values}.join(' '),`;
    if (parameter.style === 'pipeDelimited') return `    ${optionalGuard}'${escapeDart(parameter.name)}': ${values}.join('|'),`;
    return parameter.explode === false
      ? `      ${optionalGuard}'${escapeDart(parameter.name)}': ${values}.join(','),`
      : `      ${optionalGuard}'${escapeDart(parameter.name)}': ${values}.toList(),`;
  }
  if (baseType.startsWith('Map<String,')) {
    if (parameter.style === 'deepObject') {
      return `    ${optionalGuard}...${parameter.dartName}.map((key, value) => MapEntry('${escapeDart(parameter.name)}[\$key]', value.toString())),`;
    }
    if (parameter.style === 'form' && parameter.explode !== false) {
      return `    ${optionalGuard}...${parameter.dartName}.map((key, value) => MapEntry(key, value.toString())),`;
    }
    return `    ${optionalGuard}'${escapeDart(parameter.name)}': ${parameter.dartName}.entries.map((entry) => '\${entry.key},\${entry.value}').join(','),`;
  }
  return `    ${optionalGuard}'${escapeDart(parameter.name)}': ${parameter.dartName}.toString(),`;
}

function normalizeEndpointPrefix(prefix: string): string {
  return prefix.replace(/\/+$/, '');
}

function escapeEndpointPath(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function queryParameterEntry(parameter: OperationParameter): string {
  const baseType = parameter.dartType.replace(/\?$/, '');
  const optionalGuard = parameter.required || parameter.defaultValue !== undefined
    ? ''
    : `if (${parameter.dartName} != null) `;
  if (baseType.startsWith('Map<String,')) {
    if (parameter.style === 'deepObject') {
      return `${optionalGuard}...${parameter.dartName}.map((key, value) => MapEntry('${escapeDart(parameter.name)}[\$key]', [value.toString()])),`;
    }
    if (parameter.style === 'form' && parameter.explode !== false) {
      return `${optionalGuard}...${parameter.dartName}.map((key, value) => MapEntry(key, [value.toString()])),`;
    }
    return `${optionalGuard}'${escapeDart(parameter.name)}': [${parameter.dartName}.entries.map((entry) => '\${entry.key},\${entry.value}').join(',')],`;
  }
  return `${optionalGuard}'${escapeDart(parameter.name)}': ${queryParameterValues(parameter)},`;
}

function queryParameterValues(parameter: OperationParameter): string {
  const baseType = parameter.dartType.replace(/\?$/, '');
  if (baseType.startsWith('List<')) {
    const values = `${parameter.dartName}.map((value) => value.toString())`;
    if (parameter.style === 'spaceDelimited') return `[${values}.join(' ')]`;
    if (parameter.style === 'pipeDelimited') return `[${values}.join('|')]`;
    return parameter.explode === false ? `[${values}.join(',')]` : `${values}.toList()`;
  }
  return `[${parameter.dartName}.toString()]`;
}

function headerParameterValueExpression(parameter: OperationParameter, expression: string): string {
  if (parameter.dartType.replace(/\?$/, '').startsWith('List<')) {
    return `${expression}.map((value) => value.toString()).join(',')`;
  }
  return `${expression}.toString()`;
}

function renderRepositoryMethod(operation: OperationInput): string {
  const returnType = responseReturnType(operation.response);
  const params = operation.useParamsClass
    ? `{\n    required ${operationParamsBaseName(operation)}Params param,\n  }`
    : repositoryParameter(operation);
  return `  Future<${returnType}> ${operation.dartName}(${params});`;
}

function renderRepositoryImplMethod(operation: OperationInput, _featureName: string): string {
  const returnType = responseReturnType(operation.response);
  const params = operation.useParamsClass
    ? `{\n    required ${operationParamsBaseName(operation)}Params param,\n  }`
    : repositoryParameter(operation);
  const callArgs = operation.useParamsClass
    ? '      param: param,'
    : operation.parameters
      .map((parameter) => `      ${parameter.dartName}: ${parameter.dartName},`)
      .join('\n');
  const apiCall = `apiProvider.${operation.dartName}(${callArgs ? `\n${callArgs}\n    ` : ''})`;
  const responseCheck = '    if (!response.isSuccess) throw ApiException.fromResponse(response: response);';

  if (operation.response.kind === 'void') {
    return `  @override\n  Future<void> ${operation.dartName}(${params}) async {\n    final CResponse response = await ${apiCall};\n\n${responseCheck}\n  }`;
  }
  if (operation.response.kind === 'map') {
    const mapValueType = operation.response.mapValueType ?? 'dynamic';
    const mapDeclaration = operation.response.nullable
      ? '\n\n    final Map<String, dynamic>? innerData = response.innerDataMapOrNull;\n    if (innerData == null) return null;'
      : '\n\n    final Map<String, dynamic> innerData = response.innerDataMap;';
    const valueExpression = mapValueExpression(mapValueType, operation.response.mapValueNullable === true, 'value');
    return `  @override\n  Future<${returnType}> ${operation.dartName}(${params}) async {\n    final CResponse response = await ${apiCall};\n\n${responseCheck}${mapDeclaration}\n\n    return innerData.map((key, value) => MapEntry(key, ${valueExpression}));\n  }`;
  }
  if (operation.response.kind === 'primitive') {
    const usesNullableMapGetter = operation.response.innerDataGetter === 'innerDataMapOrNull';
    const nullGuard = operation.response.nullable && !usesNullableMapGetter
      ? '\n\n    if (response.innerDataValue == null) return null;'
      : '';
    return `  @override\n  Future<${returnType}> ${operation.dartName}(${params}) async {\n    final CResponse response = await ${apiCall};\n\n${responseCheck}${nullGuard}\n\n    return response.${operation.response.innerDataGetter};\n  }`;
  }
  const modelClass = operation.response.modelClassName!;
  const getter = operation.response.parsedSchema?.rootKind === 'array' ? 'innerDataList' : 'innerDataMap';
  const nullableGuard = operation.response.nullable
    ? operation.response.parsedSchema?.rootKind === 'object'
      ? '\n\n    final Map<String, dynamic>? innerData = response.innerDataMapOrNull;\n    if (innerData == null) return null;'
      : '\n\n    if (response.innerDataValue == null) return null;'
    : '';
  const innerDataExpression = operation.response.nullable && getter === 'innerDataMap'
    ? 'innerData'
    : `response.${getter}`;
  return `  @override\n  Future<${returnType}> ${operation.dartName}(${params}) async {\n    final CResponse response = await ${apiCall};\n\n${responseCheck}${nullableGuard}\n\n    final ${modelClass} model = ${modelClass}.fromJson(\n      innerData: ${innerDataExpression},\n    );\n\n    return model.toEntity();\n  }`;
}

function mapValueExpression(type: string, nullable: boolean, variable: string): string {
  switch (type) {
    case 'String': return `${variable} as String${nullable ? '?' : ''}`;
    case 'int': return nullable ? `(${variable} as num?)?.toInt()` : `(${variable} as num).toInt()`;
    case 'double': return nullable ? `(${variable} as num?)?.toDouble()` : `(${variable} as num).toDouble()`;
    case 'bool': return `${variable} as bool${nullable ? '?' : ''}`;
    default: return variable;
  }
}

function renderParamsClass(className: string, parameters: OperationParameter[], requestBody?: OperationParameter): string {
  const bodyImport = requestBody?.bodyModelPath
    ? `import './${requestBody.bodyModelPath.split('/').pop()}';\n\n`
    : '';
  const fields = parameters.map((parameter) => `  final ${parameter.dartType} ${parameter.dartName};`).join('\n');
  const constructor = parameters.map((parameter) => {
    const required = parameter.required && parameter.defaultValue === undefined ? 'required ' : '';
    const defaultValue = parameter.defaultValue !== undefined ? ` = ${parameter.defaultValue}` : '';
    return `    ${required}this.${parameter.dartName}${defaultValue},`;
  }).join('\n');
  return `${bodyImport}class ${className} {\n${fields}\n\n  const ${className}({\n${constructor}\n  });\n}\n`;
}

function renderUseCase(
  operation: OperationInput,
  featureClassName: string,
  useCaseBaseImport: string,
): { content: string; imports: string[]; registration: string } {
  const useCaseClassName = operationUseCaseClassName(operation);
  const repositoryName = `${toCamelCase(featureClassName)}Repository`;
  const paramType = operation.useParamsClass
    ? `${operationParamsBaseName(operation)}Params`
    : operation.parameters.length === 1
      ? operation.parameters[0].dartType
      : 'NoParams';
  const callArgs = operation.useParamsClass
    ? '      param: param,'
    : operation.parameters.length === 0
      ? ''
      : operation.parameters.map((parameter) => `      ${parameter.dartName}: param,`).join('\n');
  const returnType = responseReturnType(operation.response);
  const repositoryImport = `../repositories/${toSnakeCase(featureClassName)}_repository.dart`;
  const entityImport = operation.response.kind === 'model'
    ? `../entities/${toSnakeCase(operation.response.modelBaseName!)}_entity.dart`
    : undefined;
  const paramsImport = operation.useParamsClass
    ? `../../param/${toSnakeCase(operationParamsBaseName(operation))}_param.dart`
    : undefined;
  const requestBodyImport = !operation.useParamsClass && operation.requestBody?.bodyModelPath
    ? `../../${operation.requestBody.bodyModelPath}`
    : undefined;
  const imports = [
    `import '${useCaseBaseImport}';`,
    ...(paramsImport ? [`import '${paramsImport}';`] : []),
    ...(requestBodyImport ? [`import '${requestBodyImport}';`] : []),
    ...(entityImport ? [`import '${entityImport}';`] : []),
    `import '${repositoryImport}';`,
  ];
  const constructor = `${useCaseClassName}(this.${repositoryName});`;
  const repositoryCall = callArgs
    ? `\n${callArgs}\n    `
    : '';
  const body = `  @override\n  Future<${returnType}> call(${paramType} param) {\n    return ${repositoryName}.${operation.dartName}(${repositoryCall});\n  }`;
  const coreImports = imports.filter((item) => item.includes('/core/'));
  const featureImports = imports.filter((item) => !coreImports.includes(item));
  const importHeader = [coreImports.join('\n'), featureImports.join('\n')].filter(Boolean).join('\n\n');
  const content = `${importHeader}\n\nclass ${useCaseClassName} extends UseCase<${returnType}, ${paramType}> {\n  final ${toPascalCase(featureClassName)}Repository ${repositoryName};\n\n  ${constructor}\n\n${body}\n}\n`;
  return {
    content,
    imports: [`import '../domain/use_cases/${operationUseCaseFileName(operation)}';`],
    registration: `    Get.lazyPut<${useCaseClassName}>(\n      () => ${useCaseClassName}(\n        Get.find<${toPascalCase(featureClassName)}Repository>(),\n      ),\n    );`,
  };
}

function renderBinding(
  featureClassName: string,
  featureName: string,
  operations: OperationInput[],
  imports: string[],
  registrations: string[],
): { content: string; imports: string[]; statements: string[] } {
  const apiProviderImport = `import '../data/datasources/${featureName}_api_provider.dart';`;
  const repositoryImplImport = `import '../data/repositories_impl/${featureName}_repository_impl.dart';`;
  const repositoryImport = `import '../domain/repositories/${featureName}_repository.dart';`;
  const cancelImport = `import '../domain/use_cases/cancel_${featureName}_requests_use_case.dart';`;
  const controllerImport = `import '../presentation/controllers/${featureName}_controller.dart';`;
  const useCaseImports = unique([...imports.filter((item) => item.includes('/domain/use_cases/')), cancelImport]).sort();
  const allImports = unique([
    "import 'package:get/get.dart';",
    apiProviderImport,
    repositoryImplImport,
    repositoryImport,
    ...useCaseImports,
    controllerImport,
  ]);
  const statements = [
    `    Get.lazyPut<${featureClassName}ApiProvider>(\n      () => ${featureClassName}ApiProvider(),\n    );`,
    `    Get.lazyPut<${featureClassName}Repository>(\n      () => ${featureClassName}RepositoryImpl(\n        apiProvider: Get.find<${featureClassName}ApiProvider>(),\n      ),\n    );`,
    ...registrations,
    `    Get.lazyPut<Cancel${featureClassName}RequestsUseCase>(\n      () => Cancel${featureClassName}RequestsUseCase(\n        Get.find<${featureClassName}Repository>(),\n      ),\n    );`,
    `    Get.lazyPut<${featureClassName}Controller>(\n      () => ${featureClassName}Controller(\n${operations.map((operation) => `        ${operationUseCaseFieldName(operation)}: Get.find<${operationUseCaseClassName(operation)}>(),`).join('\n')}\n        cancel${featureClassName}RequestsUseCase: Get.find<Cancel${featureClassName}RequestsUseCase>(),\n      ),\n    );`,
  ];
  const packageImports = allImports.filter((item) => item.includes("package:"));
  const localImports = allImports.filter((item) => !packageImports.includes(item));
  const importHeader = [packageImports.join('\n'), localImports.join('\n')].filter(Boolean).join('\n\n');
  const content = `${importHeader}\n\nclass ${featureClassName}Binding extends Bindings {\n  @override\n  void dependencies() {\n${statements.join('\n\n')}\n  }\n}\n`;
  return { content, imports: allImports, statements };
}

function renderProviderFile(featureClassName: string, imports: string[], members: string[]): string {
  return `${imports.join('\n')}\n\nclass ${featureClassName}ApiProvider {\n  final CancelableApiRequester _requester = CancelableApiRequester(\n    apiClient: apiClient,\n  );\n\n${members.join('\n\n')}\n}\n`;
}

function renderRepositoryFile(featureClassName: string, imports: string[], members: string[]): string {
  const paramsImports = imports.filter((item) => item.includes('/param/'));
  const entityImports = imports.filter((item) => !paramsImports.includes(item));
  const importHeader = [paramsImports.join('\n'), entityImports.join('\n')].filter(Boolean).join('\n\n');
  const header = importHeader ? `${importHeader}\n\n` : '';
  return `${header}abstract class ${featureClassName}Repository {\n${members.join('\n\n')}\n}\n`;
}

function renderRepositoryImplFile(featureClassName: string, _featureName: string, imports: string[], members: string[]): string {
  const appImports = imports.filter((item) => item.includes('/app/api_network/'));
  const featureImports = imports.filter((item) => !appImports.includes(item));
  const importHeader = [appImports.join('\n'), featureImports.join('\n')].filter(Boolean).join('\n\n');
  return `${importHeader}\n\nclass ${featureClassName}RepositoryImpl implements ${featureClassName}Repository {\n  final ${featureClassName}ApiProvider apiProvider;\n\n  const ${featureClassName}RepositoryImpl({\n    required this.apiProvider,\n  });\n\n${members.join('\n\n')}\n}\n`;
}

function renderCancelProviderMethod(featureClassName: string): string {
  const readable = toPascalCase(featureClassName);
  return `  void cancelPendingRequests() {\n    _requester.cancelAll(\n      reason: '${readable} controller closed',\n    );\n  }`;
}

function renderCancelRepositoryMethod(): string {
  return '  void cancelPendingRequests();';
}

function renderCancelRepositoryImplMethod(): string {
  return '  @override\n  void cancelPendingRequests() {\n    apiProvider.cancelPendingRequests();\n  }';
}

function renderCancelUseCase(featureClassName: string): string {
  const featureName = toCamelCase(featureClassName);
  return `import '../repositories/${toSnakeCase(featureClassName)}_repository.dart';\n\nclass Cancel${featureClassName}RequestsUseCase {\n  final ${toPascalCase(featureClassName)}Repository ${featureName}Repository;\n\n  const Cancel${featureClassName}RequestsUseCase(\n    this.${featureName}Repository,\n  );\n\n  void call() {\n    ${featureName}Repository.cancelPendingRequests();\n  }\n}\n`;
}

function renderController(featureClassName: string, operations: OperationInput[]): string {
  const imports = [
    "import 'package:get/get.dart';",
    `import '../../domain/use_cases/cancel_${toSnakeCase(featureClassName)}_requests_use_case.dart';`,
    ...operations.map((operation) => `import '../../domain/use_cases/${operationUseCaseFileName(operation)}';`),
  ];
  const fields = [
    ...operations.map((operation) => `  final ${operationUseCaseClassName(operation)} ${operationUseCaseFieldName(operation)};`),
    `  final Cancel${featureClassName}RequestsUseCase cancel${featureClassName}RequestsUseCase;`,
  ];
  const constructorFields = [
    ...operations.map((operation) => `    required this.${operationUseCaseFieldName(operation)},`),
    `    required this.cancel${featureClassName}RequestsUseCase,`,
  ];
  const allImports = unique(imports);
  const packageImports = allImports.filter((item) => item.includes('package:'));
  const localImports = allImports.filter((item) => !packageImports.includes(item));
  const importHeader = [packageImports.join('\n'), localImports.join('\n')].filter(Boolean).join('\n\n');
  return `${importHeader}\n\nclass ${featureClassName}Controller extends GetxController {\n${fields.join('\n')}\n\n  ${featureClassName}Controller({\n${constructorFields.join('\n')}\n  });\n\n  @override\n  void onClose() {\n    cancel${featureClassName}RequestsUseCase();\n    super.onClose();\n  }\n}\n`;
}

function renderView(featureClassName: string): string {
  const screenClassName = `${toPascalCase(featureClassName)}Screen`;
  return `import 'package:flutter/material.dart';\n\nclass ${screenClassName} extends StatelessWidget {\n  const ${screenClassName}({super.key});\n\n  @override\n  Widget build(BuildContext context) {\n    return const SizedBox.shrink();\n  }\n}\n`;
}

function repositoryParameter(operation: OperationInput): string {
  if (operation.parameters.length === 0) return '';
  const parameters = operation.parameters.map((parameter) => {
    const required = parameter.required && parameter.defaultValue === undefined ? 'required ' : '';
    const defaultValue = parameter.defaultValue !== undefined ? ` = ${parameter.defaultValue}` : '';
    return `    ${required}${parameter.dartType} ${parameter.dartName}${defaultValue},`;
  });
  return `{\n${parameters.join('\n')}\n  }`;
}

function buildRequestKeySuffix(featureName: string, operationName: string): string {
  const featureClass = toPascalCase(featureName);
  const operationClass = toPascalCase(operationName);
  const verb = operationClass.match(/^(Get|Fetch|List|Create|Add|Post|Put|Patch|Delete|Update|Revoke|Cancel)/)?.[1] ?? '';
  let suffix = operationClass.slice(verb.length);
  if (suffix.startsWith(featureClass)) suffix = suffix.slice(featureClass.length);
  else if (!verb && operationClass.endsWith(featureClass)) suffix = operationClass.slice(0, -featureClass.length);
  return suffix || verb || operationClass;
}

function buildRequestKey(featureName: string, operationName: string): string {
  return `${featureName}-${toSnakeCase(buildRequestKeySuffix(featureName, operationName)).replace(/_/g, '-')}`;
}

function buildRequestKeyMemberName(featureName: string, operationName: string): string {
  return toCamelCase(buildRequestKeySuffix(featureName, operationName));
}

function renderApiRequestKeyMember(operation: OperationInput, featureName: string): string {
  const memberName = buildRequestKeyMemberName(featureName, operation.semanticName);
  return `String get ${memberName} => '${escapeDart(operation.requestKey)}';`;
}

function operationUseCaseBaseName(operation: OperationInput): string {
  const method = operation.httpMethod.toLowerCase();
  const classWords = splitWords(operation.className);
  const classNameWithoutMethod = classWords[0] === method && classWords.length > 1
    ? toPascalCase(classWords.slice(1).join('_'))
    : toPascalCase(operation.className);
  return `${toPascalCase(method)}${classNameWithoutMethod}`;
}

function operationUseCaseClassName(operation: OperationInput): string {
  return `${operationUseCaseBaseName(operation)}UseCase`;
}

function operationUseCaseFileName(operation: OperationInput): string {
  return `${toSnakeCase(operationUseCaseBaseName(operation))}_use_case.dart`;
}

function operationUseCaseFieldName(operation: OperationInput): string {
  return `${toCamelCase(operationUseCaseBaseName(operation))}UseCase`;
}

function operationParamsBaseName(operation: OperationInput): string {
  return operation.paramsBaseName;
}

function buildParamsBaseName(featureName: string, operationName: string): string {
  const stripped = stripOperationVerb(operationName);
  return toSnakeCase(stripped) === featureName ? toPascalCase(operationName) : stripped;
}

function rootComponentName(schema: unknown): string | undefined {
  if (!isRecord(schema) || typeof schema.$ref !== 'string' || !schema.$ref.startsWith('#/')) return undefined;
  const last = schema.$ref.split('/').pop();
  return last ? toPascalCase(last.replace(/~1/g, '/').replace(/~0/g, '~')) : undefined;
}

function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`;
  if (!isRecord(value)) return JSON.stringify(value) ?? String(value);
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`).join(',')}}`;
}

function reserveModelName(
  preferredName: string,
  schema: unknown,
  registry: Map<string, string>,
  warnings: string[],
  summary: OpenApiOperationSummary,
): string {
  const preferred = toPascalCase(preferredName);
  const signature = stableSerialize(schema);
  const existing = registry.get(preferred);
  if (!existing) {
    registry.set(preferred, signature);
    return preferred;
  }
  if (existing === signature) return preferred;
  let suffix = 2;
  while (registry.has(`${preferred}${suffix}`)) suffix += 1;
  const allocated = `${preferred}${suffix}`;
  registry.set(allocated, signature);
  warnings.push(`${summary.method} ${summary.path}: response schema name "${preferred}" conflicts with another selected response; generated "${allocated}" instead.`);
  return allocated;
}

function responseReturnType(response: OperationResponse): string {
  if (response.kind === 'void') return 'void';
  if (response.kind === 'map') {
    const valueType = response.mapValueType ?? 'dynamic';
    const nullableValue = response.mapValueNullable && valueType !== 'dynamic' ? '?' : '';
    const type = `Map<String, ${valueType}${nullableValue}>`;
    return response.nullable ? `${type}?` : type;
  }
  const type = response.kind === 'primitive' ? response.primitiveType! : response.entityClassName!;
  return response.nullable && type !== 'dynamic' ? `${type}?` : type;
}

function isSchemaNullable(schema: JsonRecord): boolean {
  return schema.nullable === true
    || schema['x-nullable'] === true
    || (Array.isArray(schema.type) && schema.type.includes('null'));
}

function nullableType(type: string, _schema: unknown): string {
  return type === 'dynamic' || type.endsWith('?') ? type : `${type}?`;
}

function hasSchemaProperties(schema: JsonRecord): boolean {
  return isRecord(schema.properties) && Object.keys(schema.properties).length > 0;
}

function schemaType(schema: JsonRecord): string | undefined {
  if (Array.isArray(schema.type)) {
    const types = schema.type.filter((value): value is string => value !== 'null' && typeof value === 'string');
    return types.length > 1 ? 'union' : types[0];
  }
  if (typeof schema.type === 'string') return schema.type;
  if (isRecord(schema.properties) || Array.isArray(schema.allOf) || schema.additionalProperties !== undefined) return 'object';
  return undefined;
}

function resolveSchemaDeep(document: OpenApiDocument, schema: unknown): unknown {
  let current = schema;
  const visited = new Set<string>();
  while (isRecord(current) && typeof current.$ref === 'string') {
    const reference = current.$ref;
    if (visited.has(reference)) break;
    visited.add(reference);
    const resolved = resolveLocalReference(document, reference);
    if (!isRecord(resolved)) break;
    current = {
      ...resolved,
      ...Object.fromEntries(Object.entries(current).filter(([key]) => key !== '$ref')),
    };
  }
  return current;
}

function dedupeParameters(parameters: OperationParameter[]): OperationParameter[] {
  const byKey = new Map<string, OperationParameter>();
  for (const parameter of parameters) {
    if (!['path', 'query', 'header'].includes(parameter.location)) continue;
    // Operation-level parameters come after path-level parameters and override them.
    byKey.set(`${parameter.location}:${parameter.name}`, parameter);
  }
  return [...byKey.values()];
}

function dartLiteral(value: unknown, _type: string): string | undefined {
  if (typeof value === 'string') return `'${escapeDart(value)}'`;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}


function stripOperationVerb(value: string): string {
  const pascal = toPascalCase(value);
  return pascal.replace(/^(Get|Fetch|List|Create|Add|Post|Put|Patch|Delete|Update|Revoke|Cancel)/, '') || pascal;
}

function relativeImport(from: string, to: string): string {
  const fromParts = from.split('/').slice(0, -1);
  const toParts = to.split('/');
  while (fromParts.length && toParts.length && fromParts[0] === toParts[0]) {
    fromParts.shift();
    toParts.shift();
  }
  const relative = [...fromParts.map(() => '..'), ...toParts].join('/');
  return relative.startsWith('.') ? relative : `./${relative}`;
}

function operationPathSegments(operation: OperationInput, pathParams: OperationParameter[]): string[] {
  return operation.path.replace(/^\/+/, '').split('/').map((segment) => {
    let value = escapeDart(segment);
    for (const parameter of pathParams) {
      const placeholder = escapeDart(`{${parameter.name}}`);
      if (!value.includes(placeholder)) continue;
      const baseType = parameter.dartType.replace(/\?$/, '');
      const parameterValue = baseType.startsWith('List<')
        ? `${parameter.dartName}.map((item) => item.toString()).join(',')`
        : `${parameter.dartName}.toString()`;
      value = value.replaceAll(placeholder, `\${${parameterValue}}`);
    }
    // Uri.pathSegments encodes each path segment once, avoiding both raw slashes and double encoding.
    return `'${value}'`;
  });
}

function operationMethod(operation: OperationInput): string {
  return operation.httpMethod;
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function escapeDart(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\$/g, '\\\$');
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRecordArray(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}
