<script setup lang="ts">
// The core architecture map in AWS diagram style: official AWS icons (public/aws-icons/, from
// docs/assets/diagrams/aws-icons/) with the official service name, then our resource name.
// Drawn once and reused on 8 slides, so positions never change and the audience keeps 1 map.
//   all    - section 4: step 0 the whole system at full strength; steps 1-4 draw 1 dashed phase box
//            each: importing, indexing, generating (the question path), operations
//   import - Scheduler, ImportSource, importers, corpus bucket (infra/constructs/import-source-construct.ts)
//   index  - SQS, consumer, IndexSource, Knowledge Bases ingestion job (index-source-construct.ts)
//   query  - API Gateway, Query Lambda, Bedrock, Guardrails, S3 Vectors (query-api-construct.ts)
//   ops    - FeedbackTable, the feedback Pipe (EventBridge Pipes), CloudWatch, SNS (observability-construct.ts,
//            feedback-notify-construct.ts)
//   whole  - the recap: every phase at full strength, nothing highlighted, no trace
// The phase openers (import, index, query, ops, not zoomed) also draw their phase's dashed box from section 4.
// For import, index, query and ops: that phase stays at full strength, the rest fades to 0.3,
// dots march along that phase's data-flow arrows (as AEdge `flow`), and click 1 plays the phase's real
// execution order as numbered hops (ATrace). `zoom` with focus 'query' crops to the question path (top 2 rows).
// Solid arrow = data flow; dashed arrow = control flow; dashed outline = outside AWS.
// Every resource is in the synthesized templates (RagIngestionStack, RagRetrievalStack).
import { computed } from 'vue';
import AnimStage from './AnimStage.vue';
import ATrace from './ATrace.vue';
import { stroke, type Kind } from './step';

type Focus = 'all' | 'import' | 'index' | 'query' | 'ops' | 'whole';
// `zoom` (focus 'query' only): the question path alone, in its own larger layout.
// `compact` (with `zoom`): the shorter crop of the main map, for a slide with panels under the map.
const props = withDefaults(defineProps<{ focus?: Focus; step?: number; zoom?: boolean; compact?: boolean }>(), {
  focus: 'all',
  step: 0,
  zoom: false,
  compact: false,
});

type G = 'q' | 'i' | 'x' | 'o'; // generating (question path), import, index, operations
// Columns and rows of the icon centres.
const C1 = 180,
  C2 = 325,
  C3 = 470,
  C4 = 615,
  C5 = 760,
  C6 = 905;
const R1 = 56,
  R2 = 156,
  R3 = 256,
  R4 = 356;
const TP = 5; // space above the map, so the phase 3 box keeps clear of the slide title
const OPS = R4 + 121; // the operations band (OPS - 30 to OPS + 30); the gap above it holds the phase 2 label
const H = OPS + 36; // canvas height: the phase 4 box runs just under the band
const FL = OPS - 38; // the failure-email lane above the band
const PB = OPS - 34; // the bottom of the phase 1 and 2 boxes and the top of the phase 4 box, under the failure-email lane
const BN = C1,
  BS = 450,
  BC = 650; // band icons: the feedback Pipe (under FeedbackTable), SNS, CloudWatch

// dx: the labels sit dx px right of the icon centre, so neighbouring 1-line labels keep clear space.
type N = {
  id: string;
  x: number;
  y: number;
  icon: string;
  name: string[];
  sub?: string;
  g: G[];
  outline?: boolean;
  dx?: number;
};
const nodes: N[] = [
  // Generating: the question path (RagRetrievalStack)
  {
    id: 'apigw',
    x: C1,
    y: R1,
    icon: 'AmazonAPIGateway',
    name: ['Amazon API Gateway'],
    sub: '/query, /feedback',
    g: ['q'],
  },
  { id: 'query', x: C2, y: R1, icon: 'AWSLambda', name: ['AWS Lambda'], sub: 'Query Lambda', g: ['q'] },
  {
    id: 'bedrock',
    x: C4,
    y: R1,
    icon: 'AmazonBedrock',
    name: ['Amazon Bedrock'],
    sub: 'Titan V2 · Haiku 4.5 (dev)',
    g: ['q'],
    dx: 12,
  },
  {
    id: 'guard',
    x: C5,
    y: R1,
    icon: 'AmazonBedrockGuardrails',
    name: ['Amazon Bedrock', 'Guardrails'],
    g: ['q'],
    outline: true,
  },
  { id: 'feedback', x: C1, y: R2, icon: 'AmazonDynamoDB', name: ['Amazon DynamoDB'], sub: 'FeedbackTable', g: ['o'] },
  {
    id: 'conv',
    x: C2,
    y: R2,
    icon: 'AmazonDynamoDB',
    name: ['Amazon DynamoDB'],
    sub: 'ConversationTable',
    g: ['q'],
    dx: 8,
  },
  {
    id: 'state',
    x: C5,
    y: R2,
    icon: 'AmazonDynamoDB',
    name: ['Amazon DynamoDB'],
    sub: 'SystemStateTable',
    g: ['q', 'i', 'x'],
    dx: -14,
  },
  {
    id: 'vectors',
    x: C6,
    y: R2,
    icon: 'AmazonSimpleStorageServiceS3Vectors',
    name: ['Amazon S3 Vectors'],
    sub: 'vector index',
    g: ['q', 'x'],
    outline: true,
    dx: -3,
  },
  // Importing (RagIngestionStack)
  { id: 'secrets', x: C3, y: R2, icon: 'AWSSecretsManager', name: ['AWS Secrets', 'Manager'], g: ['i'], dx: 8 },
  { id: 'importers', x: C3, y: R3, icon: 'AWSLambda', name: ['AWS Lambda'], sub: '2 importers', g: ['i'] },
  {
    id: 'corpus',
    x: C4,
    y: R3,
    icon: 'AmazonSimpleStorageService',
    name: ['Amazon S3'],
    sub: 'corpus bucket',
    g: ['i', 'x'],
  },
  {
    id: 'sched',
    x: C2,
    y: R4,
    icon: 'AmazonEventBridgeScheduler',
    name: ['Amazon EventBridge', 'Scheduler'],
    sub: '03:00, 12:00 UTC',
    g: ['i'],
    outline: true,
  },
  {
    id: 'isrc',
    x: C3,
    y: R4,
    icon: 'AWSStepFunctions',
    name: ['AWS Step', 'Functions'],
    sub: 'ImportSource',
    g: ['i', 'x'],
  },
  // Indexing
  { id: 'sqs', x: C4, y: R4, icon: 'AmazonSimpleQueueService', name: ['Amazon SQS'], sub: 'index requests', g: ['x'] },
  { id: 'consumer', x: C5, y: R4, icon: 'AWSLambda', name: ['AWS Lambda'], sub: 'consumer', g: ['x'] },
  { id: 'xsrc', x: C6, y: R4, icon: 'AWSStepFunctions', name: ['AWS Step', 'Functions'], sub: 'IndexSource', g: ['x'] },
  { id: 'kb', x: C6, y: R3, icon: 'AmazonBedrock', name: ['Amazon Bedrock', 'Knowledge Bases'], g: ['x'] },
];
// The operations band: icon left, label right (1 or 2 name lines, then the sub-label).
// No official EventBridge Pipes icon is in the repo: the Pipe uses the Amazon EventBridge icon.
type B = { id: string; x: number; icon: string; name: string[]; sub: string; g: G[] };
const band: B[] = [
  {
    id: 'pipe',
    x: BN,
    icon: 'AmazonEventBridge',
    name: ['Amazon EventBridge', 'Pipes'],
    sub: 'feedback pipe',
    g: ['o'],
  },
  {
    id: 'sns',
    x: BS,
    icon: 'AmazonSimpleNotificationService',
    name: ['Amazon SNS'],
    sub: 'OpsAlerts email',
    g: ['o', 'i', 'x'],
  }, // also the failure emails of ImportSource and IndexSource
  { id: 'cw', x: BC, icon: 'AmazonCloudWatch', name: ['Amazon CloudWatch'], sub: 'logs, dashboard, alarms', g: ['o'] },
];
// Systems outside AWS (dashed outline).
type X = { id: string; y: number; name: string; sub: string; g: G };
const ext: X[] = [
  { id: 'backstage', y: 36, name: 'Backstage', sub: 'plugin', g: 'q' },
  { id: 'agent', y: 96, name: 'Coding agent', sub: 'skill', g: 'q' },
  { id: 'gitlab', y: R3 - 8, name: 'GitLab', sub: 'projects', g: 'i' },
  { id: 'confluence', y: R3 + 56, name: 'Confluence', sub: 'spaces', g: 'i' },
];

