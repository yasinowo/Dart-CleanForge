import {
  ClassSchema,
  DartType,
  FieldSchema,
  ParsedSchema,
  ParserOptions,
  PrimitiveDartType,
} from './types';
import { singularize, toCamelCase, toPascalCase } from './naming';

type JsonObject = Record<string, unknown>;
const MISSING = Symbol('missing');
type MaybeMissing = unknown | typeof MISSING;

const genericClassKeys = new Set([
  'data',
  'details',
  'detail',
  'info',
  'meta',
  'metadata',
  'payload',
  'result',
]);

export function sanitizeJsonText(input: string): string {
  const text = input.replace(/^\uFEFF/, '').trim();
  let output = '';
  let inString = false;
  let escaped = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];

    if (inString) {
      output += char;
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      output += char;
      continue;
    }

    if (char === ',') {
      let lookAhead = index + 1;
      while (lookAhead < text.length && /\s/.test(text[lookAhead])) {
        lookAhead += 1;
      }
      if (text[lookAhead] === '}' || text[lookAhead] === ']') {
        continue;
      }
    }

    output += char;
  }

  return output;
}

export function parseJsonSchema(
  jsonText: string,
  rootClassName: string,
  options: ParserOptions,
): ParsedSchema {
  const sanitized = sanitizeJsonText(jsonText);
  let parsed: unknown;

  try {
    parsed = JSON.parse(sanitized) as unknown;
  } catch (error) {
    throw new Error(formatJsonError(error, sanitized));
  }

  const schemaRoot = selectSchemaRoot(parsed, options);
  const rootBaseName = toPascalCase(rootClassName);
  const builder = new SchemaBuilder(options);

  if (isJsonObject(schemaRoot)) {
    const rootClass = builder.buildClass(rootBaseName, rootBaseName, [schemaRoot], true);
    return { rootClass, classes: builder.classes, rootKind: 'object' };
  }

  if (Array.isArray(schemaRoot)) {
    const rootArrayFieldName = toCamelCase(options.rootArrayFieldName || 'items');
    const syntheticRoot: JsonObject = { [rootArrayFieldName]: schemaRoot };
    const rootClass = builder.buildClass(rootBaseName, rootBaseName, [syntheticRoot], true);
    const rootArrayField = rootClass.fields[0];
    if (rootArrayField) {
      rootArrayField.nullable = false;
      rootArrayField.constructorRequired = true;
    }
    return {
      rootClass,
      classes: builder.classes,
      rootKind: 'array',
      rootArrayFieldName,
    };
  }

  throw new Error('The selected schema root must be a JSON object or array.');
}

function selectSchemaRoot(parsed: unknown, options: ParserOptions): unknown {
  if (options.sampleJsonMode === 'root') {
    return parsed;
  }

  const path = options.sampleJsonPath.trim();
  if (!path) {
    if (options.sampleJsonMode === 'path') {
      throw new Error('sampleJsonPath is required when sampleJsonMode is "path".');
    }
    return parsed;
  }

  const selected = readJsonPath(parsed, path);
  if (!selected.found) {
    if (options.sampleJsonMode === 'dataData') {
      // The pasted sample may already be the object returned by dataData().
      return parsed;
    }
    throw new Error(`JSON path "${path}" was not found in the sample response.`);
  }

  if (!isJsonObject(selected.value) && !Array.isArray(selected.value)) {
    throw new Error(`JSON path "${path}" must point to an object or array to infer a Dart schema.`);
  }

  return selected.value;
}

function readJsonPath(root: unknown, path: string): { found: boolean; value?: unknown } {
  const segments = path
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .map((segment) => segment.trim())
    .filter(Boolean);

  let current: unknown = root;
  for (const segment of segments) {
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) {
        return { found: false };
      }
      current = current[index];
      continue;
    }

    if (!isJsonObject(current) || !Object.prototype.hasOwnProperty.call(current, segment)) {
      return { found: false };
    }
    current = current[segment];
  }

  return { found: true, value: current };
}

class SchemaBuilder {
  private readonly classesByPath = new Map<string, ClassSchema>();
  private readonly classNameOwners = new Map<string, string>();

  public constructor(private readonly options: ParserOptions) {}

  public get classes(): ClassSchema[] {
    return [...this.classesByPath.values()];
  }

  public buildClass(
    baseName: string,
    classPath: string,
    objects: JsonObject[],
    isRoot: boolean,
  ): ClassSchema {
    const existing = this.classesByPath.get(classPath);
    if (existing) {
      return existing;
    }

    const uniqueBaseName = this.reserveClassName(baseName, classPath);
    const schema: ClassSchema = {
      baseName: uniqueBaseName,
      path: classPath,
      isRoot,
      fields: [],
    };
    this.classesByPath.set(classPath, schema);

    const keys = collectKeys(objects, this.options.sortFieldsAlphabetically);
    schema.fields = keys.map((jsonKey) => this.buildField(schema, objects, jsonKey));
    return schema;
  }

