// Automated TypeScript AST codemod tests (scripts/fix-function-declarations.mjs).
import { describe, expect, it } from 'vitest';
// @ts-expect-error: plain .mjs script with no type declarations
import { transformSource } from '../scripts/fix-function-declarations.mjs';

describe('scripts/fix-function-declarations.mjs', () => {
  it('converts exported, local, async, and generic function declarations to const arrows', () => {
    const input = [
      'export function greet(name: string): string {',
      '  return `hi ${name}`;',
      '}',
      'async function load<T>(x: T): Promise<T> {',
      '  return x;',
      '}',
    ].join('\n');

    const res = transformSource('sample.ts', input);
    expect(res.changed).toBe(true);
    expect(res.converted).toBe(2);
    expect(res.skipped).toEqual([]);
    expect(res.output).toContain('export const greet = (name: string): string => {');
    expect(res.output).toContain('const load = async <T>(x: T): Promise<T> => {');
  });

  it('adds a trailing comma for unconstrained single generics in .tsx files', () => {
    const input = 'export function identity<T>(x: T): T { return x; }';
    const res = transformSource('comp.tsx', input);
    expect(res.output).toBe('export const identity = <T,>(x: T): T => { return x; };');
  });

  it('preserves explicit variable type annotations for never and asserts return types', () => {
    const input = 'function fail(msg: string): never { throw new Error(msg); }';
    const res = transformSource('fail.ts', input);
    expect(res.output).toBe('const fail: (msg: string) => never = (msg: string): never => { throw new Error(msg); };');
  });

  it('converts helpers referenced lazily from earlier functions, while skipping eager hoisted calls', () => {
    const lazy = 'export const run = () => helper();\nfunction helper(): number { return 1; }';
    expect(transformSource('lazy.ts', lazy).converted).toBe(1);

    const eager = 'const x = helper();\nfunction helper(): number { return 1; }\nexport { x };';
    const res = transformSource('eager.ts', eager);
    expect(res.changed).toBe(false);
    expect(res.skipped).toEqual([{ name: 'helper', reason: 'referenced eagerly before declaration (hoisted)' }]);
  });

  it('skips generators, overloads, export default, and functions using this or arguments', () => {
    const input = [
      'function* gen() { yield 1; }',
      'function ov(x: string): string;',
      'function ov(x: number): number;',
      'function ov(x: string | number) { return x; }',
      'export default function def() { return 1; }',
      'function usesThis(this: { a: number }) { return this.a; }',
      'function usesArgs() { return arguments.length; }',
    ].join('\n');

    const res = transformSource('unsafe.ts', input);
    expect(res.changed).toBe(false);
    expect(res.skipped.map((s: { reason: string }) => s.reason)).toEqual([
      'generator',
      'overloaded',
      'export default',
      'uses this/arguments',
      'uses this/arguments',
    ]);
  });

  it('respects the --first limit option', () => {
    const input = 'function a() { return 1; }\nfunction b() { return 2; }';
    const res = transformSource('limit.ts', input, { limit: 1 });
    expect(res.converted).toBe(1);
    expect(res.output).toContain('const a = () =>');
    expect(res.output).toContain('function b()');
  });
});
