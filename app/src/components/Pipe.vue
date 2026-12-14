<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { sfx, type Delivery } from '../lib/api';

const emit = defineEmits<{ landed: [delivery: Delivery] }>();

const GATE_SIG = 0.37;
const GATE_SEEN = 0.67;
const PATH = 'M 96 150 C 220 150 250 92 360 104 S 520 200 620 178 S 790 112 846 176 S 872 236 872 262';

interface Token {
  id: number;
  d: Delivery;
  phase: 'travel' | 'bounce' | 'fall' | 'gone';
  t0: number;
  target: number;
  p: number;
  x: number;
  y: number;
  angle: number;
  sx: number;
  sy: number;
  opacity: number;
  vy: number;
  passedSig: boolean;
  passedSeen: boolean;
  bounceFrom: number;
  slot: { x: number; y: number; rot: number };
}
interface Shard { id: number; x: number; y: number; vx: number; vy: number; rot: number; vr: number; life: number }
interface Bean { id: number; x: number; y: number; rot: number; delay: number; tone: number }

const pathEl = ref<SVGPathElement | null>(null);
const tokens = reactive<Token[]>([]);
const shards = reactive<Shard[]>([]);
const beans = reactive<Bean[]>([]);
const flash = reactive({ sig: '', seen: '', jar: false });
let idSeq = 1;
let raf = 0;
let length = 1;
const gatePoints = reactive({ sig: { x: 0, y: 0 }, seen: { x: 0, y: 0 } });

function pointAt(p: number) {
  const el = pathEl.value!;
  const L = Math.max(0, Math.min(1, p)) * length;
  const a = el.getPointAtLength(L);
  const b = el.getPointAtLength(Math.min(length, L + 1));
  return { x: a.x, y: a.y, angle: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI };
}

let slotSeq = 0;
function jarSlot(i: number) {
  const perRow = 8;
  const row = Math.floor(i / perRow) % 7;
  const col = i % perRow;
  const offset = row % 2 ? 8 : 0;
  return { x: 812 + col * 17 + offset + (Math.random() * 4 - 2), y: 412 - row * 14 - Math.random() * 3, rot: Math.random() * 80 - 40 };
}

function pulse(key: 'sig' | 'seen', tone: string) {
  flash[key] = tone;
  sfx(`gate-${tone}`);
  window.setTimeout(() => { if (flash[key] === tone) flash[key] = ''; }, 650);
}

/** Send one delivery through the pipe. Resolves when it has visibly landed. */
function launch(d: Delivery) {
  const target = d.result === 'rejected' ? GATE_SIG : d.result === 'duplicate' ? GATE_SEEN : 1;
  const start = pointAt(0);
  sfx('launch');
  tokens.push({
    id: idSeq++, d, phase: 'travel', t0: performance.now(), target, p: 0, x: start.x, y: start.y, angle: 0, sx: 1, sy: 1,
    opacity: 1, vy: 0, passedSig: false, passedSeen: false, bounceFrom: 0, slot: jarSlot(0),
  });
}

function easeInOut(t: number) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

function burst(x: number, y: number) {
  for (let i = 0; i < 14; i++) {
    const a = (Math.PI * 2 * i) / 14 + Math.random() * 0.4;
    const s = 2.4 + Math.random() * 3.2;
    shards.push({ id: idSeq++, x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 2.5, rot: Math.random() * 360, vr: Math.random() * 20 - 10, life: 1 });
  }
}