type E = {
  id: string;
  d: string;
  kind: Kind;
  g: G;
  dashed?: boolean;
  label?: string;
  lx?: number;
  ly?: number;
  anchor?: string;
};
const L = R1 + 68; // the lane between rows 1 and 2
const LK = R3 + 68; // the lane between rows 3 and 4 (Source lock)
const rt = (c: number) => c + 22; // right of an icon
const lt = (c: number) => c - 22; // left of an icon
const edges: E[] = [
  // Generating
  { id: 'bs', g: 'q', kind: 'q', d: `M98,${R1 - 10} L${lt(C1)},${R1 - 10}` },
  { id: 'ag', g: 'q', kind: 'q', d: `M98,${R1 + 14} L${lt(C1)},${R1 + 14}` },
  { id: 'api', g: 'q', kind: 'q', d: `M${rt(C1)},${R1} L${lt(C2)},${R1}` },
  {
    id: 'rt',
    g: 'q',
    kind: 'q',
    d: `M${rt(C2)},${R1} L${lt(C4)},${R1}`,
    label: 'embed · Converse',
    lx: (C2 + C4) / 2,
    ly: R1 - 8,
  },
  {
    id: 'gr',
    g: 'q',
    kind: 'q',
    d: `M${C2 + 16},${R1 - 20} L${C2 + 16},18 L${C5},18 L${C5},${R1 - 22}`,
    label: 'ApplyGuardrail: grounding',
    lx: (C2 + C4) / 2 + 20,
    ly: 32,
  },
  { id: 'conv', g: 'q', kind: 'q', d: `M${C2},${R1 + 62} L${C2},${R2 - 22}` },
  {
    id: 'vec',
    g: 'q',
    kind: 'q',
    d: `M${rt(C2)},${R1 + 12} L${C2 + 62},${R1 + 12} L${C2 + 62},${L} L${C6},${L} L${C6},${R2 - 22}`,
    label: 'hybrid query',
    lx: C6 - 8,
    ly: L - 7,
    anchor: 'end',
  },
  {
    id: 'state',
    g: 'q',
    kind: 'q',
    d: `M${C2 + 62},${L} L${C5},${L} L${C5},${R2 - 22}`,
    label: 'age, spend stop, cap',
    lx: C3 - 8,
    ly: L - 7,
  },
  { id: 'fb', g: 'o', kind: 'q', d: `M${C2 - 26},${R1 + 62} L${C2 - 26},${L} L${C1 + 15},${L} L${C1 + 15},${R2 - 22}` },
  // Importing
  {
    id: 'gl',
    g: 'i',
    kind: 'p',
    d: `M98,${R3 - 8} L${lt(C3)},${R3 - 8}`,
    label: 'changed pages',
    lx: C2 + 32,
    ly: R3 - 16,
  },
  {
    id: 'cf',
    g: 'i',
    kind: 'p',
    d: `M98,${R3 + 56} L${C3 - 47},${R3 + 56} L${C3 - 47},${R3 + 10} L${lt(C3)},${R3 + 10}`,
  },
  { id: 'sec', g: 'i', kind: 'p', d: `M${C3},${R2 + 62} L${C3},${R3 - 22}` },
  { id: 'wr', g: 'i', kind: 'p', d: `M${rt(C3)},${R3} L${lt(C4)},${R3}` },
  { id: 'sch', g: 'i', kind: 'p', dashed: true, d: `M${rt(C2)},${R4} L${lt(C3)},${R4}` },
  { id: 'inv', g: 'i', kind: 'p', dashed: true, d: `M${C3},${R4 - 20} L${C3},${R3 + 62}` },
  {
    id: 'lock1',
    g: 'i',
    kind: 'x',
    dashed: true,
    d: `M${rt(C3)},${R4 - 12} L${C3 + 55},${R4 - 12} L${C3 + 55},${LK} L${C5 - 25},${LK} L${C5 - 25},${R2 + 62}`,
    label: 'Source lock',
    lx: C5 - 31,
    ly: R2 + 84,
    anchor: 'end',
  },
  { id: 'req', g: 'x', kind: 'x', dashed: true, d: `M${rt(C3)},${R4} L${lt(C4)},${R4}` },
  // Indexing
  { id: 'cons', g: 'x', kind: 'x', dashed: true, d: `M${rt(C4)},${R4} L${lt(C5)},${R4}` },
  { id: 'start', g: 'x', kind: 'p', dashed: true, d: `M${rt(C5)},${R4} L${lt(C6)},${R4}` },
  {
    id: 'job',
    g: 'x',
    kind: 'p',
    dashed: true,
    d: `M${rt(C6)},${R4} L${C6 + 62},${R4} L${C6 + 62},${R3} L${rt(C6)},${R3}`,
  },
  {
    id: 'lock2',
    g: 'x',
    kind: 'x',
    dashed: true,
    d: `M${C6 - 10},${R4 - 20} L${C6 - 10},${LK + 4} L${C5 + 25},${LK + 4} L${C5 + 25},${R2 + 62}`,
  },
  {
    id: 'read',
    g: 'x',
    kind: 'p',
    d: `M${rt(C4)},${R3} L${lt(C6)},${R3}`,
    label: 'reads documents',
    lx: C4 + 76,
    ly: R3 + 18,
    anchor: 'start',
  },
  { id: 'emb', g: 'x', kind: 'p', d: `M${C6},${R3 - 22} L${C6},${R2 + 62}` },
  // Operations: the FeedbackTable stream to the feedback Pipe, which keeps down votes only and publishes to
  // OpsAlerts; alarms to OpsAlerts.
  {
    id: 'stream',
    g: 'o',
    kind: 'x',
    d: `M${C1},${R2 + 62} L${C1},${OPS - 20}`,
    label: 'table stream',
    lx: C1 + 8,
    ly: R4 - 10,
    anchor: 'start',
  },
  { id: 'notif', g: 'o', kind: 'x', d: `M${BN + 186},${OPS} L${BS - 22},${OPS}` },
  // Failure emails: both state machines publish to OpsAlerts (sns:Publish in their roles).
  { id: 'fail1', g: 'i', kind: 'r', d: `M${C3 - 10},${R4 + 78} L${C3 - 10},${OPS - 20}` },
  {
    id: 'fail2',
    g: 'x',
    kind: 'r',
    d: `M${rt(C6)},${R4 + 14} L${C6 + 50},${R4 + 14} L${C6 + 50},${FL} L${BS + 12},${FL} L${BS + 12},${OPS - 20}`,
  },
  {
    id: 'alarm',
    g: 'o',
    kind: 'x',
    dashed: true,
    d: `M${BC - 22},${OPS} L${BS + 150},${OPS}`,
    label: 'alarms',
    lx: BS + 151,
    ly: OPS - 8,
  },
];