  private buildField(parent: ClassSchema, objects: JsonObject[], jsonKey: string): FieldSchema {
    const values: MaybeMissing[] = objects.map((object) =>
      Object.prototype.hasOwnProperty.call(object, jsonKey) ? object[jsonKey] : MISSING,
    );
    const missing = values.some((value) => value === MISSING);
    const presentValues = values.filter((value): value is unknown => value !== MISSING);
    const hasNull = presentValues.some((value) => value === null);
    const nonNullValues = presentValues.filter((value) => value !== null);

    const inferred = this.inferType(parent, jsonKey, nonNullValues);
    const policyNullable = this.options.nullableByDefault
      || (inferred.kind === 'object' && this.options.objectFieldsNullable)
      || (inferred.kind === 'list' && this.options.listFieldsNullable);
    const nullable = inferred.kind === 'primitive' && inferred.name === 'dynamic'
      ? false
      : policyNullable || hasNull || missing;

    const constructorRequired = !missing && !policyNullable;

    return {
      jsonKey,
      name: this.resolveFieldName(parent, jsonKey),
      type: inferred,
      nullable,
      constructorRequired,
    };
  }

  private inferType(parent: ClassSchema, jsonKey: string, values: unknown[]): DartType {
    if (values.length === 0) {
      return primitive('dynamic');
    }

    const categories = new Set(values.map(valueCategory));

    if (categories.size === 1 && categories.has('object')) {
      const childObjects = values.filter(isJsonObject);
      const childPath = `${parent.path}.${jsonKey}`;
      const childBaseName = this.childClassName(parent, jsonKey, false, childPath);
      const childClass = this.buildClass(childBaseName, childPath, childObjects, false);
      return { kind: 'object', classBaseName: childClass.baseName };
    }

    if (categories.size === 1 && categories.has('array')) {
      const arrays = values.filter(Array.isArray) as unknown[][];
      const inferredItems = this.inferListItems(parent, jsonKey, arrays.flat());
      return {
        kind: 'list',
        itemType: inferredItems.type,
        itemNullable: inferredItems.nullable,
      };
    }

    if (categories.size === 1 && categories.has('string')) {
      const stringValues = values.filter((value): value is string => typeof value === 'string');
      if (this.options.inferDateTime && stringValues.every(isIsoDateTimeString)) {
        return primitive('DateTime');
      }
      return primitive('String');
    }
    if (categories.size === 1 && categories.has('boolean')) {
      return primitive('bool');
    }
    if (categories.size === 1 && categories.has('integer')) {
      return primitive('int');
    }
    if (
      categories.size > 0
      && [...categories].every((category) => category === 'integer' || category === 'double')
    ) {
      return primitive(categories.has('double') ? 'double' : 'int');
    }

    return primitive('dynamic');
  }

  private inferListItems(
    parent: ClassSchema,
    jsonKey: string,
    items: unknown[],
  ): { type: DartType; nullable: boolean } {
    const itemNullable = items.some((item) => item === null);
    const nonNullItems = items.filter((item) => item !== null);
    if (nonNullItems.length === 0) {
      return {
        type: primitive(normalizePrimitiveType(this.options.emptyListItemType)),
        nullable: itemNullable,
      };
    }

    const categories = new Set(nonNullItems.map(valueCategory));
    if (categories.size === 1 && categories.has('object')) {
      const childPath = `${parent.path}.${jsonKey}[]`;
      const childBaseName = this.childClassName(parent, jsonKey, true, childPath);
      const childClass = this.buildClass(
        childBaseName,
        childPath,
        nonNullItems.filter(isJsonObject),
        false,
      );
      return {
        type: { kind: 'object', classBaseName: childClass.baseName },
        nullable: itemNullable,
      };
    }

    if (categories.size === 1 && categories.has('array')) {
      const nestedArrays = nonNullItems.filter(Array.isArray) as unknown[][];
      const nested = this.inferListItems(parent, `${jsonKey}Item`, nestedArrays.flat());
      return {
        type: { kind: 'list', itemType: nested.type, itemNullable: nested.nullable },
        nullable: itemNullable,
      };
    }

    if (categories.size === 1 && categories.has('string')) {
      const stringValues = nonNullItems.filter((value): value is string => typeof value === 'string');
      return {
        type: primitive(
          this.options.inferDateTime && stringValues.every(isIsoDateTimeString)
            ? 'DateTime'
            : 'String',
        ),
        nullable: itemNullable,
      };
    }
    if (categories.size === 1 && categories.has('boolean')) {
      return { type: primitive('bool'), nullable: itemNullable };
    }
    if (categories.size === 1 && categories.has('integer')) {
      return { type: primitive('int'), nullable: itemNullable };
    }
    if ([...categories].every((category) => category === 'integer' || category === 'double')) {
      return {
        type: primitive(categories.has('double') ? 'double' : 'int'),
        nullable: itemNullable,
      };
    }

    return { type: primitive('dynamic'), nullable: itemNullable };
  }

