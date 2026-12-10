import { toCamelCase, toPascalCase } from '../generator/naming';
import { ClassSchema, DartType, FieldSchema, ParsedSchema, PrimitiveDartType } from '../generator/types';
import { OpenApiDocument } from './openapi';

type JsonRecord = Record<string, unknown>;

/** Build the same intermediate schema used by the JSON generator, but from OpenAPI contracts. */
/** Resolve local references and flatten allOf composition for a schema. */
export function resolveOpenApiSchema(document: OpenApiDocument, schema: unknown): JsonRecord | undefined {
  const resolved = resolveSchema(document, schema);
  if (!isRecord(resolved)) return undefined;
  return mergeComposedSchema(resolved, document);
}

export function parseOpenApiResponseSchema(
  document: OpenApiDocument,
  inputSchema: unknown,
  rootBaseName: string,
): ParsedSchema | undefined {
  if (!isRecord(inputSchema)) return undefined;

  const resolvedRoot = resolveSchema(document, inputSchema);
  if (!isRecord(resolvedRoot)) return undefined;

  const builder = new OpenApiSchemaBuilder(document);
  const rootName = toPascalCase(rootBaseName);

  if (schemaType(resolvedRoot) === 'array') {
    const itemSchema = isRecord(resolvedRoot.items) ? resolvedRoot.items : {};
    const itemType = builder.buildType(itemSchema, `${rootName}.data`, `${rootName}Data`);
    const rootClass: ClassSchema = {
      baseName: rootName,
      path: `${rootName}#root`,
      isRoot: true,
      fields: [{
        jsonKey: 'data',
        name: 'data',
        type: { kind: 'list', itemType, itemNullable: schemaIsNullable(document, itemSchema) },
        nullable: false,
        constructorRequired: true,
      }],
    };
    builder.addRoot(rootClass);
    return {
      rootClass,
      classes: [rootClass, ...builder.classes.filter((item) => item !== rootClass)],
      rootKind: 'array',
      rootArrayFieldName: 'data',
    };
  }

  if (schemaType(resolvedRoot) === 'object' || isRecord(resolvedRoot.properties) || hasComposition(resolvedRoot)) {
    const rootClass = builder.buildClass(rootName, inputSchema.$ref ? String(inputSchema.$ref) : `${rootName}#root`, resolvedRoot, true);
    return { rootClass, classes: builder.classes, rootKind: 'object' };
  }

  return undefined;
}

class OpenApiSchemaBuilder {
  private readonly classesByPath = new Map<string, ClassSchema>();
  private readonly classNameOwners = new Map<string, string>();

  constructor(private readonly document: OpenApiDocument) {}

  get classes(): ClassSchema[] {
    return [...this.classesByPath.values()];
  }

  addRoot(root: ClassSchema): void {
    this.classesByPath.set(root.path, root);
    this.classNameOwners.set(root.baseName, root.path);
  }

  buildClass(baseName: string, schemaPath: string, input: JsonRecord, isRoot: boolean): ClassSchema {
    const existing = this.classesByPath.get(schemaPath);
    if (existing) return existing;

    const resolved = resolveSchema(this.document, input);
    if (!isRecord(resolved)) {
      return this.createEmptyClass(baseName, schemaPath, isRoot);
    }

    const className = this.reserveClassName(baseName, schemaPath);
    const result: ClassSchema = { baseName: className, path: schemaPath, isRoot, fields: [] };
    // Register before visiting fields to break recursive $ref cycles.
    this.classesByPath.set(schemaPath, result);

    const merged = mergeComposedSchema(resolved, this.document);
    const properties = isRecord(merged.properties) ? merged.properties : {};
    const usedFieldNames = new Set<string>();
    result.fields = Object.entries(properties).map(([jsonKey, rawProperty]) => {
      const property = isRecord(rawProperty) ? rawProperty : {};
      const type = this.buildType(property, `${schemaPath}.${jsonKey}`, `${className}${toPascalCase(jsonKey)}`);
      // Property presence (`required`) and value nullability (`nullable` / `x-nullable`)
      // are separate OpenAPI concepts. In addition, this backend sometimes returns an
      // entire nested object as null even when its schema omits nullable:true. Treat an
      // object property as nullable when every declared child property is nullable.
      const nullable = schemaIsNullable(this.document, property)
        || (type.kind === 'object' && objectHasOnlyNullableProperties(this.document, property));
      const baseFieldName = toCamelCase(jsonKey);
      let fieldName = baseFieldName;
      let suffix = 2;
      while (usedFieldNames.has(fieldName)) fieldName = `${baseFieldName}${suffix++}`;
      usedFieldNames.add(fieldName);
      const field: FieldSchema = {
        jsonKey,
        name: fieldName,
        type,
        nullable,
        // The reference architecture uses required named constructor arguments, even for nullable values.
        constructorRequired: true,
      };
      return field;
    });

    return result;
  }