// Which groups are at full strength. Focus 'all' and 'whole' keep every group at full strength.
const full = computed<G[]>(() => {
  const f = props.focus;
  if (f === 'query') return ['q'];
  if (f === 'import') return ['i'];
  if (f === 'index') return ['x'];
  if (f === 'ops') return ['o'];
  return ['q', 'i', 'x', 'o'];
});
const op = (gs: G[]) => (gs.some((g) => full.value.includes(g)) ? 1 : 0.3);

// Focus 'all': 1 labelled dashed box per phase, 1 at a time (steps 1 to 4).
type P = {
  step: number;
  d: string;
  kind: Kind;
  label: string;
  l2?: string;
  lx: number;
  ly: number;
  anchor?: string;
  bg?: string;
};
const phases: P[] = [
  // Each edge runs in a gap between labels: no edge crosses an icon or a label.
  {
    step: 1,
    kind: 'p',
    label: 'Importing the docs',
    lx: 14,
    ly: R3 + 106,
    anchor: 'start', // notch at the corpus bucket: clear of the Source lock label
    d: `M2,${R3 - 37} H${C3 - 59} V${R2 - 26} H${C3 + 72} V${R3 - 37} H${C4 + 28} V${R3 - 8} H${C4 + 70} V${LK - 6} H${C3 + 70} V${PB} H${C2 - 85} V${R3 + 124} H2 Z`,
  },
  {
    step: 2,
    kind: 'p',
    label: 'Indexing the docs',
    lx: C5 - 10,
    ly: R4 + 74,
    d: `M${C4 - 70},${LK + 8} H${C6 - 80} V${R2 - 26} H977 V${PB} H${C4 - 70} Z`,
  },
  {
    step: 3,
    kind: 'q',
    label: 'Generating',
    l2: 'from the docs',
    lx: 962,
    ly: 50,
    anchor: 'end',
    d: `M2,1.5 H977 V${R2 + 66} H${C5 - 96} V${R2 - 26} H${C3 - 59} V${R2 + 66} H${C2 - 69} V${R2 - 24} H2 Z`,
  },
  {
    step: 4,
    kind: 'r',
    label: 'Gathering',
    l2: 'feedback',
    lx: 948,
    ly: OPS - 5,
    anchor: 'end',
    bg: 'var(--tint-amber)', // 2 lines in the band: clear of the CloudWatch label;
    // the step at the Scheduler keeps the edge clear of the 'table stream' and Scheduler labels
    d: `M106,${R2 - 26} H${C2 - 69} V${R2 + 66} H${C2 - 33} V${R4 + 16} H${C1 + 65} V${PB} H972 V${H - 4} H106 Z`,
  },
];

// Which phase box shows: focus 'all' shows step n's box on click n; a phase opener (import, index, query,
// ops) shows its own phase's box with no click, so the phase openers match section 4.
const PHASE_STEP: Partial<Record<Focus, number>> = { import: 1, index: 2, query: 3, ops: 4 };
const boxOn = (p: P) => (props.focus === 'all' ? props.step === p.step : PHASE_STEP[props.focus] === p.step);