  private childClassName(
    parent: ClassSchema,
    jsonKey: string,
    isList: boolean,
    childPath: string,
  ): string {
    const classKey = `${parent.baseName}.${jsonKey}`;
    const pathWithoutArrayMarker = childPath.replace(/\[\]$/, '');
    const override = this.options.classNameOverrides[childPath]
      ?? this.options.classNameOverrides[pathWithoutArrayMarker]
      ?? this.options.classNameOverrides[classKey];
    if (override) {
      return toPascalCase(override);
    }

    const keyForClass = isList ? singularize(jsonKey) : jsonKey;
    const keyClassName = toPascalCase(keyForClass);
    const normalizedKey = jsonKey.toLowerCase();
    const candidate = parent.isRoot && !genericClassKeys.has(normalizedKey)
      ? keyClassName
      : `${parent.baseName}${keyClassName}`;

    const owner = this.classNameOwners.get(candidate);
    if (!owner || owner === childPath) {
      return candidate;
    }

    const scopedCandidate = candidate.startsWith(parent.baseName)
      ? `${candidate}Nested`
      : `${parent.baseName}${candidate}`;
    if (!this.classNameOwners.has(scopedCandidate)) {
      return scopedCandidate;
    }

    let counter = 2;
    while (this.classNameOwners.has(`${scopedCandidate}${counter}`)) {
      counter += 1;
    }
    return `${scopedCandidate}${counter}`;
  }

  private reserveClassName(candidate: string, classPath: string): string {
    const owner = this.classNameOwners.get(candidate);
    if (!owner || owner === classPath) {
      this.classNameOwners.set(candidate, classPath);
      return candidate;
    }

    let counter = 2;
    while (this.classNameOwners.has(`${candidate}${counter}`)) {
      counter += 1;
    }
    const uniqueName = `${candidate}${counter}`;
    this.classNameOwners.set(uniqueName, classPath);
    return uniqueName;
  }

  private resolveFieldName(parent: ClassSchema, jsonKey: string): string {
    const fullKey = `${parent.path}.${jsonKey}`;
    const classKey = `${parent.baseName}.${jsonKey}`;
    const override = this.options.fieldNameOverrides[fullKey]
      ?? this.options.fieldNameOverrides[classKey];

    if (override) {
      return toCamelCase(override);
    }

    if (jsonKey.toLowerCase() === 'data' && !parent.isRoot) {
      if (this.options.nestedDataFieldStyle === 'prefixParent') {
        return toCamelCase(`${parent.baseName} data`);
      }
      if (this.options.nestedDataFieldStyle === 'suffixParent') {
        return toCamelCase(`data ${parent.baseName}`);
      }
    }

    return toCamelCase(jsonKey);
  }
}

function collectKeys(objects: JsonObject[], sortAlphabetically: boolean): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const object of objects) {
    for (const key of Object.keys(object)) {
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
    }
  }
  return sortAlphabetically ? [...keys].sort((a, b) => a.localeCompare(b)) : keys;
}

function valueCategory(value: unknown): string {
  if (Array.isArray(value)) {
    return 'array';
  }
  if (isJsonObject(value)) {
    return 'object';
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? 'integer' : 'double';
  }
  return typeof value;
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function primitive(name: PrimitiveDartType): DartType {
  return { kind: 'primitive', name };
}

function normalizePrimitiveType(value: string): PrimitiveDartType {
  return ['String', 'int', 'double', 'bool', 'DateTime', 'dynamic'].includes(value)
    ? value as PrimitiveDartType
    : 'dynamic';
}

function isIsoDateTimeString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}(?:[T ][0-2]\d:[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-][0-2]\d:?\d{2})?)?$/.test(value)) {
    return false;
  }
  return !Number.isNaN(Date.parse(value));
}

function formatJsonError(error: unknown, sanitized: string): string {
  const message = error instanceof Error ? error.message : String(error);
  const positionMatch = message.match(/position\s+(\d+)/i);
  if (!positionMatch) {
    return `Invalid JSON: ${message}`;
  }

  const position = Number(positionMatch[1]);
  const before = sanitized.slice(0, position);
  const line = before.split('\n').length;
  const lastNewLine = before.lastIndexOf('\n');
  const column = position - lastNewLine;
  return `Invalid JSON at line ${line}, column ${column}: ${message}`;
}
