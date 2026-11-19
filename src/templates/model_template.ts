import {
  ClassSchema,
  DartType,
  FieldSchema,
  GeneratorOptions,
  ParsedSchema,
  PrimitiveDartType,
} from '../generator/types';

export function renderModelFile(schema: ParsedSchema, options: GeneratorOptions): string {
  const header = renderFileHeader(options.fileHeader);
  const imports = buildImports(options);
  const classes = schema.classes
    .map((classSchema) => renderModelClass(classSchema, schema, options))
    .join('\n\n');
  return `${header}${imports}${classes}\n`;
}

/** Render an outbound request DTO. Unlike response Models, request DTOs do not create Entities or fromJson factories. */
export function renderRequestParamFile(schema: ParsedSchema, options: GeneratorOptions): string {
  const header = renderFileHeader(options.fileHeader);
  const classes = schema.classes
    .map((classSchema) => renderRequestParamClass(classSchema, schema, options))
    .join('\n\n');
  return `${header}${classes}\n`;
}

function renderRequestParamClass(
  classSchema: ClassSchema,
  schema: ParsedSchema,
  options: GeneratorOptions,
): string {
  const classSuffix = classSchema.isRoot ? options.modelSuffix : (options.nestedModelSuffix ?? options.modelSuffix);
  const className = `${classSchema.baseName}${classSuffix}`;
  const fields = classSchema.fields
    .map((field) => `  final ${renderModelType(field.type, options)}${nullableMarker(field.nullable, field.type)} ${field.name};`)
    .join('\n');
  const constructorFields = classSchema.fields
    .map((field) => `    ${field.constructorRequired ? 'required ' : ''}this.${field.name},`)
    .join('\n');
  const constructorPrefix = options.useConstConstructors ? 'const ' : '';
  const toJson = renderToJson(classSchema, schema);

  if (classSchema.fields.length === 0) {
    return `class ${className} {\n  ${constructorPrefix}${className}();\n\n${toJson}\n}`;
  }

  return `class ${className} {\n${fields}\n\n  ${constructorPrefix}${className}({\n${constructorFields}\n  });\n\n${toJson}\n}`;
}

function renderFileHeader(value: string): string {
  const header = value.trim();
  return header ? `${header}\n\n` : '';
}

function buildImports(options: GeneratorOptions): string {
  const sdkImports: string[] = [];
  const projectImports: string[] = [];

  if (options.rootParserMode === 'stringResponse') {
    sdkImports.push("import 'dart:convert';");
  }
  if (
    options.rootParserMode === 'stringResponse'
    && options.useDataDataWrapper
    && options.dataConverterImport
  ) {
    projectImports.push(`import '${options.dataConverterImport}';`);
  }
  projectImports.push(`import '${options.entityImport}';`);
  projectImports.push(...(options.additionalModelImports ?? []).map((value) => `import '${value}';`));

  const uniqueProjectImports = [...new Set(projectImports)];
  return `${[sdkImports.join('\n'), uniqueProjectImports.join('\n')].filter(Boolean).join('\n\n')}\n\n`;
}

function renderModelClass(
  classSchema: ClassSchema,
  schema: ParsedSchema,
  options: GeneratorOptions,
): string {
  const classSuffix = classSchema.isRoot ? options.modelSuffix : (options.nestedModelSuffix ?? options.modelSuffix);
  const className = `${classSchema.baseName}${classSuffix}`;
  const fields = classSchema.fields
    .map((field) => `  final ${renderModelType(field.type, options)}${nullableMarker(field.nullable, field.type)} ${field.name};`)
    .join('\n');
  const constructorFields = classSchema.fields
    .map((field) => `    ${field.constructorRequired ? 'required ' : ''}this.${field.name},`)
    .join('\n');
  const constructorPrefix = options.useConstConstructors ? 'const ' : '';
  const factory = classSchema.isRoot
    ? renderRootFactories(classSchema, schema, options)
    : renderNestedFactory(classSchema, options);
  const toJson = options.generateToJson
    ? `\n\n${renderToJson(classSchema, schema)}`
    : '';
  const toEntity = renderToEntity(classSchema, options);

  if (classSchema.fields.length === 0) {
    return `class ${className} {\n  ${constructorPrefix}${className}();\n\n${factory}${toJson}\n\n${toEntity}\n}`;
  }

  return `class ${className} {\n${fields}\n\n  ${constructorPrefix}${className}({\n${constructorFields}\n  });\n\n${factory}${toJson}\n\n${toEntity}\n}`;
}