// The traces: each focus plays its real execution order, 1 numbered hop at a time (ATrace).
type Hop = { d: string; token?: string; kind?: Kind; bx?: number; by?: number; audit?: boolean };
const TRACE: Record<'query' | 'import' | 'index' | 'ops', Hop[]> = {
  // src/modules/router/router.ts:91-128, converse-generation.ts:120-180, hybrid-retrieval.ts:49-78,
  // answer-policy.ts:53-80, serving/handler.ts:358. Left out, as they run only sometimes: the follow-up
  // session read and Converse rewrite, the optional non-answer check, the session save.
  query: [
    { d: `M98,${R1 - 12} L${lt(C2)},${R1 - 12}`, token: 'question', bx: 120, by: R1 - 26 }, // via API Gateway POST /query
    {
      d: `M${rt(C2)},${R1 + 16} L${C2 + 70},${R1 + 16} L${C2 + 70},${L + 6} L${C5 - 6},${L + 6} L${C5 - 6},${R2 - 22}`,
      token: 'age, cap',
      bx: C2 + 90,
      by: L + 6,
    }, // SystemStateTable
    { d: `M${rt(C2)},${R1 - 6} L${lt(C4)},${R1 - 6}`, token: 'embed', bx: C2 + 50, by: R1 - 20 }, // InvokeModel Titan V2
    {
      d: `M${rt(C2)},${R1 + 16} L${C2 + 70},${R1 + 16} L${C2 + 70},${L + 6} L${C6 - 6},${L + 6} L${C6 - 6},${R2 - 22}`,
      token: 'hybrid query',
      bx: C6 - 60,
      by: L + 6,
    }, // QueryVectors
    {
      d: `M${C6 + 6},${R2 - 22} L${C6 + 6},${L - 8} L${C2 + 78},${L - 8} L${C2 + 78},${R1 + 6} L${rt(C2)},${R1 + 6}`,
      token: '12 chunks',
      kind: 'p',
      bx: C6 + 30,
      by: L - 8,
    }, // DEFAULT_NUMBER_OF_RESULTS
    { d: `M${rt(C2)},${R1 + 6} L${lt(C4)},${R1 + 6}`, token: 'Converse', bx: C4 - 60, by: R1 + 20 }, // Haiku 4.5 with guardrailConfig
    {
      d: `M${C2 + 8},${R1 - 20} L${C2 + 8},12 L${C5 + 6},12 L${C5 + 6},${R1 - 22}`,
      token: 'grounding',
      bx: C5 - 60,
      by: 12,
    }, // ApplyGuardrail
    {
      d: `M${rt(C2)},${R1 + 18} L${C2 + 84},${R1 + 18} L${C2 + 84},${LK - 4} L${C4 + 80},${LK - 4} L${C4 + 80},${OPS} L${BC - 22},${OPS}`,
      token: 'audit record',
      bx: C2 + 84,
      by: R3,
      audit: true,
    }, // handler.ts:358
    { d: `M${lt(C2)},${R1 + 4} L98,${R1 + 4}`, token: 'answer', bx: 120, by: R1 + 18 }, // response through API Gateway
  ],
  // import-source-construct.ts SelectSource, AcquireImport, ImportProjectsOrSpaces (Map),
  // import-batch-steps.ts ImportBatch, CleanupRemovedContent, SendIndexRequest.
  import: [
    { d: `M${rt(C2)},${R4 - 6} L${lt(C3)},${R4 - 6}`, token: '03:00', kind: 'p', bx: (C2 + C3) / 2, by: R4 - 20 },
    {
      d: `M${rt(C3)},${R4 - 16} L${C3 + 50},${R4 - 16} L${C3 + 50},${LK - 4} L${C5 - 30},${LK - 4} L${C5 - 30},${R2 + 62}`,
      token: 'acquire lock',
      kind: 'x',
      bx: C4 + 40,
      by: LK - 4,
    },
    { d: `M${C3 + 8},${R4 - 20} L${C3 + 8},${R3 + 60}`, token: 'per project', kind: 'p', bx: C3 - 26, by: R4 - 28 },
    { d: `M${lt(C3)},${R3 - 14} L100,${R3 - 14}`, token: 'fetch', kind: 'p', bx: 130, by: R3 - 28 },
    { d: `M100,${R3 - 2} L${lt(C3)},${R3 - 2}`, token: 'changed pages', kind: 'p', bx: 130, by: R3 + 12 },
    {
      d: `M${rt(C3)},${R3 - 6} L${lt(C4)},${R3 - 6}`,
      token: 'page + metadata',
      kind: 'p',
      bx: (C3 + C4) / 2,
      by: R3 - 20,
    },
    // The importers delete a removed page and its metadata file (`runScope` in ingestion/core/scope-run.ts, removal markers);
    // CleanupRemovedContent runs the cleanup Lambda (not drawn) for projects or spaces no longer configured.
    {
      d: `M${rt(C3)},${R3 + 8} L${lt(C4)},${R3 + 8}`,
      token: 'delete removed',
      kind: 'p',
      bx: (C3 + C4) / 2,
      by: R3 + 24,
    },
    {
      d: `M${rt(C3)},${R4 + 6} L${lt(C4)},${R4 + 6}`,
      token: 'indexRequest',
      kind: 'x',
      bx: (C3 + C4) / 2,
      by: R4 + 20,
    },
  ],
  // index-source-construct.ts: queue and consumer (`handler` in ingestion/handlers/index-consumer.ts), AcceptIndexRequest
  // (take over the lock), StartIngestionJob, RecordIndexJob, GetJob poll, FinaliseResult (commit or release).
  index: [
    {
      d: `M${rt(C4)},${R4 - 6} L${lt(C5)},${R4 - 6}`,
      token: 'indexRequest',
      kind: 'x',
      bx: (C4 + C5) / 2,
      by: R4 - 20,
    },
    { d: `M${rt(C5)},${R4 - 6} L${lt(C6)},${R4 - 6}`, token: 'start run', kind: 'p', bx: (C5 + C6) / 2, by: R4 - 20 },
    {
      d: `M${C6 - 16},${R4 - 20} L${C6 - 16},${LK + 10} L${C5 + 31},${LK + 10} L${C5 + 31},${R2 + 62}`,
      token: 'take over lock',
      kind: 'x',
      bx: C5 + 31,
      by: R3 + 34,
    },
    {
      d: `M${rt(C6)},${R4 - 6} L${C6 + 56},${R4 - 6} L${C6 + 56},${R3 - 6} L${rt(C6)},${R3 - 6}`,
      token: 'start job',
      kind: 'p',
      bx: C6 + 56,
      by: R4 - 24,
    },
    { d: `M${rt(C4)},${R3 + 6} L${lt(C6)},${R3 + 6}`, token: 'documents', kind: 'p', bx: C5 + 60, by: R3 + 20 },
    {
      d: `M${C6 + 6},${R3 - 22} L${C6 + 6},${R2 + 62}`,
      token: 'Titan V2 vectors',
      kind: 'p',
      bx: C6 + 30,
      by: R2 + 80,
    },
    {
      d: `M${rt(C6)},${R4 + 8} L${C6 + 68},${R4 + 8} L${C6 + 68},${R3 + 8} L${rt(C6)},${R3 + 8}`,
      token: 'poll status',
      kind: 'p',
      bx: C6 + 68,
      by: R4 + 30,
    },
    {
      d: `M${C6 - 4},${R4 - 20} L${C6 - 4},${LK + 10} L${C5 + 19},${LK + 10} L${C5 + 19},${R2 + 62}`,
      token: 'release, commit',
      kind: 'x',
      bx: C5 + 70,
      by: LK + 10,
    },
  ],
  // query-api-construct.ts POST /feedback (same Lambda), FeedbackTable write; feedback-notify-construct.ts
  // (stream filter: verdict = down); ops-alarm.ts SnsAction to OpsAlerts.
  ops: [
    { d: `M98,${R1 - 12} L${lt(C2)},${R1 - 12}`, token: 'thumbs down', kind: 'r', bx: 120, by: R1 - 26 },
    {
      d: `M${C2 - 34},${R1 + 62} L${C2 - 34},${L + 6} L${C1 + 9},${L + 6} L${C1 + 9},${R2 - 22}`,
      token: 'verdict',
      kind: 'q',
      bx: (C1 + C2) / 2,
      by: L + 6,
    },
    { d: `M${C1 - 6},${R2 + 62} L${C1 - 6},${OPS - 20}`, token: 'down vote', kind: 'x', bx: C1 - 6, by: R4 + 30 },
    { d: `M${BN + 186},${OPS - 6} L${BS - 22},${OPS - 6}`, token: 'email', kind: 'r', bx: BN + 200, by: OPS - 22 },
    {
      d: `M${BC - 22},${OPS + 6} L${BS + 150},${OPS + 6}`,
      token: 'alarm',
      kind: 'r',
      bx: (BC + BS + 128) / 2,
      by: OPS + 22,
    },
  ],
};