function tick(now: number) {
  for (const tk of tokens) {
    if (tk.phase === 'travel') {
      const dur = 650 + 2100 * tk.target;
      const t = Math.min(1, (now - tk.t0) / dur);
      const prev = tk.p;
      tk.p = tk.target * easeInOut(t);
      const pt = pointAt(tk.p);
      const v = Math.abs(tk.p - prev) * 60;
      tk.x = pt.x; tk.y = pt.y; tk.angle = pt.angle;
      tk.sx = 1 + Math.min(0.55, v * 1.6); tk.sy = 1 / tk.sx;
      if (!tk.passedSig && tk.p >= GATE_SIG - 0.005) { tk.passedSig = true; pulse('sig', tk.d.result === 'rejected' ? 'bad' : 'ok'); }
      if (!tk.passedSeen && tk.p >= GATE_SEEN - 0.005 && tk.d.result !== 'rejected') {
        tk.passedSeen = true; pulse('seen', tk.d.result === 'duplicate' ? 'warn' : 'ok');
      }
      if (t >= 1) {
        if (tk.d.result === 'rejected') { burst(tk.x, tk.y); sfx('shatter'); tk.phase = 'gone'; emit('landed', tk.d); }
        else if (tk.d.result === 'duplicate') { tk.phase = 'bounce'; tk.t0 = now; tk.bounceFrom = tk.p; sfx('boing'); }
        // Reserve the jar slot when the bean starts falling, so beans launched close together never share a spot.
        else { tk.phase = 'fall'; tk.vy = 1.5; tk.slot = jarSlot(slotSeq++); }
      }
    } else if (tk.phase === 'bounce') {
      const t = (now - tk.t0) / 1000;
      const offset = 0.11 * Math.exp(-4.2 * t) * Math.sin(t * 13) + 0.06 * Math.min(1, t * 3);
      tk.p = tk.bounceFrom - Math.abs(offset);
      const pt = pointAt(tk.p);
      tk.x = pt.x; tk.y = pt.y - Math.abs(Math.sin(t * 13)) * 14 * Math.exp(-3 * t); tk.angle = pt.angle + Math.sin(t * 22) * 25 * Math.exp(-2.5 * t);
      tk.sx = 1 + 0.25 * Math.sin(t * 26) * Math.exp(-3 * t); tk.sy = 1 / tk.sx;
      if (t > 0.9) tk.opacity = Math.max(0, 1 - (t - 0.9) * 2.5);
      if (t > 1.3) { tk.phase = 'gone'; emit('landed', tk.d); }
    } else if (tk.phase === 'fall') {
      tk.vy += 0.9;
      tk.y += tk.vy;
      tk.x += (tk.slot.x - tk.x) * 0.16;
      tk.angle += (tk.slot.rot - tk.angle) * 0.12;
      tk.sx = 1 - Math.min(0.2, tk.vy * 0.012); tk.sy = 1 / tk.sx;
      if (tk.y >= tk.slot.y) {
        tk.phase = 'gone';
        beans.push({ id: tk.id, x: tk.slot.x, y: tk.slot.y, rot: tk.slot.rot, delay: Math.random() * 3, tone: tk.d.result === 'ignored' ? 1 : 0 });
        if (beans.length > 56) beans.splice(0, 8);
        flash.jar = true;
        sfx('plop');
        window.setTimeout(() => (flash.jar = false), 380);
        emit('landed', tk.d);
      }
    }
  }
  for (let i = tokens.length - 1; i >= 0; i--) if (tokens[i]!.phase === 'gone') tokens.splice(i, 1);
  for (const s of shards) { s.vy += 0.35; s.x += s.vx; s.y += s.vy; s.rot += s.vr; s.life -= 0.022; }
  for (let i = shards.length - 1; i >= 0; i--) if (shards[i]!.life <= 0) shards.splice(i, 1);
  raf = requestAnimationFrame(tick);
}

onMounted(() => {
  length = pathEl.value!.getTotalLength();
  const s = pointAt(GATE_SIG); gatePoints.sig = { x: s.x, y: s.y };
  const e = pointAt(GATE_SEEN); gatePoints.seen = { x: e.x, y: e.y };
  raf = requestAnimationFrame(tick);
});
onBeforeUnmount(() => cancelAnimationFrame(raf));

defineExpose({ launch, busy: () => tokens.length > 0 });
</script>