function renderRootFactories(
  classSchema: ClassSchema,
  schema: ParsedSchema,
  options: GeneratorOptions,
): string {
  if (options.rootParserMode === 'map') {
    return schema.rootKind === 'array'
      ? renderRootListFactory(classSchema, options)
      : renderRootMapFactory(classSchema, options);
  }

  const classSuffix = classSchema.isRoot ? options.modelSuffix : (options.nestedModelSuffix ?? options.modelSuffix);
  const className = `${classSchema.baseName}${classSuffix}`;
  const decodedType = schema.rootKind === 'array' ? 'List<dynamic>' : 'Map<String, dynamic>';
  const cast = schema.rootKind === 'array' ? ' as List<dynamic>' : '';
  const jsonLine = options.useDataDataWrapper
    ? `    final ${decodedType} json = ${options.dataWrapperFunction}(data: jsonDecode(response))${cast};`
    : `    final ${decodedType} json = jsonDecode(response) as ${decodedType};`;

  if (options.generateMapFactory) {
    const helperName = schema.rootKind === 'array' ? 'fromList' : 'fromMap';
    const helper = schema.rootKind === 'array'
      ? renderListFactory(classSchema, options, helperName)
      : renderMapFactory(classSchema, options, helperName);
    return `  factory ${className}.fromJson({required String response}) {\n${jsonLine}\n\n    return ${className}.${helperName}(innerData: json);\n  }\n\n${helper}`;
  }

  if (classSchema.fields.length === 0) {
    return `  factory ${className}.fromJson({required String response}) {\n${jsonLine}\n\n    return ${className}();\n  }`;
  }

  const assignments = schema.rootKind === 'array'
    ? renderRootArrayAssignments(classSchema, options, '      ')
    : renderAssignments(classSchema, options, '      ');
  return `  factory ${className}.fromJson({required String response}) {\n${jsonLine}\n\n    return ${className}(\n${assignments}\n    );\n  }`;
}

function renderRootMapFactory(classSchema: ClassSchema, options: GeneratorOptions): string {
  return renderMapFactory(classSchema, options, 'fromJson');
}

function renderRootListFactory(classSchema: ClassSchema, options: GeneratorOptions): string {
  const classSuffix = classSchema.isRoot ? options.modelSuffix : (options.nestedModelSuffix ?? options.modelSuffix);
  const className = `${classSchema.baseName}${classSuffix}`;
  if (classSchema.fields.length === 0) {
    return `  factory ${className}.fromJson({required List<dynamic> innerData}) => ${className}();`;
  }

  const assignments = renderRootArrayAssignments(classSchema, options, '      ', 'innerData');
  return `  factory ${className}.fromJson({required List<dynamic> innerData}) => ${className}(\n${assignments}\n    );`;
}

function renderNestedFactory(classSchema: ClassSchema, options: GeneratorOptions): string {
  return renderMapFactory(classSchema, options, 'fromJson');
}

function renderMapFactory(
  classSchema: ClassSchema,
  options: GeneratorOptions,
  factoryName: string,
): string {
  const classSuffix = classSchema.isRoot ? options.modelSuffix : (options.nestedModelSuffix ?? options.modelSuffix);
  const className = `${classSchema.baseName}${classSuffix}`;
  const signature = `  factory ${className}.${factoryName}({required Map<String, dynamic> innerData})`;

  if (classSchema.fields.length === 0) {
    return `${signature} => ${className}();`;
  }

  const objectDataVariables = createObjectDataVariables(classSchema.fields);
  const declarations = renderObjectDataDeclarations(
    classSchema.fields,
    objectDataVariables,
    '    ',
  );
  const assignments = renderAssignments(
    classSchema,
    options,
    '      ',
    'innerData',
    objectDataVariables,
  );
  const declarationBlock = declarations ? `${declarations}\n\n` : '';

  return `${signature} {\n${declarationBlock}    return ${className}(\n${assignments}\n    );\n  }`;
}