// Zoomed views (`zoom`, focus 'query' or 'ops'): their own larger layout with only the resources that path
// touches, and 1 separate path per hop, so no hop runs on top of another. `compact` (query only) keeps the
// old crop of the main map (top 2 rows).
const zoomed = computed(() => props.zoom && (props.focus === 'ops' || (props.focus === 'query' && !props.compact)));
const cropped = computed(() => props.zoom && props.focus === 'query' && props.compact);
const HZ = R2 + 72; // compact crop height
const ZH = 384; // zoomed layout height
type ZN = {
  id: string;
  x: number;
  y: number;
  icon: string;
  name: string[];
  sub?: string;
  side: 'below' | 'above' | 'right' | 'left';
  outline?: boolean;
};
const zNodesQ: ZN[] = [
  {
    id: 'apigw',
    x: 270,
    y: 190,
    icon: 'AmazonAPIGateway',
    name: ['Amazon API Gateway'],
    sub: 'POST /query',
    side: 'below',
  },
  { id: 'query', x: 470, y: 190, icon: 'AWSLambda', name: ['AWS Lambda'], sub: 'Query Lambda', side: 'below' },
  {
    id: 'state',
    x: 470,
    y: 346,
    icon: 'AmazonDynamoDB',
    name: ['Amazon DynamoDB'],
    sub: 'SystemStateTable',
    side: 'left',
  },
  {
    id: 'bedrock',
    x: 734,
    y: 68,
    icon: 'AmazonBedrock',
    name: ['Amazon Bedrock'],
    sub: 'Titan V2 · Haiku 4.5 (dev)',
    side: 'right',
  },
  {
    id: 'guard',
    x: 750,
    y: 184,
    icon: 'AmazonBedrockGuardrails',
    name: ['Amazon Bedrock', 'Guardrails'],
    side: 'right',
    outline: true,
  },
  {
    id: 'vectors',
    x: 750,
    y: 324,
    icon: 'AmazonSimpleStorageServiceS3Vectors',
    name: ['Amazon S3 Vectors'],
    sub: 'vector index',
    side: 'right',
    outline: true,
  },
];
const zExtQ = [
  { id: 'backstage', y: 176, name: 'Backstage', sub: 'plugin' },
  { id: 'agent', y: 268, name: 'Coding agent', sub: 'skill' },
];
// Bedrock sits 16 px left of the other icons, so its longer model label '(dev)' stays inside the cloud.
// Each hop has its own path; the static arrows below draw the same paths, the trace replays them in order.
// Sources as for TRACE.query. The audit record (to CloudWatch) and the session save are not drawn here.
const ZHOPSQ: Hop[] = [
  { d: 'M128,172 L440,172', token: 'question', bx: 190, by: 172 }, // Backstage -> API Gateway POST /query -> Lambda
  { d: 'M490,270 L490,316', token: 'age, cap', bx: 522, by: 293 }, // SystemStateTable: index age, Spend stop, daily cap; badge beside the arrow
  { d: 'M462,162 L462,60 L704,60', token: 'embed', bx: 540, by: 60 }, // InvokeModel Titan V2
  { d: 'M498,200 L560,200 L560,316 L720,316', token: 'hybrid query', bx: 560, by: 258 }, // QueryVectors
  { d: 'M720,332 L576,332 L576,212 L500,212', token: '12 chunks', kind: 'p', bx: 660, by: 332 }, // DEFAULT_NUMBER_OF_RESULTS
  { d: 'M478,162 L478,76 L704,76', token: 'Converse', bx: 650, by: 76 }, // Haiku 4.5 with guardrailConfig
  { d: 'M498,184 L720,184', token: 'grounding', bx: 660, by: 184 }, // ApplyGuardrail
  { d: 'M440,204 L130,204', token: 'answer', bx: 190, by: 204 }, // back through API Gateway
];
const zEdgesQ: { d: string; dashed?: boolean }[] = [
  { d: 'M128,172 L240,172' },
  { d: 'M300,172 L440,172' },
  { d: 'M128,268 L160,268 L160,210 L240,210' },
  ...ZHOPSQ.slice(1, 7).map((h) => ({ d: h.d })),
  { d: 'M440,204 L130,204' },
];
const zLabelsQ = [
  { x: 476, y: 299, t: 'checks: index age, spend stop, cap', a: 'end' },
  { x: 590, y: 42, t: 'embed', a: 'middle' },
  { x: 532, y: 116, t: 'Converse, guardrail attached', a: 'start' },
  { x: 608, y: 163, t: 'ApplyGuardrail: grounding', a: 'middle' },
  { x: 632, y: 285, t: 'hybrid query', a: 'start' },
  { x: 712, y: 366, t: 'up to 12 chunks', a: 'end' },
];
// Zoomed feedback view: the same hops as FeedbackWalk.vue, plus the separate alarm path.
// Sources: query-api-construct.ts (POST /feedback -> QueryFn), retrieval-stack.ts (FeedbackTable, stream
// NEW_IMAGE), feedback-notify-construct.ts (the Pipe: filter NewImage.verdict = down, 1 message per
// report, no daily cap), ingestion-stack.ts (OpsAlerts email), ops-alarm.ts (SnsAction).
const RA = 140,
  RB = 300;
