/**
 * @fileoverview Checks static import direction and cycles across web/src.
 * This dependency-free check recognizes relative static import and re-export specifiers.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_ROOT = path.join(WEB_ROOT, 'src');
const SOURCE_EXTENSIONS = ['.js', '.jsx', '.mjs'];

function tokenizeModuleSyntax(source) {
  const tokens = [];
  const isIdentifierStart = char => /[A-Za-z_$]/.test(char || '');
  const isIdentifierPart = char => /[\w$]/.test(char || '');
  let index = 0;

  while (index < source.length) {
    const char = source[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === '/' && source[index + 1] === '/') {
      index += 2;
      while (index < source.length && source[index] !== '\n') index += 1;
      continue;
    }
    if (char === '/' && source[index + 1] === '*') {
      index += 2;
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) index += 1;
      index = Math.min(source.length, index + 2);
      continue;
    }
    if (char === '"' || char === "'") {
      const quote = char;
      const start = ++index;
      let value = '';
      while (index < source.length && source[index] !== quote) {
        if (source[index] === '\\' && index + 1 < source.length) {
          value += source[index + 1];
          index += 2;
        } else {
          value += source[index];
          index += 1;
        }
      }
      tokens.push({ type: 'string', value, start: start - 1 });
      index = Math.min(source.length, index + 1);
      continue;
    }
    if (char === '`') {
      index += 1;
      while (index < source.length) {
        if (source[index] === '\\') index += 2;
        else if (source[index] === '`') {
          index += 1;
          break;
        } else index += 1;
      }
      tokens.push({ type: 'template', value: '' });
      continue;
    }
    if (isIdentifierStart(char)) {
      const start = index++;
      while (isIdentifierPart(source[index])) index += 1;
      tokens.push({ type: 'identifier', value: source.slice(start, index), start });
      continue;
    }
    const previous = tokens.at(-1)?.value;
    const regexMayStart = !previous || ['(', '[', '{', ',', ':', '=', '=>', '!', '?', '&&', '||', '??', 'return', 'case', 'throw', 'delete', 'void', 'typeof', 'in', 'of'].includes(previous);
    if (char === '/' && regexMayStart) {
      index += 1;
      let inCharacterClass = false;
      while (index < source.length) {
        if (source[index] === '\\') index += 2;
        else if (source[index] === '[') {
          inCharacterClass = true;
          index += 1;
        } else if (source[index] === ']') {
          inCharacterClass = false;
          index += 1;
        } else if (source[index] === '/' && !inCharacterClass) {
          index += 1;
          while (/[A-Za-z]/.test(source[index] || '')) index += 1;
          break;
        } else if (source[index] === '\n') break;
        else index += 1;
      }
      tokens.push({ type: 'regex', value: '' });
      continue;
    }
    const operator = ['=>', '&&', '||', '??'].find(candidate => source.startsWith(candidate, index));
    if (operator) {
      tokens.push({ type: 'punctuator', value: operator });
      index += operator.length;
      continue;
    }
    tokens.push({ type: 'punctuator', value: char });
    index += 1;
  }
  return tokens;
}

function findStaticModuleSpecifiers(source) {
  const tokens = tokenizeModuleSyntax(source);
  const specifiers = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.type !== 'identifier' || !['import', 'export'].includes(token.value)) continue;
    const next = tokens[index + 1];
    if (token.value === 'import' && next?.type === 'string') {
      specifiers.push(next.value);
      continue;
    }
    if (token.value === 'import' && ['.', '('].includes(next?.value)) continue;
    if (token.value === 'export' && !['*', '{'].includes(next?.value)) continue;
    for (let cursor = index + 1; cursor < tokens.length; cursor += 1) {
      const candidate = tokens[cursor];
      if (candidate.value === ';' || (candidate.type === 'identifier' && ['import', 'export'].includes(candidate.value))) break;
      if (candidate.type === 'identifier' && candidate.value === 'from' && tokens[cursor + 1]?.type === 'string') {
        specifiers.push(tokens[cursor + 1].value);
        break;
      }
    }
  }
  return specifiers;
}

async function collectSourceFiles(dir) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = [];
  for (const entry of entries) {
    const filePath = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await collectSourceFiles(filePath));
    else if (SOURCE_EXTENSIONS.includes(path.extname(entry.name))) files.push(filePath);
  }
  return files.sort();
}

async function resolveImport(fromFile, specifier, knownFiles) {
  if (!specifier.startsWith('.')) return null;
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [base, ...SOURCE_EXTENSIONS.map(extension => `${base}${extension}`)];
  for (const extension of SOURCE_EXTENSIONS) candidates.push(path.join(base, `index${extension}`));
  for (const candidate of candidates) {
    if (knownFiles.has(candidate)) return candidate;
  }
  return null;
}

function sourceLayer(filePath) {
  const relative = path.relative(SOURCE_ROOT, filePath).split(path.sep).join('/');
  if (relative.startsWith('domain/')) return 'domain';
  if (relative.startsWith('data/')) return 'data';
  if (relative.startsWith('presentation/')) return 'presentation';
  if (relative.startsWith('server/')) return 'server';
  return 'root';
}

function findCycles(graph) {
  let nextIndex = 0;
  const stack = [];
  const onStack = new Set();
  const indices = new Map();
  const lowLinks = new Map();
  const cycles = [];
  const visit = node => {
    indices.set(node, nextIndex);
    lowLinks.set(node, nextIndex);
    nextIndex += 1;
    stack.push(node);
    onStack.add(node);
    for (const dependency of graph.get(node) || []) {
      if (!indices.has(dependency)) {
        visit(dependency);
        lowLinks.set(node, Math.min(lowLinks.get(node), lowLinks.get(dependency)));
      } else if (onStack.has(dependency)) {
        lowLinks.set(node, Math.min(lowLinks.get(node), indices.get(dependency)));
      }
    }
    if (lowLinks.get(node) !== indices.get(node)) return;
    const component = [];
    let member;
    do {
      member = stack.pop();
      onStack.delete(member);
      component.push(member);
    } while (member !== node);
    if (component.length > 1 || graph.get(node)?.has(node)) {
      cycles.push(component.map(file => path.relative(WEB_ROOT, file).split(path.sep).join('/')).sort());
    }
  };
  for (const file of graph.keys()) if (!indices.has(file)) visit(file);
  return cycles;
}

async function main() {
  const files = await collectSourceFiles(SOURCE_ROOT);
  const knownFiles = new Set(files);
  const graph = new Map(files.map(file => [file, new Set()]));
  const violations = [];

  for (const file of files) {
    const source = await fs.readFile(file, 'utf8');
    for (const specifier of findStaticModuleSpecifiers(source)) {
      const target = await resolveImport(file, specifier, knownFiles);
      if (!target) continue;
      graph.get(file).add(target);
      const fromLayer = sourceLayer(file);
      const toLayer = sourceLayer(target);
      const relative = path.relative(WEB_ROOT, file).split(path.sep).join('/');
      const targetRelative = path.relative(WEB_ROOT, target).split(path.sep).join('/');
      if (fromLayer === 'domain' && ['data', 'presentation', 'server'].includes(toLayer)) {
        violations.push(`${relative} imports inward-layer module ${targetRelative}`);
      }
      if (fromLayer === 'data' && ['presentation', 'server'].includes(toLayer)) {
        violations.push(`${relative} imports outward-layer module ${targetRelative}`);
      }
      if (fromLayer === 'presentation' && toLayer === 'server') {
        violations.push(`${relative} imports server implementation ${targetRelative}`);
      }
    }
  }

  const cycles = findCycles(graph);
  if (cycles.length) {
    violations.push(...cycles.map(cycle => `Circular dependency: ${cycle.join(' -> ')}`));
  }
  if (violations.length) {
    console.error(`Architecture check failed (${violations.length} issue${violations.length === 1 ? '' : 's'}):\n${violations.join('\n')}`);
    process.exitCode = 1;
    return;
  }
  const layerEdges = new Map();
  let dependencyEdges = 0;
  for (const [file, dependencies] of graph) {
    for (const dependency of dependencies) {
      dependencyEdges += 1;
      const edge = `${sourceLayer(file)} -> ${sourceLayer(dependency)}`;
      layerEdges.set(edge, (layerEdges.get(edge) || 0) + 1);
    }
  }
  const edgeSummary = [...layerEdges]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([edge, count]) => `${edge} ${count}`)
    .join(', ');
  console.log(`Architecture check passed (${files.length} source files, ${dependencyEdges} relative module edges; no static cycles or forbidden layer imports).`);
  console.log(`Layer edges: ${edgeSummary}`);
}

await main();