  buildType(input: JsonRecord, schemaPath: string, suggestedName: string): DartType {
    const resolved = resolveSchema(this.document, input);
    if (!isRecord(resolved)) return primitive('dynamic');

    if (Array.isArray(resolved.enum)) {
      return primitive(mapPrimitiveType(schemaType(resolved), resolved.format));
    }

    const type = schemaType(resolved);
    if (Array.isArray(resolved.oneOf) || Array.isArray(resolved.anyOf)) {
      return primitive('dynamic');
    }

    if (type === 'array') {
      const item = isRecord(resolved.items) ? resolved.items : {};
      return {
        kind: 'list',
        itemType: this.buildType(item, `${schemaPath}[]`, `${suggestedName}Item`),
        itemNullable: schemaIsNullable(this.document, item),
      };
    }

    if (type === 'object' || isRecord(resolved.properties) || hasComposition(resolved)) {
      const properties = mergeComposedSchema(resolved, this.document).properties;
      if (!isRecord(properties) || Object.keys(properties).length === 0) {
        if (resolved.additionalProperties !== undefined) {
          const additionalSchema = isRecord(resolved.additionalProperties)
            ? resolved.additionalProperties
            : undefined;
          return {
            kind: 'map',
            valueType: additionalSchema
              ? this.buildType(additionalSchema, `${schemaPath}.*`, `${suggestedName}Value`)
              : primitive('dynamic'),
            valueNullable: additionalSchema ? schemaIsNullable(this.document, additionalSchema) : true,
          };
        }
        return primitive('dynamic');
      }
      const className = suggestedName;
      const classPath = typeof input.$ref === 'string' ? input.$ref : schemaPath;
      const nested = this.buildClass(className, classPath, resolved, false);
      return { kind: 'object', classBaseName: nested.baseName };
    }

    return primitive(mapPrimitiveType(type, resolved.format));
  }

  private createEmptyClass(baseName: string, schemaPath: string, isRoot: boolean): ClassSchema {
    const result: ClassSchema = {
      baseName: this.reserveClassName(baseName, schemaPath),
      path: schemaPath,
      isRoot,
      fields: [],
    };
    this.classesByPath.set(schemaPath, result);
    return result;
  }

  private reserveClassName(baseName: string, schemaPath: string): string {
    const normalized = toPascalCase(baseName);
    const owner = this.classNameOwners.get(normalized);
    if (!owner || owner === schemaPath) {
      this.classNameOwners.set(normalized, schemaPath);
      return normalized;
    }
    let suffix = 2;
    while (this.classNameOwners.has(`${normalized}${suffix}`)) suffix += 1;
    const unique = `${normalized}${suffix}`;
    this.classNameOwners.set(unique, schemaPath);
    return unique;
  }
}

function resolveSchema(document: OpenApiDocument, input: unknown, visited = new Set<string>()): unknown {
  if (!isRecord(input) || typeof input.$ref !== 'string') return input;
  const reference = input.$ref;
  if (visited.has(reference)) return input;
  visited.add(reference);
  const target = resolveLocalReference(document, reference);
  if (!isRecord(target)) return input;
  const siblings = Object.fromEntries(Object.entries(input).filter(([key]) => key !== '$ref'));
  return resolveSchema(document, { ...target, ...siblings }, visited);
}

export function resolveLocalReference(document: OpenApiDocument, reference: string): unknown {
  if (!reference.startsWith('#/')) return undefined;
  const segments = reference.slice(2).split('/').map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'));
  let current: unknown = document;
  for (const segment of segments) {
    if (!isRecord(current)) return undefined;
    current = current[segment];
  }
  return current;
}

function mergeComposedSchema(schema: JsonRecord, document: OpenApiDocument): JsonRecord {
  return mergeComposedSchemaRecursive(schema, document, new Set<string>(), new Set<object>());
}