const zNodesO: ZN[] = [
  {
    id: 'apigw',
    x: 250,
    y: RA,
    icon: 'AmazonAPIGateway',
    name: ['Amazon API Gateway'],
    sub: 'POST /feedback',
    side: 'above',
  },
  { id: 'query', x: 440, y: RA, icon: 'AWSLambda', name: ['AWS Lambda'], sub: 'Query Lambda', side: 'above' },
  {
    id: 'table',
    x: 650,
    y: RA,
    icon: 'AmazonDynamoDB',
    name: ['Amazon DynamoDB'],
    sub: 'FeedbackTable',
    side: 'above',
  },
  {
    id: 'stream',
    x: 870,
    y: RA,
    icon: 'AmazonDynamoDBStream',
    name: ['DynamoDB stream'],
    sub: 'of FeedbackTable',
    side: 'above',
    outline: true,
  },
  {
    id: 'pipe',
    x: 870,
    y: RB,
    icon: 'AmazonEventBridge',
    name: ['Amazon EventBridge Pipes'],
    sub: 'feedback pipe',
    side: 'below',
  },
  { id: 'cw', x: 480, y: RB, icon: 'AmazonCloudWatch', name: ['Amazon CloudWatch'], sub: 'alarms', side: 'below' },
  {
    id: 'sns',
    x: 300,
    y: RB,
    icon: 'AmazonSimpleNotificationService',
    name: ['Amazon SNS'],
    sub: 'OpsAlerts topic',
    side: 'below',
  },
];
const zExtO = [
  { id: 'backstage', y: RA, name: 'Backstage', sub: 'plugin' },
  { id: 'email', y: RB, name: 'Email', sub: "owner's inbox" },
];
const ZHOPSO: Hop[] = [
  { d: `M128,${RA} L220,${RA}`, token: 'thumbs-down', kind: 'r', bx: 150, by: RA },
  { d: `M280,${RA} L410,${RA}`, token: 'request', bx: 310, by: RA },
  { d: `M470,${RA} L620,${RA}`, token: '1 item', bx: 500, by: RA },
  { d: `M680,${RA} L840,${RA}`, token: 'change', kind: 'x', bx: 710, by: RA },
  { d: `M870,${RA + 30} L870,${RB - 30}`, token: 'down only', kind: 'x', bx: 870, by: 200 },
  {
    d: `M842,${RB - 12} L740,${RB - 12} L740,222 L300,222 L300,${RB - 30}`,
    token: '1 message',
    kind: 'x',
    bx: 740,
    by: 250,
  },
  { d: `M272,${RB} L130,${RB}`, token: 'email', kind: 'r', bx: 240, by: RB },
  { d: `M452,${RB} L328,${RB}`, token: 'alarm', kind: 'r', bx: 410, by: RB },
];
const zEdgesO = ZHOPSO.map((h, i) => ({ d: h.d, dashed: i === 7 }));
const zLabelsO = [
  { x: 61, y: RA + 52, t: 'thumbs-down', a: 'middle' },
  { x: 345, y: RA + 26, t: 'request', a: 'middle' },
  { x: 545, y: RA + 26, t: 'PutItem', a: 'middle' },
  { x: 760, y: RA + 26, t: 'every change', a: 'middle' },
  { x: 860, y: 238, t: 'verdict = down', a: 'end' },
  { x: 520, y: 212, t: 'publish: 1 message', a: 'middle' },
  { x: 196, y: RB - 16, t: 'ops alert email', a: 'middle' },
  { x: 390, y: RB + 30, t: 'alarm action', a: 'middle' },
];
const Z = computed(() =>
  props.focus === 'ops'
    ? { nodes: zNodesO, ext: zExtO, hops: ZHOPSO, edges: zEdgesO, labels: zLabelsO }
    : { nodes: zNodesQ, ext: zExtQ, hops: ZHOPSQ, edges: zEdgesQ, labels: zLabelsQ },
);
const LOW = new Set(['stream', 'notif', 'alarm', 'fail1', 'fail2']);
// Compact view (the staleness and cost slide): the checks arrow leaves under the Query Lambda and runs along row 2
// on its own, clear of the 'hybrid query' lane; only it, the Query Lambda and SystemStateTable stay at full strength.
// The full map keeps the shared lane: SecretsManager sits on row 2 there.
const STATE_C: E = {
  id: 'state',
  g: 'q',
  kind: 'q',
  d: `M${C2 + 34},${R1 + 62} L${C2 + 34},${R2} L${lt(C5)},${R2}`,
  label: 'checks: index age, spend stop, cap',
  lx: (C3 + C4) / 2,
  ly: R2 - 9,
};
const HOT = new Set(['query', 'state']);
const shownEdges = computed(() =>
  cropped.value
    ? edges.filter((e) => e.g === 'q' && !LOW.has(e.id)).map((e) => (e.id === 'state' ? STATE_C : e))
    : edges,
);
const hot = (id: string) => cropped.value && HOT.has(id);
const opE = (e: E) => (cropped.value ? (e.id === 'state' ? 1 : 0.3) : op([e.g]));
const opN = (n: N) => (cropped.value ? (HOT.has(n.id) ? 1 : 0.3) : op(n.g));
const shownExt = computed(() => (cropped.value ? ext.filter((x) => x.g === 'q') : ext));
const shownNodes = computed(() => (cropped.value ? nodes.filter((n) => n.y <= R2 && n.g.includes('q')) : nodes));
// Phase slides (import, index, query, ops): dots march along that phase's data-flow arrows (as AEdge `flow`).
const flows = (e: E) =>
  !cropped.value && !e.dashed && ['import', 'index', 'query', 'ops'].includes(props.focus) && full.value.includes(e.g);