function renderListFactory(
  classSchema: ClassSchema,
  options: GeneratorOptions,
  factoryName: string,
): string {
  const classSuffix = classSchema.isRoot ? options.modelSuffix : (options.nestedModelSuffix ?? options.modelSuffix);
  const className = `${classSchema.baseName}${classSuffix}`;
  const signature = `  factory ${className}.${factoryName}({required List<dynamic> innerData})`;
  if (classSchema.fields.length === 0) {
    return `${signature} => ${className}();`;
  }

  const assignments = renderRootArrayAssignments(classSchema, options, '      ', 'innerData');
  return `${signature} => ${className}(\n${assignments}\n    );`;
}

function renderAssignments(
  classSchema: ClassSchema,
  options: GeneratorOptions,
  indentation: string,
  sourceName = 'json',
  objectDataVariables: Map<string, string> = new Map(),
): string {
  return classSchema.fields
    .map((field) => `${indentation}${field.name}: ${fromJsonExpression(
      field,
      options,
      sourceName,
      objectDataVariables.get(field.jsonKey),
    )},`)
    .join('\n');
}

function createObjectDataVariables(fields: FieldSchema[]): Map<string, string> {
  const variables = new Map<string, string>();
  const usedNames = new Set<string>(['innerData']);

  for (const field of fields) {
    if (field.type.kind !== 'object') {
      continue;
    }

    const baseName = `${field.name}Data`;
    let variableName = baseName;
    let counter = 2;
    while (usedNames.has(variableName)) {
      variableName = `${baseName}${counter}`;
      counter += 1;
    }

    usedNames.add(variableName);
    variables.set(field.jsonKey, variableName);
  }

  return variables;
}

function renderObjectDataDeclarations(
  fields: FieldSchema[],
  variables: Map<string, string>,
  indentation: string,
): string {
  return fields
    .filter((field) => field.type.kind === 'object')
    .map((field) => {
      const variableName = variables.get(field.jsonKey);
      if (!variableName) {
        return '';
      }
      const mapType = `Map<String, dynamic>${field.nullable ? '?' : ''}`;
      const access = `innerData['${escapeSingleQuotes(field.jsonKey)}']`;
      return `${indentation}final ${mapType} ${variableName} = ${access} as ${mapType};`;
    })
    .filter(Boolean)
    .join('\n');
}

function renderRootArrayAssignments(
  classSchema: ClassSchema,
  options: GeneratorOptions,
  indentation: string,
  sourceName = 'json',
): string {
  return classSchema.fields
    .map((field) => `${indentation}${field.name}: ${fromJsonTypeExpression(field.type, sourceName, field.nullable, options)},`)
    .join('\n');
}

function fromJsonExpression(
  field: FieldSchema,
  options: GeneratorOptions,
  sourceName = 'json',
  objectDataVariable?: string,
): string {
  const access = `${sourceName}['${escapeSingleQuotes(field.jsonKey)}']`;

  if (field.type.kind === 'object' && objectDataVariable) {
    const parser = `${field.type.classBaseName}${options.nestedModelSuffix ?? options.modelSuffix}.fromJson(innerData: ${objectDataVariable})`;
    return field.nullable
      ? `${objectDataVariable} == null ? null : ${parser}`
      : parser;
  }

  return fromJsonTypeExpression(field.type, access, field.nullable, options);
}

function fromJsonTypeExpression(
  type: DartType,
  access: string,
  nullable: boolean,
  options: GeneratorOptions,
): string {
  switch (type.kind) {
    case 'primitive':
      return primitiveFieldExpression(type.name, access, nullable);
    case 'object': {
      const mapValue = `${access} as Map<String, dynamic>`;
      const parser = `${type.classBaseName}${options.nestedModelSuffix ?? options.modelSuffix}.fromJson(innerData: ${mapValue})`;
      return nullable ? `${access} != null ? ${parser} : null` : parser;
    }
    case 'list': {
      const itemExpression = listItemExpression(
        type.itemType,
        type.itemNullable,
        'item',
        options,
      );
      const mapped = `(${access} as List<dynamic>).map((item) => ${itemExpression}).toList()`;
      return nullable ? `${access} != null ? ${mapped} : null` : mapped;
    }
    case 'map': {
      const valueExpression = mapValueExpression(type.valueType, type.valueNullable, 'value', options);
      const mapped = `(${access} as Map<String, dynamic>).map((key, value) => MapEntry(key, ${valueExpression}))`;
      return nullable ? `${access} != null ? ${mapped} : null` : mapped;
    }
  }
}

