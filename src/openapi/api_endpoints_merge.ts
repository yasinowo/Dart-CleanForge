import { extractDartClassMember } from './safe_merge';

export interface ApiEndpointsPatch {
  relativePath: string;
  rootClassName: string;
  featureClassName: string;
  accessorName: string;
  accessorDeclaration: string;
  featureConstructor: string;
  imports?: string[];
  members: string[];
  /** Previous generated form, used only to safely migrate unmodified legacy members. */
  legacyMembers?: string[];
}

export interface ApiEndpointsMergeResult {
  content: string;
  addedAccessor: boolean;
  addedFeatureClass: boolean;
  addedMembers: string[];
  updatedMembers: string[];
  preservedMembers: string[];
  error?: string;
}

export function mergeApiEndpointsSource(source: string, patch: ApiEndpointsPatch): ApiEndpointsMergeResult {
  let content = source;
  const initialRoot = findClassBody(content, patch.rootClassName);
  if (!initialRoot) {
    return {
      content: source,
      addedAccessor: false,
      addedFeatureClass: false,
      addedMembers: [],
      updatedMembers: [],
      preservedMembers: [],
      error: `Could not find class ${patch.rootClassName}.`,
    };
  }

  content = mergeDartImports(content, patch.imports ?? []);
  const root = findClassBody(content, patch.rootClassName);
  if (!root) {
    return {
      content: source,
      addedAccessor: false,
      addedFeatureClass: false,
      addedMembers: [],
      updatedMembers: [],
      preservedMembers: [],
      error: `Could not find class ${patch.rootClassName} after merging imports.`,
    };
  }

  let addedAccessor = false;
  const rootBody = content.slice(root.open + 1, root.close);
  if (!hasAccessor(rootBody, patch.accessorName)) {
    const insertion = `\n  ${patch.accessorDeclaration.trim()}\n`;
    content = `${content.slice(0, root.close)}${insertion}${content.slice(root.close)}`;
    addedAccessor = true;
  }

  let feature = findClassBody(content, patch.featureClassName);
  let addedFeatureClass = false;
  if (!feature) {
    const classSource = `\n\nfinal class ${patch.featureClassName} {\n  ${patch.featureConstructor.trim()}\n${patch.members.length > 0 ? `\n${patch.members.map(indentMember).join('\n\n')}\n` : ''}}\n`;
    content = `${content.replace(/\s*$/, '')}${classSource}`;
    feature = findClassBody(content, patch.featureClassName);
    addedFeatureClass = true;
  }

  if (!feature) {
    return {
      content: source,
      addedAccessor,
      addedFeatureClass,
      addedMembers: [],
      updatedMembers: [],
      preservedMembers: [],
      error: `Could not create class ${patch.featureClassName}.`,
    };
  }

  const addedMembers: string[] = [];
  const updatedMembers: string[] = [];
  const preservedMembers: string[] = [];
  if (!addedFeatureClass) {
    let body = content.slice(feature.open + 1, feature.close);
    for (const member of patch.members) {
      const name = endpointMemberName(member);
      if (!name) continue;
      if (hasMember(body, name)) {
        const legacyMember = patch.legacyMembers?.find((candidate) => endpointMemberName(candidate) === name);
        const currentMember = legacyMember
          ? extractDartClassMember(content, patch.featureClassName, name)
          : undefined;
        if (legacyMember && currentMember
          && normalizeDartMember(currentMember) === normalizeDartMember(legacyMember)) {
          const currentIndex = body.indexOf(currentMember);
          if (currentIndex >= 0) {
            body = `${body.slice(0, currentIndex)}${indentMember(member)}\n${body.slice(currentIndex + currentMember.length)}`;
            updatedMembers.push(name);
            continue;
          }
        }
        preservedMembers.push(name);
        continue;
      }
      body = `${body.replace(/\s*$/, '')}\n\n${indentMember(member)}\n`;
      addedMembers.push(name);
    }
    content = `${content.slice(0, feature.open + 1)}${body}${content.slice(feature.close)}`;
  } else {
    addedMembers.push(...patch.members.map(endpointMemberName).filter((value): value is string => Boolean(value)));
  }

  return { content, addedAccessor, addedFeatureClass, addedMembers, updatedMembers, preservedMembers };
}

function normalizeDartMember(value: string): string {
  let result = '';
  let quote = '';
  let triple = false;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index] ?? '';
    const next = value[index + 1] ?? '';
    const third = value[index + 2] ?? '';
    if (lineComment) {
      if (char === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') { blockComment = false; index += 1; }
      continue;
    }
    if (quote) {
      result += char;
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (triple && char === quote && next === quote && third === quote) {
        result += next + third;
        index += 2;
        quote = '';
        triple = false;
      } else if (!triple && char === quote) quote = '';
      continue;
    }
    if (char === '/' && next === '/') { lineComment = true; index += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; index += 1; continue; }
    if (char === "'" || char === '"') {
      quote = char;
      triple = next === char && third === char;
      result += char;
      if (triple) { result += next + third; index += 2; }
      continue;
    }
    if (!/\s/.test(char)) result += char;
  }
  return result;
}