const captions: Record<Focus, string[]> = {
  all: [
    '4 phases: importing, indexing, generating and gathering feedback',
    'Importing the docs: GitLab and Confluence pages into Amazon S3',
    'Indexing the docs: Bedrock Knowledge Bases fills S3 Vectors',
    'Generating from the docs: 1 Query Lambda, Bedrock, S3 Vectors',
    'Gathering feedback: thumbs-down emails, logs and alarms serve all 3',
  ],
  import: [
    'Import: Scheduler, ImportSource, the importers and the corpus bucket',
    'Import, in order: lock, fetch changed pages, write, request indexing',
  ],
  index: [
    'Index: SQS, IndexSource and the Knowledge Bases ingestion job',
    'Index, in order: take the lock, start the job, embed, release',
  ],
  query: [
    'Answering: the Query Lambda calls Bedrock, Guardrails and S3 Vectors',
    'A question, in order: checks, embed, search, answer, grounding',
  ],
  ops: ['Gathering feedback: feedback, logs, alarms, email', 'A thumbs-down becomes an email; so does an alarm'],
  whole: ['Docs are imported and indexed; Bedrock generates answers'],
};
const nameY = (n: N, i: number) => n.y + 38 + i * 17;
const subY = (n: N) => n.y + 38 + n.name.length * 17;
const halo = 'paint-order: stroke; stroke: var(--page); stroke-width: 5px';
// Baseline of a band label's first line: 1 name line at OPS - 3, 2 lines start 9 px higher.
const bandY = (b: B) => OPS - 3 - (b.name.length - 1) * 9;
</script>