<template>
  <svg class="pipe" viewBox="0 70 1000 400" role="img" aria-label="Each Stripe event travels through a signature check and a duplicate check before it reaches your orders database">
    <defs>
      <linearGradient id="beanFill" x1="0" x2="1">
        <stop offset="0" stop-color="#7a4a30" />
        <stop offset="1" stop-color="#3c2216" />
      </linearGradient>
      <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="3" stdDeviation="2.5" flood-opacity="0.25" /></filter>
    </defs>

    <!-- track -->
    <path :d="PATH" class="track-bed" />
    <path ref="pathEl" :d="PATH" class="track" />
    <path :d="PATH" class="track-flow" />

    <!-- source -->
    <g class="source" filter="url(#soft)">
      <rect x="10" y="118" width="96" height="64" rx="18" />
      <text x="58" y="148" text-anchor="middle" class="node-title">Stripe</text>
      <text x="58" y="166" text-anchor="middle" class="node-sub">sends events</text>
    </g>

    <!-- gates -->
    <g :transform="`translate(${gatePoints.sig.x} ${gatePoints.sig.y})`" class="gate" :class="flash.sig">
      <circle r="30" class="gate-ring" />
      <path d="M -9 1 L -2 8 L 11 -7" class="gate-icon" />
      <text y="58" text-anchor="middle" class="gate-label">Real Stripe signature?</text>
    </g>
    <g :transform="`translate(${gatePoints.seen.x} ${gatePoints.seen.y})`" class="gate" :class="flash.seen">
      <circle r="30" class="gate-ring" />
      <path d="M -10 0 a 10 10 0 1 0 10 -10 M 0 -10 l -5 -5 M 0 -10 l -5 5" class="gate-icon" />
      <text y="-44" text-anchor="middle" class="gate-label">Handled before?</text>
    </g>

    <!-- jar -->
    <g class="jar" :class="{ hit: flash.jar }">
      <path d="M 788 258 h 168 v 10 q 0 6 -6 8 v 124 q 0 26 -26 26 h -104 q -26 0 -26 -26 v -124 q -6 -2 -6 -8 z" class="jar-glass" />
      <g v-for="b in beans" :key="b.id" :transform="`translate(${b.x} ${b.y}) rotate(${b.rot})`">
        <g class="bean-idle" :style="{ animationDelay: `${b.delay}s` }">
          <ellipse rx="9" ry="6.2" :fill="b.tone ? '#9aa79f' : 'url(#beanFill)'" />
          <path d="M -6 0 q 3 -2.5 6 0 t 6 0" class="crease" />
        </g>
      </g>
      <text x="872" y="452" text-anchor="middle" class="node-title jar-title">Your orders database</text>
    </g>

    <!-- moving tokens -->
    <g v-for="tk in tokens" :key="tk.id" :transform="`translate(${tk.x} ${tk.y}) rotate(${tk.angle}) scale(${tk.sx} ${tk.sy})`" :opacity="tk.opacity">
      <ellipse rx="13" ry="9" :class="['token', tk.d.result]" />
      <path d="M -9 0 q 4.5 -3.5 9 0 t 9 0" class="crease" />
    </g>

    <g v-for="s in shards" :key="s.id" :transform="`translate(${s.x} ${s.y}) rotate(${s.rot})`" :opacity="Math.max(0, s.life)">
      <path d="M 0 -5 L 4 4 L -4 3 z" class="shard" />
    </g>
  </svg>
</template>

<style scoped>
.pipe { width: 100%; height: auto; overflow: visible; display: block; }
.track-bed { fill: none; stroke: var(--paper-deep); stroke-width: 34; stroke-linecap: round; }
.track { fill: none; stroke: #fff; stroke-width: 22; stroke-linecap: round; }
.track-flow { fill: none; stroke: var(--line); stroke-width: 3; stroke-dasharray: 2 14; stroke-linecap: round; animation: flow 1.6s linear infinite; }
@keyframes flow { to { stroke-dashoffset: -32; } }

.source rect { fill: var(--ink); }
.node-title { font-family: var(--font-display); font-weight: 700; font-size: 19px; fill: #fff; }
.node-sub { font-size: 11px; fill: #c9d3c6; }
.jar-title { fill: var(--ink); font-size: 15px; }

.gate-ring { fill: #fff; stroke: var(--ink); stroke-width: 3; transition: fill 0.2s, stroke 0.2s, transform 0.25s var(--spring); }
.gate-icon { fill: none; stroke: var(--ink); stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; }
.gate-label { font-family: var(--font-display); font-weight: 600; font-size: 15px; fill: var(--ink); }
.gate { transition: transform 0.3s var(--spring); }
.gate.ok .gate-ring { fill: var(--ok); stroke: var(--ok); }
.gate.warn .gate-ring { fill: var(--warn); stroke: var(--warn); }
.gate.bad .gate-ring { fill: var(--bad); stroke: var(--bad); }
.gate.ok .gate-icon, .gate.warn .gate-icon, .gate.bad .gate-icon { stroke: #fff; }
.gate.ok .gate-ring, .gate.warn .gate-ring, .gate.bad .gate-ring { animation: boing 0.5s var(--spring); }
@keyframes boing { 0% { transform: scale(1); } 35% { transform: scale(1.22); } 100% { transform: scale(1); } }

.jar-glass { fill: rgba(255, 255, 255, 0.55); stroke: var(--ink); stroke-width: 3; transform-origin: 872px 426px; transition: transform 0.3s var(--spring); }
.jar.hit .jar-glass { animation: squish 0.38s var(--spring); }
@keyframes squish { 0% { transform: scale(1, 1); } 40% { transform: scale(1.04, 0.96); } 100% { transform: scale(1, 1); } }

.token { stroke: rgba(0, 0, 0, 0.25); stroke-width: 1; }
.token.processed, .token.ignored { fill: url(#beanFill); }
.token.duplicate { fill: var(--warn); }
.token.rejected { fill: var(--bad); }
.crease { fill: none; stroke: rgba(255, 230, 200, 0.55); stroke-width: 1.6; stroke-linecap: round; }
.shard { fill: var(--bad); }

.bean-idle { animation: jiggle 3.2s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
@keyframes jiggle { 0%, 100% { transform: rotate(0deg) translateY(0); } 45% { transform: rotate(6deg) translateY(-1px); } 55% { transform: rotate(-4deg) translateY(0); } }
</style>
