const dartReservedWords = new Set([
  'abstract', 'as', 'assert', 'async', 'await', 'base', 'break', 'case',
  'catch', 'class', 'const', 'continue', 'covariant', 'default', 'deferred',
  'do', 'dynamic', 'else', 'enum', 'export', 'extends', 'extension', 'external',
  'factory', 'false', 'final', 'finally', 'for', 'Function', 'get', 'hashCode', 'hide',
  'if', 'implements', 'import', 'in', 'interface', 'is', 'late', 'library',
  'mixin', 'new', 'noSuchMethod', 'null', 'of', 'on', 'operator', 'part', 'required', 'rethrow',
  'return', 'runtimeType', 'sealed', 'set', 'show', 'static', 'super', 'switch', 'sync',
  'this', 'throw', 'toString', 'true', 'try', 'typedef', 'var', 'void', 'when', 'while',
  'with', 'yield'
]);

export function splitWords(value: string): string[] {
  return value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
}

export function toPascalCase(value: string): string {
  const words = splitWords(value);
  const result = words.map(capitalize).join('');
  return safeDartIdentifier(ensureIdentifierStart(result || 'Generated'));
}

export function toCamelCase(value: string): string {
  const words = splitWords(value);
  const [first = 'value', ...rest] = words;
  const result = first + rest.map(capitalize).join('');
  return safeDartIdentifier(ensureIdentifierStart(result));
}

export function toSnakeCase(value: string): string {
  const words = splitWords(value);
  return words.length > 0 ? words.join('_') : 'generated';
}

export function singularize(value: string): string {
  const lower = value.toLowerCase();
  if (lower.endsWith('ies') && value.length > 3) {
    return `${value.slice(0, -3)}y`;
  }
  if (lower.endsWith('sses')) {
    return value.slice(0, -2);
  }
  if (lower.endsWith('ses') || lower.endsWith('xes') || lower.endsWith('zes')) {
    return value.slice(0, -2);
  }
  if (lower.endsWith('s') && !lower.endsWith('ss') && value.length > 1) {
    return value.slice(0, -1);
  }
  return value;
}

export function safeDartIdentifier(value: string): string {
  return dartReservedWords.has(value) ? `${value}Value` : value;
}

function capitalize(value: string): string {
  return value.length === 0 ? value : value[0].toUpperCase() + value.slice(1);
}

function ensureIdentifierStart(value: string): string {
  return /^[A-Za-z_]/.test(value) ? value : `value${value}`;
}

export function toModelFileName(value: string): string {
  return `${toSnakeCase(value)}_model.dart`;
}

export function toEntityFileName(value: string): string {
  return `${toSnakeCase(value)}_entity.dart`;
}
