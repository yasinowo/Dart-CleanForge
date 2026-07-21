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

  return `${[sdkImports.join('\n'), projectImports.join('\n')].filter(Boolean).join('\n\n')}\n\n`;
}

function renderModelClass(
  classSchema: ClassSchema,
  schema: ParsedSchema,
  options: GeneratorOptions,
): string {
  const className = `${classSchema.baseName}${options.modelSuffix}`;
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
    ? `\n\n${renderToJson(classSchema, schema, options)}`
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
      ? renderListFactory(classSchema, options, 'fromJson')
      : renderMapFactory(classSchema, options, 'fromJson');
  }

  const className = `${classSchema.baseName}${options.modelSuffix}`;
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
    return `  factory ${className}.fromJson({required String response}) {\n${jsonLine}\n\n    return ${className}.${helperName}(json);\n  }\n\n${helper}`;
  }

  if (classSchema.fields.length === 0) {
    return `  factory ${className}.fromJson({required String response}) {\n${jsonLine}\n\n    return ${className}();\n  }`;
  }

  const assignments = schema.rootKind === 'array'
    ? renderRootArrayAssignments(classSchema, options, '      ')
    : renderAssignments(classSchema, options, '      ');
  return `  factory ${className}.fromJson({required String response}) {\n${jsonLine}\n\n    return ${className}(\n${assignments}\n    );\n  }`;
}

function renderNestedFactory(classSchema: ClassSchema, options: GeneratorOptions): string {
  return renderMapFactory(classSchema, options, 'fromJson');
}

function renderMapFactory(
  classSchema: ClassSchema,
  options: GeneratorOptions,
  factoryName: string,
): string {
  const className = `${classSchema.baseName}${options.modelSuffix}`;
  if (classSchema.fields.length === 0) {
    return `  factory ${className}.${factoryName}(Map<String, dynamic> json) => ${className}();`;
  }

  const assignments = renderAssignments(classSchema, options, '        ');
  return `  factory ${className}.${factoryName}(Map<String, dynamic> json) => ${className}(\n${assignments}\n      );`;
}

function renderListFactory(
  classSchema: ClassSchema,
  options: GeneratorOptions,
  factoryName: string,
): string {
  const className = `${classSchema.baseName}${options.modelSuffix}`;
  if (classSchema.fields.length === 0) {
    return `  factory ${className}.${factoryName}(List<dynamic> json) => ${className}();`;
  }

  const assignments = renderRootArrayAssignments(classSchema, options, '        ');
  return `  factory ${className}.${factoryName}(List<dynamic> json) => ${className}(\n${assignments}\n      );`;
}

function renderAssignments(
  classSchema: ClassSchema,
  options: GeneratorOptions,
  indentation: string,
): string {
  return classSchema.fields
    .map((field) => `${indentation}${field.name}: ${fromJsonExpression(field, options)},`)
    .join('\n');
}

function renderRootArrayAssignments(
  classSchema: ClassSchema,
  options: GeneratorOptions,
  indentation: string,
): string {
  return classSchema.fields
    .map((field) => `${indentation}${field.name}: ${fromJsonTypeExpression(field.type, 'json', field.nullable, options)},`)
    .join('\n');
}

function fromJsonExpression(field: FieldSchema, options: GeneratorOptions): string {
  const access = `json['${escapeSingleQuotes(field.jsonKey)}']`;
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
      const parser = `${type.classBaseName}${options.modelSuffix}.fromJson(${mapValue})`;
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
      const parser = `${type.classBaseName}${options.modelSuffix}.fromJson(${variable} as Map<String, dynamic>)`;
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
  options: GeneratorOptions,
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
      const mapped = `${fieldName}.map((item) => ${item}).toList()`;
      return nullable ? `${fieldName}?.map((item) => ${item}).toList()` : mapped;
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
      const mapped = `${variable}.map((nestedItem) => ${nestedItem}).toList()`;
      return nullable ? `${variable}?.map((nestedItem) => ${nestedItem}).toList()` : mapped;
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
      if (!containsObject(type.itemType)) {
        return fieldName;
      }
      const item = listToEntityItem(type.itemType, type.itemNullable, 'item');
      const mapped = `${fieldName}.map((item) => ${item}).toList()`;
      return nullable ? `${fieldName}?.map((item) => ${item}).toList()` : mapped;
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
      const mapped = `${variable}.map((nestedItem) => ${nestedItem}).toList()`;
      return nullable ? `${variable}?.map((nestedItem) => ${nestedItem}).toList()` : mapped;
    }
  }
}

function containsObject(type: DartType): boolean {
  return type.kind === 'object' || (type.kind === 'list' && containsObject(type.itemType));
}

function renderModelType(type: DartType, options: GeneratorOptions): string {
  switch (type.kind) {
    case 'primitive':
      return type.name;
    case 'object':
      return `${type.classBaseName}${options.modelSuffix}`;
    case 'list': {
      const itemType = renderModelType(type.itemType, options);
      const itemNullable = nullableMarker(type.itemNullable, type.itemType);
      return `List<${itemType}${itemNullable}>`;
    }
  }
}

function nullableMarker(nullable: boolean, type: DartType): string {
  return nullable && !(type.kind === 'primitive' && type.name === 'dynamic') ? '?' : '';
}

function escapeSingleQuotes(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}