function primitiveFieldExpression(
  typeName: PrimitiveDartType,
  access: string,
  nullable: boolean,
): string {
  switch (typeName) {
    case 'String':
      return `${access} as String${nullable ? '?' : ''}`;
    case 'int':
      return nullable
        ? `(${access} as num?)?.toInt()`
        : `(${access} as num).toInt()`;
    case 'double':
      return nullable
        ? `(${access} as num?)?.toDouble()`
        : `(${access} as num).toDouble()`;
    case 'bool':
      return `${access} as bool${nullable ? '?' : ''}`;
    case 'DateTime':
      return nullable
        ? `${access} != null ? DateTime.parse(${access} as String) : null`
        : `DateTime.parse(${access} as String)`;
    default:
      return access;
  }
}

function listItemExpression(
  type: DartType,
  nullable: boolean,
  variable: string,
  options: GeneratorOptions,
): string {
  switch (type.kind) {
    case 'primitive':
      return primitiveListItemExpression(type.name, variable, nullable);
    case 'object': {
      const parser = `${type.classBaseName}${options.nestedModelSuffix ?? options.modelSuffix}.fromJson(innerData: ${variable} as Map<String, dynamic>)`;
      return nullable ? `${variable} != null ? ${parser} : null` : parser;
    }
    case 'list': {
      const nestedItem = listItemExpression(
        type.itemType,
        type.itemNullable,
        'item',
        options,
      );
      const mapped = `(${variable} as List<dynamic>).map((item) => ${nestedItem}).toList()`;
      return nullable ? `${variable} != null ? ${mapped} : null` : mapped;
    }
    case 'map': {
      const valueExpression = mapValueExpression(type.valueType, type.valueNullable, 'value', options);
      const mapped = `(${variable} as Map<String, dynamic>).map((key, value) => MapEntry(key, ${valueExpression}))`;
      return nullable ? `${variable} != null ? ${mapped} : null` : mapped;
    }
  }
}

function mapValueExpression(
  type: DartType,
  nullable: boolean,
  variable: string,
  options: GeneratorOptions,
): string {
  switch (type.kind) {
    case 'primitive':
      return primitiveListItemExpression(type.name, variable, nullable);
    case 'object': {
      const parser = `${type.classBaseName}${options.nestedModelSuffix ?? options.modelSuffix}.fromJson(innerData: ${variable} as Map<String, dynamic>)`;
      return nullable ? `${variable} != null ? ${parser} : null` : parser;
    }
    case 'list':
      return listItemExpression(type.itemType, type.itemNullable, variable, options);
    case 'map': {
      const nestedValue = mapValueExpression(type.valueType, type.valueNullable, 'nestedValue', options);
      const mapped = `(${variable} as Map<String, dynamic>).map((nestedKey, nestedValue) => MapEntry(nestedKey, ${nestedValue}))`;
      return nullable ? `${variable} != null ? ${mapped} : null` : mapped;
    }
  }
}

function primitiveListItemExpression(
  typeName: PrimitiveDartType,
  variable: string,
  nullable: boolean,
): string {
  switch (typeName) {
    case 'String':
      return `${variable} as String${nullable ? '?' : ''}`;
    case 'int':
      return nullable
        ? `(${variable} as num?)?.toInt()`
        : `(${variable} as num).toInt()`;
    case 'double':
      return nullable
        ? `(${variable} as num?)?.toDouble()`
        : `(${variable} as num).toDouble()`;
    case 'bool':
      return `${variable} as bool${nullable ? '?' : ''}`;
    case 'DateTime':
      return nullable
        ? `${variable} != null ? DateTime.parse(${variable} as String) : null`
        : `DateTime.parse(${variable} as String)`;
    default:
      return variable;
  }
}

