// A real scope run over fake stores, for the GitLab and Confluence adapter tests: the real
// `StateStore` and `CorpusStore` over the fake S3, the real `runScope`, and a source adapter under test.
import { CorpusStore } from '../../aws/corpus-store.js';
import { StateStore } from '../../aws/state-store.js';
import type { ScopeAdapter } from '../../core/scope-adapter.js';
import { runScope, type RunScopeDeps } from '../../core/scope-run.js';
import { type ScopeRunResult } from '../../core/scope-file.js';
import { parseState, stateKey, type ScopeState } from '../../core/state.js';
import { FakeS3 } from './fake-s3.js';
import type { SyncSource } from '../../../contracts/runtime-constants.js';

export const START = new Date('2026-12-03T03:00:00Z');
/** The import owner string of run `n` (`import#<run id>`). */
export const owner = (n: number): string => `import#2026-12-03T0${n}:00:00Z-aaa${n}`;

export interface RunOptions {
  /** The time check of the adapter. Default: never stop. */
  readonly shouldStop?: () => boolean;
  readonly invocation?: string;
}

/** 1 fake bucket and the calls made against it. The owner mark of a finished call is cleared, so calls follow each other. */
export class Bucket {
  readonly s3 = new FakeS3();
  readonly info: string[] = [];
  readonly errors: string[] = [];

  constructor(readonly source: SyncSource) {}

  deps(adapter: ScopeAdapter, options: RunOptions = {}): RunScopeDeps {
    return {
      source: this.source,
      invocation: options.invocation ?? 'call-1',
      adapter,
      states: new StateStore(this.s3, 'corpus'),
      corpus: new CorpusStore(this.s3, 'corpus'),
      assertOwner: async () => undefined,
      clock: () => START,
      remainingMs: () => 900_000,
      shouldStop: options.shouldStop ?? (() => false),
      lastGoodSync: async () => null,
      log: { info: (line) => this.info.push(line), error: (line) => this.errors.push(line) },
    };
  }

  /** 1 call of the real scope run. */
  run(adapter: ScopeAdapter, scope: string, run: number, options?: RunOptions): Promise<ScopeRunResult> {
    return runScope(this.deps(adapter, options), { scope, owner: owner(run) });
  }

  state(scope: string): ScopeState {
    return parseState(
      this.source,
      scope,
      new TextDecoder().decode(this.s3.objects.get(stateKey(this.source, scope))!.body),
    );
  }

  /** Seed a state file as if an earlier call wrote it. */
  seed(state: ScopeState): void {
    const body = new TextEncoder().encode(JSON.stringify(state));
    this.s3.objects.set(stateKey(this.source, state.scope), { body, etag: `"seed-${state.scope}"` });
  }

  text(key: string): string | undefined {
    const found = this.s3.objects.get(key);
    return found ? new TextDecoder().decode(found.body) : undefined;
  }

  /** The corpus keys, not the state files. */
  corpusKeys(): string[] {
    return [...this.s3.objects.keys()].filter((k) => !k.startsWith('ingestion-state/')).sort();
  }

  /** The PutObject calls so far, not the state files. */
  corpusPuts(from = 0): string[] {
    return this.s3.puts
      .slice(from)
      .filter((p) => !p.Key.startsWith('ingestion-state/'))
      .map((p) => p.Key);
  }
}