<template>
  <AnimStage class="core-map" :class="{ 'core-map-zoom': zoomed }" :step="step" :w="zoomed ? 980 : 988" :h="zoomed ? ZH : cropped ? HZ : H + TP" :caption="captions[focus]">
    <template v-if="zoomed">
      <!-- zoomed view: question path or feedback path -->
      <rect x="140" y="6" width="834" :height="ZH - 12" fill="none" stroke="var(--slate)" stroke-width="2" />
      <image href="/aws-icons/AWSCloudlogo.svg" x="140" y="6" width="34" height="34" />
      <text x="184" y="30" font-weight="700" style="font-size: 18px">AWS Cloud (eu-west-1)</text>
      <g v-for="(e, i) in Z.edges" :key="'ze' + i">
        <path :d="e.d" fill="none" stroke="var(--blue)" stroke-width="2" stroke-linejoin="round" :stroke-dasharray="e.dashed ? '7 5' : undefined" marker-end="url(#anim-arrow)" />
      </g>
      <text v-for="l in Z.labels" :key="l.t" :x="l.x" :y="l.y" :text-anchor="l.a" font-weight="600"
        :style="`font-size: 16px; fill: var(--muted); ${halo}`">{{ l.t }}</text>
      <g v-for="x in Z.ext" :key="x.id">
        <rect x="2" :y="x.y - 30" width="126" height="60" rx="8" fill="var(--card)" stroke="var(--slate)" stroke-width="2" stroke-dasharray="6 4" />
        <text x="65" :y="x.y - 4" text-anchor="middle" font-weight="700" style="font-size: 18px">{{ x.name }}</text>
        <text x="65" :y="x.y + 17" text-anchor="middle" font-weight="600" style="font-size: 16px; fill: var(--muted)">{{ x.sub }}</text>
      </g>
      <g v-for="n in Z.nodes" :key="n.id">
        <rect v-if="n.outline" :x="n.x - 29" :y="n.y - 29" width="58" height="58" rx="6" fill="#ffffff" />
        <image :href="`/aws-icons/${n.icon}.svg`" :x="n.x - 28" :y="n.y - 28" width="56" height="56" />
        <template v-if="n.side === 'above'">
          <text :x="n.x" :y="n.y - 56" text-anchor="middle" font-weight="700" :style="`font-size: 18px; ${halo}`">{{ n.name[0] }}</text>
          <text :x="n.x" :y="n.y - 36" text-anchor="middle" font-weight="600" :style="`font-size: 16px; fill: var(--muted); ${halo}`">{{ n.sub }}</text>
        </template>
        <template v-else-if="n.side === 'below'">
          <text :x="n.x" :y="n.y + 50" text-anchor="middle" font-weight="700" :style="`font-size: 18px; ${halo}`">{{ n.name[0] }}</text>
          <text :x="n.x" :y="n.y + 70" text-anchor="middle" font-weight="600" :style="`font-size: 16px; fill: var(--muted); ${halo}`">{{ n.sub }}</text>
        </template>
        <template v-else>
          <text v-for="(t, i) in n.name" :key="i" :x="n.side === 'right' ? n.x + 40 : n.x - 40" :y="n.y - (n.name.length + (n.sub ? 1 : 0) - 1) * 10 + 6 + i * 20"
            :text-anchor="n.side === 'right' ? 'start' : 'end'" font-weight="700" :style="`font-size: 18px; ${halo}`">{{ t }}</text>
          <text v-if="n.sub" :x="n.side === 'right' ? n.x + 40 : n.x - 40" :y="n.y - (n.name.length) * 10 + 6 + n.name.length * 20"
            :text-anchor="n.side === 'right' ? 'start' : 'end'" font-weight="600" :style="`font-size: 16px; fill: var(--muted); ${halo}`">{{ n.sub }}</text>
        </template>
      </g>
      <ATrace :at="1" :ms="2000" :rest="1000" :hops="Z.hops" />
    </template>
    <g v-else :transform="cropped ? undefined : `translate(0, ${TP})`">
    <!-- AWS Cloud group -->
    <rect x="102" y="4" width="880" :height="(cropped ? HZ : H) - 6" fill="none" stroke="var(--slate)" stroke-width="2" />
    <image href="/aws-icons/AWSCloudlogo.svg" x="102" y="4" width="32" height="32" />
    <text x="142" y="26" font-weight="700" style="font-size: 16px">AWS Cloud (eu-west-1)</text>

    <!-- legend, bottom left, outside the cloud -->
    <g v-if="!cropped" style="font-size: 14px" font-weight="600">
      <line x1="6" y1="398" x2="40" y2="398" stroke="var(--slate)" stroke-width="2" marker-end="url(#anim-arrow)" />
      <text x="46" y="403">data</text>
      <line x1="6" y1="426" x2="40" y2="426" stroke="var(--slate)" stroke-width="2" stroke-dasharray="6 4" marker-end="url(#anim-arrow)" />
      <text x="46" y="431">control</text>
      <rect x="6" y="446" width="34" height="22" rx="4" fill="none" stroke="var(--slate)" stroke-width="2" stroke-dasharray="6 4" />
      <text x="46" y="455">outside</text>
      <text x="46" y="471">AWS</text>
    </g>

    <!-- operations band -->
    <g v-if="!cropped">
      <rect class="anim-fade" :opacity="op(['o', 'i', 'x'])" x="112" :y="OPS - 30" width="852" height="60" rx="8" fill="var(--tint-amber)" stroke="var(--amber)" stroke-width="1.5" />
      <g v-for="b in band" :key="b.id" class="anim-fade" :opacity="op(b.g)">
        <image :href="`/aws-icons/${b.icon}.svg`" :x="b.x - 18" :y="OPS - 18" width="36" height="36" />
        <text v-for="(t, i) in b.name" :key="i" :x="b.x + 26" :y="bandY(b) + i * 17" font-weight="700" style="font-size: 15px">{{ t }}</text>
        <text :x="b.x + 26" :y="bandY(b) + b.name.length * 17 + 1" font-weight="600" style="font-size: 14px; fill: var(--muted)">{{ b.sub }}</text>
      </g>
    </g>

    <!-- edges -->
    <g v-for="e in shownEdges" :key="e.id" class="anim-fade" :opacity="opE(e)">
      <path :d="e.d" fill="none" :stroke="stroke(e.kind)" :stroke-width="hot(e.id) ? 3 : 2" stroke-linejoin="round"
        :stroke-dasharray="e.dashed ? '7 5' : undefined" marker-end="url(#anim-arrow)" />
      <path v-if="flows(e)" :d="e.d" fill="none" :stroke="stroke(e.kind)" stroke-width="5" stroke-linecap="round"
        stroke-dasharray="2 14" class="anim-flow" />
    </g>
    <!-- edge labels after all edges: the halo keeps a crossing arrow from running through the text -->
    <template v-for="e in shownEdges" :key="'l' + e.id">
      <text v-if="e.label" class="anim-fade" :opacity="opE(e)" :x="e.lx" :y="e.ly" :text-anchor="e.anchor ?? 'middle'" font-weight="600"
        :style="`font-size: 14px; fill: var(--muted); ${halo}`">{{ e.label }}</text>
    </template>

    <!-- systems outside AWS -->
    <g v-for="x in shownExt" :key="x.id" class="anim-fade" :opacity="cropped ? 0.3 : op([x.g])">
      <rect x="2" :y="x.y - 26" width="96" height="52" rx="8" fill="var(--card)" stroke="var(--slate)" stroke-width="2" stroke-dasharray="6 4" />
      <text x="50" :y="x.y - 3" text-anchor="middle" font-weight="700" style="font-size: 14px">{{ x.name }}</text>
      <text x="50" :y="x.y + 15" text-anchor="middle" font-weight="600" style="font-size: 14px; fill: var(--muted)">{{ x.sub }}</text>
    </g>

    <!-- AWS resources: official icon, official service name, our resource name -->
    <g v-for="n in shownNodes" :key="n.id" class="anim-fade" :opacity="opN(n)">
      <rect v-if="hot(n.id)" :x="n.x + (n.dx ?? 0) - 80" :y="n.y - 26" width="160" height="86" rx="8" fill="var(--tint-blue)" stroke="var(--blue)" stroke-width="2.5" />
      <rect v-if="n.outline" :x="n.x - 21" :y="n.y - 21" width="42" height="42" rx="5" fill="#ffffff" />
      <image :href="`/aws-icons/${n.icon}.svg`" :x="n.x - 20" :y="n.y - 20" width="40" height="40" />
      <text v-for="(t, i) in n.name" :key="i" :x="n.x + (n.dx ?? 0)" :y="nameY(n, i)" text-anchor="middle" font-weight="700"
        :style="`font-size: 15px; ${halo}`">{{ t }}</text>
      <text v-if="n.sub" :x="n.x + (n.dx ?? 0)" :y="subY(n)" text-anchor="middle" font-weight="600"
        :style="`font-size: 14px; fill: var(--muted); ${halo}`">{{ n.sub }}</text>
    </g>

    <!-- section 4: 1 dashed box per phase, 1 per click; a phase opener shows its own box from the start -->
    <template v-if="focus !== 'whole' && !cropped">
      <g v-for="p in phases" :key="p.step" class="anim-fade" :opacity="boxOn(p) ? 1 : 0">
        <path :d="p.d" fill="none" :stroke="stroke(p.kind)" stroke-width="3" stroke-dasharray="10 6" stroke-linejoin="round" />
        <text :x="p.lx" :y="p.ly" :text-anchor="p.anchor ?? 'middle'" font-weight="800"
          :style="`font-size: 18px; fill: ${stroke(p.kind)}; paint-order: stroke; stroke: ${p.bg ?? 'var(--page)'}; stroke-width: 7px`">{{ p.label }}<tspan v-if="p.l2" :x="p.lx" dy="21">{{ p.l2 }}</tspan></text>
      </g>
    </template>

    <!-- execution order: 1 numbered hop at a time -->
    <ATrace v-if="focus !== 'all' && focus !== 'whole'" :at="1" :ms="1600" :rest="700" :hops="cropped ? TRACE.query.filter(h => !h.audit) : TRACE[focus]" />
    </g>
  </AnimStage>
</template>

<style>
/* 800 px of the 980 px slide canvas: the map and its caption fit under a title on every slide. */
.core-map { width: 100%; max-width: 800px; margin: 0 auto; }
/* The zoomed question path takes the width its slide gives it. */
.core-map.core-map-zoom { max-width: none; }
</style>