function mergeDartImports(source: string, requestedImports: string[]): string {
  const imports = [...new Set(requestedImports.map((value) => value.trim()).filter(Boolean))];
  if (imports.length === 0) return source;

  const existing = new Set<string>();
  const importPattern = /^import\s+(['"])([^'"]+)\1[^;]*;/gm;
  for (const match of source.matchAll(importPattern)) {
    if (match[2]) existing.add(match[2]);
  }
  const missing = imports.filter((value) => {
    const match = value.match(/^import\s+(['"])([^'"]+)\1/);
    return Boolean(match && !existing.has(match[2]!));
  });
  if (missing.length === 0) return source;

  const importLines = [...source.matchAll(/^import\s+[^;]+;[ \t]*$/gm)];
  if (importLines.length > 0) {
    const last = importLines[importLines.length - 1]!;
    const insertion = last.index! + last[0].length;
    return `${source.slice(0, insertion)}\n${missing.join('\n')}${source.slice(insertion)}`;
  }

  const library = /^library\s+[^;]+;[ \t]*$/m.exec(source);
  if (library && library.index !== undefined) {
    const insertion = library.index + library[0].length;
    return `${source.slice(0, insertion)}\n\n${missing.join('\n')}${source.slice(insertion)}`;
  }
  return `${missing.join('\n')}\n\n${source}`;
}

function hasAccessor(body: string, accessorName: string): boolean {
  const masked = maskDartNonCode(body);
  return new RegExp(`\\b(?:static\\s+)?(?:const|final)\\s+[A-Za-z_$][\\w$<>?,.]*\\s+${escapeRegex(accessorName)}\\b`).test(masked);
}

function hasMember(body: string, memberName: string): boolean {
  const masked = maskDartNonCode(body);
  const method = new RegExp(`\\b${escapeRegex(memberName)}\\s*\\(`);
  const getter = new RegExp(`\\bget\\s+${escapeRegex(memberName)}\\b`);
  return method.test(masked) || getter.test(masked);
}

function endpointMemberName(member: string): string | undefined {
  const getter = member.match(/\bget\s+([A-Za-z_$][\w$]*)\b/);
  if (getter) return getter[1];
  const beforeParen = member.slice(0, member.indexOf('('));
  return beforeParen.match(/([A-Za-z_$][\w$]*)\s*$/)?.[1];
}

function indentMember(member: string): string {
  return member.trim().split('\n').map((line) => `  ${line}`).join('\n');
}

function findClassBody(source: string, className: string): { open: number; close: number } | undefined {
  const searchable = maskDartNonCode(source);
  const declaration = new RegExp(`\\bclass\\s+${escapeRegex(className)}\\b[^\\{]*\\{`, 'm');
  const match = declaration.exec(searchable);
  if (!match) return undefined;
  const open = searchable.indexOf('{', match.index);
  const close = findMatchingBrace(source, open);
  return close >= 0 ? { open, close } : undefined;
}

function findMatchingBrace(source: string, open: number): number {
  const masked = maskDartNonCode(source);
  let depth = 0;
  for (let index = open; index < masked.length; index += 1) {
    if (masked[index] === '{') depth += 1;
    else if (masked[index] === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function maskDartNonCode(source: string): string {
  const chars = source.split('');
  let index = 0;
  let quote = '';
  let triple = false;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  const blank = (position: number) => {
    if (chars[position] !== '\n' && chars[position] !== '\r') chars[position] = ' ';
  };
  while (index < chars.length) {
    const char = source[index] ?? '';
    const next = source[index + 1] ?? '';
    const third = source[index + 2] ?? '';
    if (lineComment) {
      blank(index);
      if (char === '\n') lineComment = false;
      index += 1;
      continue;
    }
    if (blockComment) {
      blank(index);
      if (char === '*' && next === '/') {
        blank(index + 1);
        blockComment = false;
        index += 2;
      } else index += 1;
      continue;
    }
    if (quote) {
      blank(index);
      if (escaped) {
        escaped = false;
        index += 1;
        continue;
      }
      if (char === '\\') {
        escaped = true;
        index += 1;
        continue;
      }
      if (triple && char === quote && next === quote && third === quote) {
        blank(index + 1); blank(index + 2);
        quote = '';
        triple = false;
        index += 3;
        continue;
      }
      if (!triple && char === quote) quote = '';
      index += 1;
      continue;
    }
    if (char === '/' && next === '/') {
      blank(index); blank(index + 1);
      lineComment = true;
      index += 2;
      continue;
    }
    if (char === '/' && next === '*') {
      blank(index); blank(index + 1);
      blockComment = true;
      index += 2;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      triple = next === char && third === char;
      blank(index);
      if (triple) { blank(index + 1); blank(index + 2); }
      index += triple ? 3 : 1;
      continue;
    }
    index += 1;
  }
  return chars.join('');
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
