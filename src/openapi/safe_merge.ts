import * as crypto from 'crypto';

export interface MergeResult {
  content: string;
  added: string[];
  updated: string[];
  skipped: string[];
  conflicts: string[];
  error?: string;
}

export function isUnmodifiedGeneratedFile(currentHash: string, lastGeneratedHash?: string): boolean {
  return Boolean(lastGeneratedHash && currentHash === lastGeneratedHash);
}

/** Add missing members and update only members whose current source still matches the last generated snapshot. */
export function mergeDartClassMembers(
  existing: string,
  className: string,
  imports: string[],
  members: string[],
  previousMemberHashes: Record<string, string> = {},
  previousTemplateHashes: Record<string, string> = {},
): MergeResult {
  let content = addImports(existing, imports);
  const classRange = findClassBody(content, className);
  if (!classRange) {
    return { content: existing, added: [], updated: [], skipped: [], conflicts: [], error: `Could not find class ${className}.` };
  }

  const added: string[] = [];
  const updated: string[] = [];
  const skipped: string[] = [];
  const conflicts: string[] = [];
  let body = content.slice(classRange.open + 1, classRange.close);

  for (const member of members) {
    const name = memberName(member);
    if (!name) {
      skipped.push('Unrecognized generated member');
      conflicts.push('Unrecognized generated member');
      continue;
    }

    const range = findTopLevelMemberRange(body, name);
    if (range) {
      const currentMember = body.slice(range.start, range.end);
      const previousHash = previousMemberHashes[name];
      const previousTemplateHash = previousTemplateHashes[name];
      if (!previousHash || hashDartMember(currentMember) !== previousHash) {
        skipped.push(name);
        conflicts.push(name);
        continue;
      }

      const nextTemplateHash = hashDartMember(`${member.trimEnd()}\n`);
      if (previousTemplateHash === nextTemplateHash) {
        skipped.push(name);
        continue;
      }

      body = `${body.slice(0, range.start)}${member.trimEnd()}\n${body.slice(range.end)}`;
      updated.push(name);
      continue;
    }

    const separator = body.trim().length > 0 ? '\n\n' : '\n';
    body = `${body.replace(/\s*$/, '')}${separator}${member.trimEnd()}\n`;
    added.push(name);
  }

  content = `${content.slice(0, classRange.open + 1)}${body}${content.slice(classRange.close)}`;
  return { content, added, updated, skipped, conflicts };
}

/** Hash a method as it appears in the current Dart file, including formatting. */
export function hashDartMember(member: string): string {
  return crypto.createHash('sha256').update(member).digest('hex');
}

/** Extract a named top-level method from a Dart class. */
export function extractDartClassMember(source: string, className: string, methodName: string): string | undefined {
  const classRange = findClassBody(source, className);
  if (!classRange) return undefined;
  const body = source.slice(classRange.open + 1, classRange.close);
  const range = findTopLevelMemberRange(body, methodName);
  return range ? body.slice(range.start, range.end) : undefined;
}

/** Append new DI registrations inside an existing method without changing its current statements. */
export function mergeDartMethodBody(
  existing: string,
  className: string,
  methodName: string,
  imports: string[],
  statements: string[],
): MergeResult {
  let content = addImports(existing, imports);
  const classRange = findClassBody(content, className);
  if (!classRange) {
    return { content: existing, added: [], updated: [], skipped: [], conflicts: [], error: `Could not find class ${className}.` };
  }
  const methodRange = findMethodBody(content, classRange.open + 1, classRange.close, methodName);
  if (!methodRange) {
    return { content: existing, added: [], updated: [], skipped: [], conflicts: [], error: `Could not find ${methodName}() in ${className}.` };
  }

  let body = content.slice(methodRange.open + 1, methodRange.close);
  const added: string[] = [];
  const skipped: string[] = [];
  for (const statement of statements) {
    const identity = statementIdentity(statement);
    if (identity && new RegExp(`Get\\.(?:lazyPut|put|putAsync)<${escapeRegex(identity)}>\\s*\\(`).test(maskDartNonCode(body))) {
      skipped.push(identity);
      continue;
    }
    body = `${body.replace(/\s*$/, '')}\n${statement.trimEnd()}\n`;
    added.push(identity ?? statement.trim());
  }
  content = `${content.slice(0, methodRange.open + 1)}${body}${content.slice(methodRange.close)}`;
  return { content, added, updated: [], skipped, conflicts: skipped.filter((name) => name !== 'Unrecognized generated member') };
}

export function addImports(source: string, imports: string[]): string {
  const missing = [...new Set(imports)].filter((entry) => !new RegExp(`^\\s*${escapeRegex(entry)}\\s*$`, 'm').test(source));
  if (missing.length === 0) return source;

  const lines = source.split('\n');
  let lastImport = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (/^\s*(import|export)\s+['"][^'"]+['"];?\s*$/.test(lines[index] ?? '')) lastImport = index;
  }
  if (lastImport >= 0) {
    lines.splice(lastImport + 1, 0, ...missing);
    return lines.join('\n');
  }
  return `${missing.join('\n')}\n\n${source}`;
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

function findMethodBody(
  source: string,
  start: number,
  end: number,
  methodName: string,
): { open: number; close: number } | undefined {
  const body = maskDartNonCode(source.slice(start, end));
  const declaration = new RegExp(`(?:^|\\n)\\s*(?:@override\\s*)?(?:[\\w<>?,. ]+\\s+)?${escapeRegex(methodName)}\\s*\\([^;{}]*\\)\\s*(?:async\\s*)?\\{`, 'm');
  const match = declaration.exec(body);
  if (!match) return undefined;
  const open = start + body.indexOf('{', match.index);
  const close = findMatchingBrace(source, open);
  return close >= 0 ? { open, close } : undefined;
}

