#!/usr/bin/env node
// Automated TypeScript AST codemod that converts safe `function` / `export function`
// declarations into `const name = (...) => { ... }` arrow functions.
//
// Skips unsafe declarations automatically:
// - generator functions (`function*`)
// - ambient `declare function` and TypeScript overload sets
// - `export default function` (cannot become `export default const`)
// - functions referencing `this` or `arguments` in their own scope
// - functions called/referenced earlier in the same file (hoisting safety)
//
// Usage:
//   node scripts/fix-function-declarations.mjs [--dry-run] [--first] [path ...]

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import ts from 'typescript';

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'cdk.out',
  'site',
  '.git',
  '.venv',
  '.venv-docs',
  '.claude',
  '.scratch',
  'docs',
  'bruno',
]);
const SOURCE_EXTS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs']);

const collectFiles = (targets) => {
  const out = [];
  const walk = (p) => {
    const st = statSync(p);
    if (st.isDirectory()) {
      for (const entry of readdirSync(p)) {
        if (SKIP_DIRS.has(entry)) continue;
        walk(join(p, entry));
      }
      return;
    }
    if (SOURCE_EXTS.has(extname(p))) out.push(p);
  };
  for (const t of targets) walk(resolve(t));
  return out.sort();
};

const usesThisOrArguments = (fn) => {
  let found = false;
  const visit = (node) => {
    if (found) return;
    if (
      node !== fn &&
      (ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isClassLike(node))
    ) {
      return;
    }
    if (node.kind === ts.SyntaxKind.ThisKeyword) {
      found = true;
      return;
    }
    if (ts.isIdentifier(node) && node.text === 'arguments') {
      const parent = node.parent;
      const isPropertyName =
        (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (ts.isPropertyAssignment(parent) && parent.name === node);
      if (!isPropertyName) {
        found = true;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  if (fn.body) ts.forEachChild(fn.body, visit);
  return found;
};

const isReferencedBefore = (sourceFile, scopeNode, name, declStart) => {
  let found = false;
  const visit = (node) => {
    if (found || node.getStart(sourceFile) >= declStart) return;
    // References inside a nested function/method body run lazily when called, not during
    // scope initialization, so `const name = (...) => ...` is initialized before they run.
    if (
      node !== scopeNode &&
      (ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isArrowFunction(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isConstructorDeclaration(node) ||
        ts.isGetAccessorDeclaration(node) ||
        ts.isSetAccessorDeclaration(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node))
    ) {
      return;
    }
    if (ts.isIdentifier(node) && node.text === name) {
      const parent = node.parent;
      const isNonValueRef =
        (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (ts.isPropertyAssignment(parent) && parent.name === node) ||
        (ts.isPropertySignature(parent) && parent.name === node) ||
        (ts.isParameter(parent) && parent.name === node) ||
        ts.isTypeReferenceNode(parent) ||
        ts.isImportSpecifier(parent);
      if (!isNonValueRef) {
        found = true;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(scopeNode);
  return found;
};

const findOverloadedNames = (parent) => {
  const names = new Set();
  if (!('statements' in parent) || !Array.isArray(parent.statements)) return names;
  for (const stmt of parent.statements) {
    if (ts.isFunctionDeclaration(stmt) && !stmt.body && stmt.name) {
      names.add(stmt.name.text);
    }
  }
  return names;
};

export const transformSource = (filePath, sourceText, { limit = Number.POSITIVE_INFINITY } = {}) => {
  const kind = filePath.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : filePath.endsWith('.ts')
      ? ts.ScriptKind.TS
      : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, kind);

  const edits = [];
  const skipped = [];

  const visit = (node) => {
    if (ts.isFunctionDeclaration(node)) {
      const name = node.name?.text;
      const mods = ts.getModifiers(node) ?? [];
      const isExport = mods.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      const isDefault = mods.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
      const isAsync = mods.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
      const isDeclare = mods.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword);
      const overloaded = findOverloadedNames(node.parent);

      if (!node.body || !name || isDeclare) {
        // ambient or overload signature
      } else if (node.asteriskToken) {
        skipped.push({ name, reason: 'generator' });
      } else if (isDefault) {
        skipped.push({ name, reason: 'export default' });
      } else if (overloaded.has(name)) {
        skipped.push({ name, reason: 'overloaded' });
      } else if (usesThisOrArguments(node)) {
        skipped.push({ name, reason: 'uses this/arguments' });
      } else if (isReferencedBefore(sf, node.parent, name, node.getStart(sf))) {
        skipped.push({ name, reason: 'referenced eagerly before declaration (hoisted)' });
      } else if (edits.length < limit) {
        const start = node.getStart(sf);
        const end = node.getEnd();
        const typeParams = node.typeParameters?.length
          ? `<${node.typeParameters.map((tp) => sourceText.slice(tp.getStart(sf), tp.getEnd())).join(', ')}>`
          : '';
        // In .tsx files, `<T>(...) =>` is parsed as JSX unless constrained or trailed by `,`
        const safeTypeParams =
          kind === ts.ScriptKind.TSX &&
          node.typeParameters?.length === 1 &&
          !node.typeParameters[0].constraint &&
          !node.typeParameters[0].default
            ? `<${sourceText.slice(node.typeParameters[0].getStart(sf), node.typeParameters[0].getEnd())},>`
            : typeParams;
        const openParen = sourceText.indexOf('(', node.name.getEnd());
        const bodyStart = node.body.getStart(sf);
        // Header from `(` through `)` and optional `: ReturnType` before `{`
        const signatureAfterParams = sourceText.slice(openParen, bodyStart).trimEnd();
        const bodyText = sourceText.slice(bodyStart, end);
        // TypeScript narrows control flow for `never` / `asserts` arrow functions only when the
        // variable carries an explicit function type annotation.
        const needsControlFlowType =
          node.type && (node.type.kind === ts.SyntaxKind.NeverKeyword || ts.isTypePredicateNode(node.type));
        const varType = needsControlFlowType
          ? `: ${typeParams}(${node.parameters.map((p) => sourceText.slice(p.getStart(sf), p.getEnd())).join(', ')}) => ${sourceText.slice(node.type.getStart(sf), node.type.getEnd())}`
          : '';
        const prefix = `${isExport ? 'export ' : ''}const ${name}${varType} = ${isAsync ? 'async ' : ''}${safeTypeParams}${signatureAfterParams} => ${bodyText};`;
        edits.push({ start, end, replacement: prefix, name });
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);

  if (edits.length === 0) return { changed: false, output: sourceText, converted: 0, skipped };

  // Apply edits from end to start so offsets remain valid (skip nested edits inside already-replaced ranges).
  const topLevelEdits = edits
    .sort((a, b) => a.start - b.start)
    .filter((e, i, all) => !all.slice(0, i).some((prev) => e.start >= prev.start && e.end <= prev.end));

  let output = sourceText;
  for (const edit of topLevelEdits.sort((a, b) => b.start - a.start)) {
    output = output.slice(0, edit.start) + edit.replacement + output.slice(edit.end);
  }
  return { changed: true, output, converted: topLevelEdits.length, skipped };
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const firstOnly = args.includes('--first');
  const targets = args.filter((a) => !a.startsWith('--'));
  const files = collectFiles(targets.length > 0 ? targets : ['.']);

  let remaining = firstOnly ? 1 : Number.POSITIVE_INFINITY;
  let totalConverted = 0;
  let filesChanged = 0;
  const allSkipped = [];

  for (const file of files) {
    if (remaining <= 0) break;
    const text = readFileSync(file, 'utf8');
    const res = transformSource(file, text, { limit: remaining });
    for (const s of res.skipped) allSkipped.push({ file, ...s });
    if (!res.changed) continue;
    remaining -= res.converted;
    totalConverted += res.converted;
    filesChanged += 1;
    if (!dryRun) writeFileSync(file, res.output, 'utf8');
    console.log(`${dryRun ? '[dry-run] ' : ''}converted ${res.converted} in ${file}`);
  }

  console.log(`Summary: ${totalConverted} converted across ${filesChanged} file(s), ${allSkipped.length} skipped.`);
  if (allSkipped.length > 0) {
    for (const s of allSkipped) console.log(`  skipped ${s.name} in ${s.file} (${s.reason})`);
  }
}
