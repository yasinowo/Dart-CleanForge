import { ClassSchema, DartType, GeneratorOptions, ParsedSchema } from '../generator/types';

export function renderEntityFile(schema: ParsedSchema, options: GeneratorOptions): string {
  const header = renderFileHeader(options.fileHeader);
  const imports = [...new Set(options.additionalEntityImports ?? [])]
    .map((value) => `import '${value}';`)
    .join('\n');
  const classes = schema.classes
    .map((classSchema) => renderEntityClass(classSchema, options))
    .join('\n\n');
  return `${header}${imports ? `${imports}\n\n` : ''}${classes}\n`;
}

function renderFileHeader(value: string): string {
  const header = value.trim();
  return header ? `${header}\n\n` : '';
}

function renderEntityClass(classSchema: ClassSchema, options: GeneratorOptions): string {
  const className = `${classSchema.baseName}${options.entitySuffix}`;
  const fields = classSchema.fields
    .map((field) => `  final ${renderType(field.type, options)}${nullableMarker(field.nullable, field.type)} ${field.name};`)
    .join('\n');
  const constructorFields = classSchema.fields
    .map((field) => `    ${field.constructorRequired ? 'required ' : ''}this.${field.name},`)
    .join('\n');
  const constructorPrefix = options.useConstConstructors ? 'const ' : '';

  if (classSchema.fields.length === 0) {
    return `class ${className} {\n  ${constructorPrefix}${className}();\n}`;
  }

  return `class ${className} {\n${fields}\n\n  ${constructorPrefix}${className}({\n${constructorFields}\n  });\n}`;
}

function renderType(type: DartType, options: GeneratorOptions): string {
  switch (type.kind) {
    case 'primitive':
      return type.name;
    case 'object':
      return `${type.classBaseName}${options.entitySuffix}`;
    case 'list': {
      const itemType = renderType(type.itemType, options);
      const itemNullable = nullableMarker(type.itemNullable, type.itemType);
      return `List<${itemType}${itemNullable}>`;
    }
    case 'map': {
      const valueType = renderType(type.valueType, options);
      const valueNullable = nullableMarker(type.valueNullable, type.valueType);
      return `Map<String, ${valueType}${valueNullable}>`;
    }
  }
}

function nullableMarker(nullable: boolean, type: DartType): string {
  return nullable && !(type.kind === 'primitive' && type.name === 'dynamic') ? '?' : '';
}
