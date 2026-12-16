// A required integer environment variable (a number of seconds): a bad value fails at the first call.
import { required, type Env } from '../core/config.js';

export function requiredInt(env: Env, name: string): number {
  const text = required(name, env);
  const value = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(value)) throw new Error(`env var ${name} must be a whole number of at least 0, got ${JSON.stringify(text)}`);
  return value;
}
