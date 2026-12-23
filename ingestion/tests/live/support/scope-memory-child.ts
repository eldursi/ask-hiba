// Run by `scope-run.live.test.ts` as `node --max-old-space-size=300 --import tsx scope-memory-child.ts`: the
// real scope run on a 10,000-document state file that the parent wrote, at the heap limit of a small Lambda.
// Call A changes nothing (1 state read, 0 writes). Call B reads 30 new documents (2 batches: 5 state writes).
// It prints 1 JSON line: per call the time and the `stateBytes` of its log line, then the peak memory.
import { setImmediate } from 'node:timers/promises';
import { S3Client } from '@aws-sdk/client-s3';
import { CorpusStore } from '../../../aws/corpus-store.js';
import { StateStore } from '../../../aws/state-store.js';
import { serializeMetadata } from '../../../core/metadata.js';
import type { ListOutcome, ReadResult, Ref, ScopeAdapter } from '../../../core/scope-adapter.js';
import { SCOPE_DONE_LOG_TERM } from '../../../../contracts/runtime-constants.js';
import { runScope } from '../../../core/scope-run.js';
import type { Cursor, GitlabCursor } from '../../../core/state.js';
import { liveSender } from './live-s3.js';

const bucket = process.env.ASK_HIBA_LIVE_BUCKET!;
const prefix = process.env.LIVE_PREFIX!;
const scope = process.env.LIVE_SCOPE!;
const cursor = JSON.parse(process.env.LIVE_CURSOR!) as GitlabCursor;
const target: GitlabCursor = { branch: cursor.branch, sha: 'c'.repeat(40) };

const NEW = Array.from(
  { length: 30 },
  (_, i): Ref => ({
    key: `docs/new${String(i).padStart(2, '0')}.md`,
    path: `docs/new${i}.md`,
    v: `n${i}`.padEnd(40, '0'),
  }),
);

class Adapter implements ScopeAdapter {
  constructor(
    private readonly refs: readonly Ref[],
    private readonly to: Cursor,
  ) {}
  async list(): Promise<ListOutcome> {
    return { done: { kind: 'inventory', target: this.to, refs: this.refs, removals: [] } };
  }
  async read(ref: Ref): Promise<ReadResult> {
    return {
      kind: 'read',
      doc: { body: `# ${ref.key}\n\nlive test\n`, metadata: serializeMetadata({ title: ref.key, deprecated: false }) },
      v: ref.v!,
    };
  }
  retryRef(key: string): Ref {
    return { key, path: key, v: null };
  }
}

let peakHeap = 0;
const sample = setInterval(() => {
  peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed);
}, 5);

const call = async (name: string, adapter: ScopeAdapter, invocation: string) => {
  const s3 = liveSender(new S3Client({ region: process.env.AWS_REGION ?? 'eu-west-1' }), prefix);
  const lines: string[] = [];
  const started = performance.now();
  const result = await runScope(
    {
      source: 'gitlab',
      invocation,
      states: new StateStore(s3, bucket),
      corpus: new CorpusStore(s3, bucket),
      adapter,
      assertOwner: async () => {},
      clock: () => new Date(),
      remainingMs: () => 900_000,
      shouldStop: () => false,
      lastGoodSync: async () => null,
      log: { info: (l) => lines.push(l), error: (l) => lines.push(l) },
    },
    { scope, owner: 'import#live-test-memory' },
  );
  const ms = Math.round(performance.now() - started);
  const done = lines.find((l) => l.startsWith(SCOPE_DONE_LOG_TERM))!;
  const { stateBytes } = JSON.parse(done.slice(SCOPE_DONE_LOG_TERM.length)) as { stateBytes: number };
  peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed);
  await setImmediate();
  return {
    name,
    result,
    ms,
    stateBytes,
    stateWrites: s3.requests.filter((r) => r.command === 'PutObjectCommand' && r.key!.startsWith('ingestion-state/'))
      .length,
  };
};

const a = await call('A unchanged', new Adapter([], cursor), 'memory-a');
const b = await call('B 30 new documents', new Adapter(NEW, target), 'memory-b');
clearInterval(sample);
const mb = (n: number) => Math.round(n / 1024 / 1024);
console.log(
  JSON.stringify({
    calls: [a, b],
    peakHeapUsedMb: mb(peakHeap),
    maxRssMb: Math.round(process.resourceUsage().maxRSS / 1024),
    heapLimitMb: 300,
  }),
);
