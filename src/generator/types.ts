export type PrimitiveDartType = 'String' | 'int' | 'double' | 'bool' | 'DateTime' | 'dynamic';

export type DartType =
  | { kind: 'primitive'; name: PrimitiveDartType }
  | { kind: 'object'; classBaseName: string }
  | { kind: 'list'; itemType: DartType; itemNullable: boolean }
  | { kind: 'map'; valueType: DartType; valueNullable: boolean };

export interface FieldSchema {
  jsonKey: string;
  name: string;
  type: DartType;
  nullable: boolean;
  constructorRequired: boolean;
}

export interface ClassSchema {
  baseName: string;
  path: string;
  isRoot: boolean;
  fields: FieldSchema[];
}

export interface ParsedSchema {
  rootClass: ClassSchema;
  classes: ClassSchema[];
  rootKind: 'object' | 'array';
  rootArrayFieldName?: string;
}

export type SampleJsonMode = 'dataData' | 'root' | 'path';

export interface ParserOptions {
  nullableByDefault: boolean;
  objectFieldsNullable: boolean;
  listFieldsNullable: boolean;
  nestedDataFieldStyle: 'preserve' | 'prefixParent' | 'suffixParent';
  fieldNameOverrides: Record<string, string>;
  classNameOverrides: Record<string, string>;
  emptyListItemType: string;
  sampleJsonMode: SampleJsonMode;
  sampleJsonPath: string;
  inferDateTime: boolean;
  rootArrayFieldName: string;
  sortFieldsAlphabetically: boolean;
}

export interface GeneratorOptions {
  modelSuffix: string;
  nestedModelSuffix?: string;
  entitySuffix: string;
  rootParserMode: 'stringResponse' | 'map';
  useDataDataWrapper: boolean;
  dataWrapperFunction: string;
  entityImport: string;
  additionalModelImports?: string[];
  additionalEntityImports?: string[];
  dataConverterImport?: string;
  useConstConstructors: boolean;
  generateMapFactory: boolean;
  generateToJson: boolean;
  fileHeader: string;
}

export interface GeneratedDartFiles {
  model: string;
  entity: string;
}
