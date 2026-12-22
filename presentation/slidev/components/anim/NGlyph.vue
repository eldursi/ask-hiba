<script setup lang="ts">
// A neutral line glyph for a product outside AWS, for the "What's next" slides. No brand logo or
// third-party picture (owner-feedback.md: third-party pictures never go on a slide): a plain shape that
// says what the thing is (a chat, a terminal, a document), always next to the product name as text.
// Drawn in a 24 x 24 box, centred at (x, y), `size` px wide, in the colour of `kind` (step.ts).
import { computed } from 'vue';
import { stroke, tint, type Kind } from './step';

export type Glyph =
  | 'browser'
  | 'terminal'
  | 'mcp'
  | 'chat'
  | 'chats'
  | 'repo'
  | 'pages'
  | 'diagram'
  | 'folder'
  | 'clip'
  | 'image'
  | 'checklist'
  | 'bars'
  | 'decide';

const props = withDefaults(
  defineProps<{ x: number; y: number; type: Glyph; size?: number; kind?: Kind; lit?: boolean }>(),
  {
    size: 44,
    kind: 'x',
    lit: false,
  },
);
const t = computed(
  () => `translate(${props.x - props.size / 2} ${props.y - props.size / 2}) scale(${props.size / 24})`,
);
</script>

<template>
  <g :transform="t" fill="none" :stroke="stroke(kind)" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" class="n-glyph">
    <rect x="0.5" y="0.5" width="23" height="23" rx="5" :fill="lit ? tint(kind) : 'var(--card)'" :stroke-width="lit ? 3.5 : 2" class="anim-fade" />
    <g v-if="type === 'browser'">
      <rect x="4" y="6" width="16" height="12.5" rx="1.5" /><path d="M4,9.5 H20" />
      <path d="M6.3,7.8 h0.01 M8.3,7.8 h0.01" stroke-width="4" />
      <path d="M7,13 H15 M7,15.5 H12" />
    </g>
    <g v-else-if="type === 'terminal'">
      <rect x="4" y="5" width="16" height="14" rx="1.5" /><path d="M7.5,10 l3,2.2 l-3,2.2 M12,15.5 H16" />
    </g>
    <g v-else-if="type === 'mcp'">
      <path d="M12,12 L12,7.5 M12,12 L7.6,16 M12,12 L16.4,16" />
      <circle cx="12" cy="6" r="2" /><circle cx="6.3" cy="17.2" r="2" /><circle cx="17.7" cy="17.2" r="2" />
      <circle cx="12" cy="12" r="1.6" :fill="stroke(kind)" />
    </g>
    <g v-else-if="type === 'chat'">
      <path d="M5.5,5.5 H18.5 Q20,5.5 20,7 V14 Q20,15.5 18.5,15.5 H11 L7,19 V15.5 H5.5 Q4,15.5 4,14 V7 Q4,5.5 5.5,5.5 Z" />
      <path d="M8.5,10.5 h0.01 M12,10.5 h0.01 M15.5,10.5 h0.01" stroke-width="4" />
    </g>
    <g v-else-if="type === 'chats'">
      <path d="M10,4 H19 Q20.5,4 20.5,5.5 V10.5 Q20.5,12 19,12 H18.5 V14.5 L16,12" />
      <path d="M5,8.5 H14 Q15.5,8.5 15.5,10 V15.5 Q15.5,17 14,17 H9 L6,20 V17 H5 Q3.5,17 3.5,15.5 V10 Q3.5,8.5 5,8.5 Z" fill="var(--card)" />
      <path d="M7,12.8 h0.01 M9.5,12.8 h0.01 M12,12.8 h0.01" stroke-width="3.5" />
    </g>
    <g v-else-if="type === 'repo'">
      <path d="M6.5,3.5 H14 L18,7.5 V20.5 H6.5 Z M14,3.5 V7.5 H18" />
      <path d="M10.3,11.5 l-2,2 l2,2 M14.2,11.5 l2,2 l-2,2" />
    </g>
    <g v-else-if="type === 'pages'">
      <rect x="8.5" y="3.5" width="11" height="14" rx="1" />
      <rect x="4.5" y="6.5" width="11" height="14" rx="1" fill="var(--card)" />
      <path d="M7,10.5 H13 M7,13.5 H13 M7,16.5 H11" />
    </g>
    <g v-else-if="type === 'diagram'">
      <rect x="3.5" y="4" width="7" height="5" rx="1" /><circle cx="17" cy="6.5" r="2.7" />
      <path d="M15,13.5 L18.5,17 L15,20.5 L11.5,17 Z" />
      <path d="M10.5,6.5 H14.3 M7,9 V17 H11.5" />
    </g>
    <g v-else-if="type === 'folder'">
      <path d="M3.5,6.5 Q3.5,5.5 4.5,5.5 H9.5 L11.5,8 H19.5 Q20.5,8 20.5,9 V18.5 Q20.5,19.5 19.5,19.5 H4.5 Q3.5,19.5 3.5,18.5 Z" />
      <path d="M3.5,11 H20.5" />
    </g>
    <g v-else-if="type === 'clip'">
      <path d="M16,8.5 V15.5 A4,4 0 0 1 8,15.5 V7 A2.7,2.7 0 0 1 13.4,7 V15 A1.2,1.2 0 0 1 11,15 V8.5" />
    </g>
    <g v-else-if="type === 'image'">
      <rect x="4" y="5" width="16" height="14" rx="1.5" /><circle cx="15.3" cy="9.3" r="1.6" />
      <path d="M4.5,17.5 L9.5,12 L13,15.5 L15,13.5 L19.5,18" />
    </g>
    <g v-else-if="type === 'checklist'">
      <rect x="5" y="3.5" width="14" height="17" rx="1.5" />
      <path d="M7.5,8.3 l1.3,1.3 l2.2,-2.6 M13,8.5 H16.5 M7.5,13.3 l1.3,1.3 l2.2,-2.6 M13,13.5 H16.5 M8,17.5 H16.5" />
    </g>
    <g v-else-if="type === 'bars'">
      <path d="M4.5,4.5 V19.5 H19.5" />
      <rect x="7.5" y="11" width="4" height="8.5" rx="0.5" />
      <rect x="13.5" y="7" width="4" height="12.5" rx="0.5" :fill="stroke(kind)" />
    </g>
    <g v-else-if="type === 'decide'">
      <path d="M4,12.5 l2.6,2.6 l4.6,-5.6" /><path d="M14,9.3 l5.4,5.4 M19.4,9.3 l-5.4,5.4" />
    </g>
  </g>
</template>

<style>
/* The glyph's lines keep the same width at every size. */
.n-glyph path, .n-glyph circle, .n-glyph rect { vector-effect: non-scaling-stroke; }
</style>