function renderToJson(
  classSchema: ClassSchema,
  schema: ParsedSchema,
): string {
  if (classSchema.isRoot && schema.rootKind === 'array') {
    const rootField = classSchema.fields[0];
    if (!rootField) {
      return '  List<dynamic> toJson() => <dynamic>[];';
    }
    return `  List<dynamic> toJson() => ${toJsonExpression(rootField.type, rootField.name, rootField.nullable)};`;
  }

  if (classSchema.fields.length === 0) {
    return '  Map<String, dynamic> toJson() => <String, dynamic>{};';
  }

  const entries = classSchema.fields
    .map((field) => `      '${escapeSingleQuotes(field.jsonKey)}': ${toJsonExpression(field.type, field.name, field.nullable)},`)
    .join('\n');
  return `  Map<String, dynamic> toJson() {\n    return <String, dynamic>{\n${entries}\n    };\n  }`;
}

function toJsonExpression(type: DartType, fieldName: string, nullable: boolean): string {
  switch (type.kind) {
    case 'primitive':
      if (type.name === 'DateTime') {
        return nullable ? `${fieldName}?.toIso8601String()` : `${fieldName}.toIso8601String()`;
      }
      return fieldName;
    case 'object':
      return nullable ? `${fieldName}?.toJson()` : `${fieldName}.toJson()`;
    case 'list': {
      const item = listToJsonItem(type.itemType, type.itemNullable, 'item');
      return nullable
        ? `${fieldName}?.map((item) => ${item}).toList()`
        : `${fieldName}.map((item) => ${item}).toList()`;
    }
    case 'map': {
      const value = mapToJsonValue(type.valueType, type.valueNullable, 'value');
      return nullable
        ? `${fieldName}?.map((key, value) => MapEntry(key, ${value}))`
        : `${fieldName}.map((key, value) => MapEntry(key, ${value}))`;
    }
  }
}

function listToJsonItem(type: DartType, nullable: boolean, variable: string): string {
  switch (type.kind) {
    case 'primitive':
      if (type.name === 'DateTime') {
        return nullable ? `${variable}?.toIso8601String()` : `${variable}.toIso8601String()`;
      }
      return variable;
    case 'object':
      return nullable ? `${variable}?.toJson()` : `${variable}.toJson()`;
    case 'list': {
      const nestedItem = listToJsonItem(type.itemType, type.itemNullable, 'nestedItem');
      return nullable
        ? `${variable}?.map((nestedItem) => ${nestedItem}).toList()`
        : `${variable}.map((nestedItem) => ${nestedItem}).toList()`;
    }
    case 'map': {
      const nestedValue = mapToJsonValue(type.valueType, type.valueNullable, 'nestedValue');
      return nullable
        ? `${variable}?.map((nestedKey, nestedValue) => MapEntry(nestedKey, ${nestedValue}))`
        : `${variable}.map((nestedKey, nestedValue) => MapEntry(nestedKey, ${nestedValue}))`;
    }
  }
}

function mapToJsonValue(type: DartType, nullable: boolean, variable: string): string {
  switch (type.kind) {
    case 'primitive':
      return type.name === 'DateTime'
        ? (nullable ? `${variable}?.toIso8601String()` : `${variable}.toIso8601String()`)
        : variable;
    case 'object':
      return nullable ? `${variable}?.toJson()` : `${variable}.toJson()`;
    case 'list': {
      const item = listToJsonItem(type.itemType, type.itemNullable, 'item');
      return nullable
        ? `${variable}?.map((item) => ${item}).toList()`
        : `${variable}.map((item) => ${item}).toList()`;
    }
    case 'map': {
      const nested = mapToJsonValue(type.valueType, type.valueNullable, 'nestedValue');
      return nullable
        ? `${variable}?.map((nestedKey, nestedValue) => MapEntry(nestedKey, ${nested}))`
        : `${variable}.map((nestedKey, nestedValue) => MapEntry(nestedKey, ${nested}))`;
    }
  }
}