function findMatchingBrace(source: string, open: number): number {
  let depth = 0;
  let index = open;
  let quote = '';
  let triple = false;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  while (index < source.length) {
    const char = source[index] ?? '';
    const next = source[index + 1] ?? '';
    const third = source[index + 2] ?? '';

    if (lineComment) {
      if (char === '\n') lineComment = false;
      index += 1;
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') {
        blockComment = false;
        index += 2;
      } else index += 1;
      continue;
    }
    if (quote) {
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
      lineComment = true;
      index += 2;
      continue;
    }
    if (char === '/' && next === '*') {
      blockComment = true;
      index += 2;
      continue;
    }
    if ((char === 'r' || char === 'R') && (next === "'" || next === '"')) {
      quote = next;
      triple = source[index + 2] === quote && source[index + 3] === quote;
      index += triple ? 4 : 2;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      triple = next === char && third === char;
      index += triple ? 3 : 1;
      continue;
    }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
    index += 1;
  }
  return -1;
}

function findTopLevelMemberRange(body: string, name: string): { start: number; end: number } | undefined {
  const searchable = maskDartNonCode(body);
  const declaration = new RegExp(
    `^\\s*(?!(?:return|throw|await|yield|if|while|for|switch|case|new|const|final|var)\\b)(?:(?:abstract|external|static|factory|operator|covariant|late)\\s+)*(?:[A-Za-z_$][\\w$<>?,.]*\\s+)+${escapeRegex(name)}\\s*\\(`,
  );

  let curlyDepth = 0;
  let parenthesisDepth = 0;
  let bracketDepth = 0;
  let lineStart = 0;
  for (let index = 0; index <= searchable.length; index += 1) {
    if (index === lineStart && curlyDepth === 0 && parenthesisDepth === 0 && bracketDepth === 0) {
      const lineEnd = searchable.indexOf('\n', index);
      const line = searchable.slice(index, lineEnd < 0 ? searchable.length : lineEnd);
      if (declaration.test(line)) {
        let start = lineStart;
        const previousLineEnd = start - 1;
        const previousLineStart = previousLineEnd >= 0 ? body.lastIndexOf('\n', previousLineEnd - 1) + 1 : 0;
        if (previousLineEnd >= 0 && body.slice(previousLineStart, previousLineEnd).trim() === '@override') {
          start = previousLineStart;
        }

        const openParen = searchable.indexOf('(', lineStart);
        const closeParen = findMatchingDelimiter(searchable, openParen, '(', ')');
        if (closeParen < 0) return undefined;
        let cursor = closeParen + 1;
        while (/\s/.test(searchable[cursor] ?? '')) cursor += 1;
        for (const modifier of ['async*', 'sync*', 'async', 'sync']) {
          if (searchable.startsWith(modifier, cursor)) {
            cursor += modifier.length;
            while (/\s/.test(searchable[cursor] ?? '')) cursor += 1;
            break;
          }
        }

        let end: number;
        if (searchable[cursor] === '{') {
          const closeBrace = findMatchingBrace(body, cursor);
          if (closeBrace < 0) return undefined;
          end = closeBrace + 1;
        } else {
          const semicolon = searchable.indexOf(';', cursor);
          if (semicolon < 0) return undefined;
          end = semicolon + 1;
        }
        if (body[end] === '\n') end += 1;
        return { start, end };
      }
    }

    const char = searchable[index] ?? '';
    if (char === '(') parenthesisDepth += 1;
    else if (char === ')') parenthesisDepth = Math.max(0, parenthesisDepth - 1);
    else if (char === '[') bracketDepth += 1;
    else if (char === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (parenthesisDepth === 0 && bracketDepth === 0 && char === '{') curlyDepth += 1;
    else if (parenthesisDepth === 0 && bracketDepth === 0 && char === '}') curlyDepth = Math.max(0, curlyDepth - 1);
    if (char === '\n') lineStart = index + 1;
  }
  return undefined;
}

function findMatchingDelimiter(source: string, open: number, openChar: string, closeChar: string): number {
  if (open < 0) return -1;
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === openChar) depth += 1;
    else if (source[index] === closeChar) {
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
        blank(index + 1);
        blank(index + 2);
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
      blank(index);
      blank(index + 1);
      lineComment = true;
      index += 2;
      continue;
    }
    if (char === '/' && next === '*') {
      blank(index);
      blank(index + 1);
      blockComment = true;
      index += 2;
      continue;
    }
    if ((char === 'r' || char === 'R') && (next === "'" || next === '"')) {
      blank(index);
      quote = next;
      triple = source[index + 2] === quote && source[index + 3] === quote;
      index += triple ? 4 : 2;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      triple = next === char && third === char;
      blank(index);
      if (triple) {
        blank(index + 1);
        blank(index + 2);
        index += 3;
      } else index += 1;
      continue;
    }
    index += 1;
  }
  return chars.join('');
}

function memberName(member: string): string | undefined {
  const beforeParen = member.slice(0, member.indexOf('('));
  const match = beforeParen.match(/([A-Za-z_$][\w$]*)\s*$/);
  return match?.[1];
}

function statementIdentity(statement: string): string | undefined {
  const match = statement.match(/Get\.(?:lazyPut|put|putAsync)<([^>]+)>/);
  return match?.[1];
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
