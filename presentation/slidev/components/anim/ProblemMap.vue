<script setup lang="ts">
// Walkthrough: the docs exist; finding them is the problem. Illustrative repositories and spaces;
// the 7 payment methods are the owner-approved reference answer (.claude/reports/dev-answers-2026-11-30/README.md).
// Steps: 0 the question · 1 the places docs live (Backstage shows the GitLab docs) · 2 which repository? ·
// 3 which space, which words? · 4 the answer sits in 3 places, combined by hand.
// The searched place is highlighted while the others fade back; its candidate count counts up then.
import AnimStage from './AnimStage.vue';
import ANode from './ANode.vue';
import AEdge from './AEdge.vue';
import AToken from './AToken.vue';
import ACount from './ACount.vue';
import { useAutoStep } from './useAutoStep';

// It plays on its own when the slide is shown, slowly (owner 2026-12-03): 1 step every 4.5 s, about 18 s in all.
// Print and export show the last step (useAutoStep).
const s = useAutoStep(4, 4500);

const cols = (x0: number) => [x0 + 64, x0 + 176];
const rows = [170, 222, 274];
const grid = (x0: number, names: string[], found: string[]) =>
  names.map((n, i) => ({
    n,
    x: cols(x0)[i % 2],
    y: rows[Math.floor(i / 2)],
    found: found.includes(n),
  }));
const repos = grid(20, ['payments', 'checkout', 'web-shop', 'wallets', 'basket', 'orders'], ['payments', 'checkout']);
const spaces = grid(640, ['Finance', 'Payments', 'Platform', 'Customer', 'Legal', 'Retail'], ['Finance']);

// Panels: each candidate count appears, counting up, on the step that searches that place.
const panels = [
  { x: 20, t: 'GitLab repositories', n: 960, f: 'candidate projects', items: repos, on: 2 },
  { x: 640, t: 'Confluence spaces', n: 127, f: 'candidate spaces', items: spaces, on: 3 },
];
// Focus + context: the place being searched is at full strength, the others fade back to 0.35.
// Step 1 introduces the places and the final step shows the whole map, so neither fades anything.
const panelOp = (on: number) => (s.value < 1 ? 0 : s.value >= 2 && s.value <= 3 && s.value !== on ? 0.35 : 1);

const hopA = 'M375,150 C 310,150 300,170 263,170';
const hopB = 'M525,150 C 590,150 600,170 637,170';
const shows = 'M310,338 L262,316';

const captions = [
  'One business question, from anyone in the company',
  'The docs exist: every service has its own, in GitLab or Confluence',
  'First guess: which repository? Backstage lists them, but you still have to pick',
  'Then Confluence: which space, and which search words?',
  'The answer sits in 3 places, and you combine it by hand',
];
</script>

<template>
  <AnimStage :step="s" :w="900" :h="400" :caption="captions">
    <!-- question bubble -->
    <rect x="110" y="8" width="680" :height="s >= 4 ? 76 : 46" rx="12" fill="var(--card)" stroke="var(--blue)" stroke-width="2" class="anim-fade" />
    <text x="450" y="38" text-anchor="middle" font-weight="700" style="font-size: 18px; fill: var(--blue)">“What payment types do we offer on the website?”</text>
    <text class="anim-fade" :opacity="s >= 4 ? 1 : 0" x="450" y="70" text-anchor="middle" font-weight="700"
      style="font-size: 15px; fill: var(--green)">Card · gift card · PayPal · Google Pay · Apple Pay · Klarna · long-term credit</text>
    <path :d="s >= 4 ? 'M450,84 L450,122' : 'M450,54 L450,122'" stroke="var(--blue)" stroke-width="2" class="anim-fade" />

    <ANode :x="450" :y="150" :w="190" :h="52" label="Anyone" sub="in the company" kind="q" :hi="4" />

    <!-- GitLab and Confluence panels -->
    <g v-for="(p, pi) in panels" :key="p.t" class="anim-fade" :opacity="panelOp(p.on)">
      <rect :x="p.x" y="104" width="240" height="238" rx="12" fill="none" :stroke="s === p.on ? 'var(--amber)' : 'var(--slate)'"
        :stroke-width="s === p.on ? 3.5 : 2" class="anim-fade" />
      <text :x="p.x + 120" y="130" text-anchor="middle" font-weight="750" style="font-size: 17px">{{ p.t }}</text>
      <g v-for="(r, i) in p.items" :key="r.n" class="anim-node" :class="{ 'is-hidden': s < 1 }" :opacity="s >= 1 ? 1 : 0"
        :style="{ transitionDelay: s === 1 ? `${120 + pi * 120 + i * 40}ms` : '0ms' }">
        <rect :x="r.x - 50" :y="r.y - 20" width="100" height="40" rx="8"
          :fill="s >= 4 && r.found ? 'var(--tint-green)' : 'var(--card)'"
          :stroke="s >= 4 && r.found ? 'var(--green)' : 'var(--slate)'" :stroke-width="s >= 4 && r.found ? 4 : 1.5" class="anim-fade" />
        <text :x="r.x" :y="r.y + 5" text-anchor="middle" :font-weight="r.found && s >= 4 ? 750 : 600" style="font-size: 15px">{{ r.found && s >= 4 ? '✓ ' : '' }}{{ r.n }}</text>
      </g>
      <text :x="p.x + 120" y="324" text-anchor="middle" class="anim-label" :opacity="s >= p.on ? 1 : 0"
        style="font-size: 14px; fill: var(--muted)"><ACount :value="p.n" :at="p.on" /> {{ p.f }}</text>
    </g>

    <ANode :x="450" :y="338" :w="260" :h="58" label="Backstage" sub="shows the GitLab docs" kind="x" :at="1" :dim="3" />
    <AEdge :d="shows" kind="x" dashed :at="1" />

    <!-- search hops: dashed, amber -->
    <AEdge :d="hopA" kind="r" dashed :at="2" :hi="2" :flow="2" />
    <AEdge :d="hopB" kind="r" dashed :at="3" :hi="3" :flow="3" />
    <AToken :d="hopA" :at="2" :until="3" label="?" kind="r" :ms="900" />
    <AToken :d="hopB" :at="3" :until="4" label="?" kind="r" :ms="900" />

    <!-- the questions you have to answer first -->
    <g font-weight="700">
      <text class="anim-label" :opacity="s >= 2 ? 1 : 0" x="450" y="214" text-anchor="middle" style="font-size: 16px; fill: var(--amber)">which repo?</text>
      <text class="anim-label" :opacity="s >= 3 ? 1 : 0" x="450" y="242" text-anchor="middle" style="font-size: 16px; fill: var(--amber)">which space? which words?</text>
    </g>
  </AnimStage>
</template>