function renderToEntity(classSchema: ClassSchema, options: GeneratorOptions): string {
  const entityClass = `${classSchema.baseName}${options.entitySuffix}`;
  if (classSchema.fields.length === 0) {
    return `  ${entityClass} toEntity() {\n    return ${entityClass}();\n  }`;
  }

  const assignments = classSchema.fields
    .map((field) => `      ${field.name}: ${toEntityExpression(field.type, field.name, field.nullable)},`)
    .join('\n');
  return `  ${entityClass} toEntity() {\n    return ${entityClass}(\n${assignments}\n    );\n  }`;
}

function toEntityExpression(type: DartType, fieldName: string, nullable: boolean): string {
  switch (type.kind) {
    case 'primitive':
      return fieldName;
    case 'object':
      return nullable ? `${fieldName}?.toEntity()` : `${fieldName}.toEntity()`;
    case 'list': {
      if (!containsObject(type.itemType)) return fieldName;
      const item = listToEntityItem(type.itemType, type.itemNullable, 'item');
      return nullable
        ? `${fieldName}?.map((item) => ${item}).toList()`
        : `${fieldName}.map((item) => ${item}).toList()`;
    }
    case 'map': {
      if (!containsObject(type.valueType)) return fieldName;
      const value = mapToEntityValue(type.valueType, type.valueNullable, 'value');
      return nullable
        ? `${fieldName}?.map((key, value) => MapEntry(key, ${value}))`
        : `${fieldName}.map((key, value) => MapEntry(key, ${value}))`;
    }
  }
}

function listToEntityItem(type: DartType, nullable: boolean, variable: string): string {
  switch (type.kind) {
    case 'primitive':
      return variable;
    case 'object':
      return nullable ? `${variable}?.toEntity()` : `${variable}.toEntity()`;
    case 'list': {
      const nestedItem = listToEntityItem(type.itemType, type.itemNullable, 'nestedItem');
      return nullable
        ? `${variable}?.map((nestedItem) => ${nestedItem}).toList()`
        : `${variable}.map((nestedItem) => ${nestedItem}).toList()`;
    }
    case 'map': {
      if (!containsObject(type.valueType)) return variable;
      const nestedValue = mapToEntityValue(type.valueType, type.valueNullable, 'nestedValue');
      return nullable
        ? `${variable}?.map((nestedKey, nestedValue) => MapEntry(nestedKey, ${nestedValue}))`
        : `${variable}.map((nestedKey, nestedValue) => MapEntry(nestedKey, ${nestedValue}))`;
    }
  }
}

function mapToEntityValue(type: DartType, nullable: boolean, variable: string): string {
  switch (type.kind) {
    case 'primitive': return variable;
    case 'object': return nullable ? `${variable}?.toEntity()` : `${variable}.toEntity()`;
    case 'list': {
      const item = listToEntityItem(type.itemType, type.itemNullable, 'item');
      return nullable
        ? `${variable}?.map((item) => ${item}).toList()`
        : `${variable}.map((item) => ${item}).toList()`;
    }
    case 'map': {
      if (!containsObject(type.valueType)) return variable;
      const nested = mapToEntityValue(type.valueType, type.valueNullable, 'nestedValue');
      return `${variable}${nullable ? '?' : ''}.map((nestedKey, nestedValue) => MapEntry(nestedKey, ${nested}))`;
    }
  }
}

function containsObject(type: DartType): boolean {
  return type.kind === 'object'
    || (type.kind === 'list' && containsObject(type.itemType))
    || (type.kind === 'map' && containsObject(type.valueType));
}

function renderModelType(type: DartType, options: GeneratorOptions): string {
  switch (type.kind) {
    case 'primitive':
      return type.name;
    case 'object':
      return `${type.classBaseName}${options.nestedModelSuffix ?? options.modelSuffix}`;
    case 'list': {
      const itemType = renderModelType(type.itemType, options);
      const itemNullable = nullableMarker(type.itemNullable, type.itemType);
      return `List<${itemType}${itemNullable}>`;
    }
    case 'map': {
      const valueType = renderModelType(type.valueType, options);
      const valueNullable = nullableMarker(type.valueNullable, type.valueType);
      return `Map<String, ${valueType}${valueNullable}>`;
    }
  }
}

function nullableMarker(nullable: boolean, type: DartType): string {
  return nullable && !(type.kind === 'primitive' && type.name === 'dynamic') ? '?' : '';
}

function escapeSingleQuotes(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}