function mergeComposedSchemaRecursive(
  schema: JsonRecord,
  document: OpenApiDocument,
  visitedRefs: Set<string>,
  visitedObjects: Set<object>,
): JsonRecord {
  if (visitedObjects.has(schema)) return schema;
  visitedObjects.add(schema);

  const merged: JsonRecord = { ...schema };
  const properties: JsonRecord = isRecord(schema.properties) ? { ...schema.properties } : {};
  let hasRequiredMetadata = Array.isArray(schema.required);
  const required = new Set<string>(
    hasRequiredMetadata
      ? (schema.required as unknown[]).filter((value): value is string => typeof value === 'string')
      : [],
  );

  if (Array.isArray(schema.allOf)) {
    for (const part of schema.allOf) {
      const reference = isRecord(part) && typeof part.$ref === 'string' ? part.$ref : undefined;
      if (reference && visitedRefs.has(reference)) continue;
      const nextVisitedRefs = new Set(visitedRefs);
      if (reference) nextVisitedRefs.add(reference);

      const resolvedPart = isRecord(part) ? resolveSchema(document, part, new Set(visitedRefs)) : {};
      const partSchema = isRecord(resolvedPart)
        ? mergeComposedSchemaRecursive(resolvedPart, document, nextVisitedRefs, visitedObjects)
        : {};
      const partProperties = isRecord(partSchema.properties) ? partSchema.properties : {};
      Object.assign(properties, partProperties);
      if (Array.isArray(partSchema.required)) {
        hasRequiredMetadata = true;
        for (const name of partSchema.required) if (typeof name === 'string') required.add(name);
      }
      for (const [key, value] of Object.entries(partSchema)) {
        if (key !== '$ref' && key !== 'allOf' && key !== 'properties' && key !== 'required' && merged[key] === undefined) {
          merged[key] = value;
        }
      }
    }
  }

  merged.properties = properties;
  // Preserve the distinction between an omitted `required` declaration and an
  // explicitly empty one. This matters when nullable metadata is the only
  // nullability contract supplied by Swagger generators.
  if (hasRequiredMetadata) merged.required = [...required];
  else delete merged.required;
  return merged;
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

function isNullable(schema: JsonRecord): boolean {
  // OpenAPI 3 uses `nullable`; Swagger 2 commonly uses the vendor extension
  // `x-nullable`. OpenAPI 3.1 expresses nullability as a JSON Schema type union.
  return schema.nullable === true
    || schema['x-nullable'] === true
    || (Array.isArray(schema.type) && schema.type.includes('null'));
}


/**
 * Backend-compatibility rule: a nested object whose every declared property is
 * nullable is also treated as nullable. This handles APIs that serialize the
 * whole object as null even though the OpenAPI property itself omits nullable.
 * Empty objects are deliberately excluded to avoid vacuous truth.
 */
function objectHasOnlyNullableProperties(
  document: OpenApiDocument,
  schema: unknown,
  visitedRefs = new Set<string>(),
): boolean {
  const reference = isRecord(schema) && typeof schema.$ref === 'string' ? schema.$ref : undefined;
  if (reference && visitedRefs.has(reference)) return false;
  const nextVisitedRefs = new Set(visitedRefs);
  if (reference) nextVisitedRefs.add(reference);

  const resolved = resolveSchema(document, schema);
  if (!isRecord(resolved) || schemaType(resolved) !== 'object') return false;
  const merged = mergeComposedSchema(resolved, document);
  const properties = isRecord(merged.properties) ? Object.entries(merged.properties) : [];
  if (properties.length === 0) return false;

  return properties.every(([, childSchema]) => {
    const child = resolveSchema(document, childSchema);
    if (!isRecord(child)) return false;
    if (isNullable(child)) return true;
    return objectHasOnlyNullableProperties(document, child, nextVisitedRefs);
  });
}

function schemaIsNullable(document: OpenApiDocument, schema: unknown): boolean {
  const resolved = resolveSchema(document, schema);
  return isRecord(resolved) && isNullable(resolved);
}

function hasComposition(schema: JsonRecord): boolean {
  return Array.isArray(schema.allOf);
}

function mapPrimitiveType(type: string | undefined, format: unknown): PrimitiveDartType {
  switch (type) {
    case 'string': return 'String';
    case 'integer': return 'int';
    case 'number': return 'double';
    case 'boolean': return 'bool';
    default:
      if (format === 'int64' || format === 'int32') return 'int';
      if (format === 'float' || format === 'double') return 'double';
      return 'dynamic';
  }
}

function primitive(name: PrimitiveDartType): DartType {
  return { kind: 'primitive', name };
}


function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
