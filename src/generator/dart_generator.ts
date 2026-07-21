import { parseJsonSchema } from './schema_parser';
import { GeneratedDartFiles, GeneratorOptions, ParserOptions } from './types';
import { renderEntityFile } from '../templates/entity_template';
import { renderModelFile } from '../templates/model_template';

export function generateDartFiles(
  jsonText: string,
  rootClassName: string,
  parserOptions: ParserOptions,
  generatorOptions: GeneratorOptions,
): GeneratedDartFiles {
  const schema = parseJsonSchema(jsonText, rootClassName, parserOptions);
  return {
    entity: renderEntityFile(schema, generatorOptions),
    model: renderModelFile(schema, generatorOptions),
  };
}
