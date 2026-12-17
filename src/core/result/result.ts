// The project-wide error channel (AGENTS.md rule 4): failures are discriminated unions carried in
// a Result, never thrown across a module boundary.

type Ok<T> = { readonly ok: true; readonly value: T };
export type Err<E> = { readonly ok: false; readonly error: E };
export type Result<T, E> = Ok<T> | Err<E>;

export const ok = <T>(value: T): Ok<T> => ({ ok: true, value });

export const err = <E>(error: E): Err<E> => ({ ok: false, error });

export const match = <T, E, A>(
  r: Result<T, E>,
  on: { ok: (v: T) => A; err: (e: E) => A },
): A => (r.ok ? on.ok(r.value) : on.err(r.error));
