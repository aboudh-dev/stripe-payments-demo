<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import PaymentsView from './components/PaymentsView.vue';
import RepairView from './components/RepairView.vue';
import { story } from './lib/api';

const tab = ref<'payments' | 'repair'>(new URLSearchParams(location.search).get('tab') === 'repair' ? 'repair' : 'payments');
const payments = ref<InstanceType<typeof PaymentsView> | null>(null);
const repair = ref<InstanceType<typeof RepairView> | null>(null);

// Story-mode helpers used by the video recorder: a smooth fake cursor and a caption bar.
const cursor = reactive({ x: -100, y: -100, down: false, visible: false });
const caption = ref('');

declare global {
  interface Window {
    __demo?: Record<string, unknown>;
    __storyDone?: boolean;
  }
}

function moveCursor(x: number, y: number, ms = 900): Promise<void> {
  cursor.visible = true;
  const sx = cursor.x < 0 ? x - 220 : cursor.x;
  const sy = cursor.y < 0 ? y + 160 : cursor.y;
  const cx = (sx + x) / 2 + (Math.random() * 120 - 60);
  const cy = Math.min(sy, y) - 80;
  const t0 = performance.now();
  return new Promise((resolve) => {
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / ms);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const u = 1 - e;
      cursor.x = u * u * sx + 2 * u * e * cx + e * e * x;
      cursor.y = u * u * sy + 2 * u * e * cy + e * e * y;
      if (t < 1) requestAnimationFrame(step);
      else resolve();
    };
    requestAnimationFrame(step);
  });
}

onMounted(() => {
  window.__demo = {
    tab: (t: 'payments' | 'repair') => (tab.value = t),
    payments: () => payments.value,
    repair: () => repair.value,
    cursorTo: moveCursor,
    press: async (down: boolean) => { cursor.down = down; },
    hideCursor: () => (cursor.visible = false),
    caption: (text: string) => (caption.value = text),
    now: () => performance.now(),
  };
});
</script>

<template>
  <div class="frame" :class="{ story }">
    <header class="top">
      <div class="brand">
        <svg viewBox="0 0 40 40" width="34" height="34" aria-hidden="true"><ellipse cx="20" cy="20" rx="15" ry="11" fill="#4a2c1d" transform="rotate(-25 20 20)" /><path d="M 9 25 q 6 -9 11 -5 t 11 -5" stroke="#e9b872" stroke-width="2.4" fill="none" stroke-linecap="round" /></svg>
        <span>Demo Roastery</span>
      </div>
      <nav class="tabs" aria-label="Demo sections">
        <button :class="{ on: tab === 'payments' }" data-testid="tab-payments" @click="tab = 'payments'">Live payments</button>
        <button :class="{ on: tab === 'repair' }" data-testid="tab-repair" @click="tab = 'repair'">Order repair</button>
      </nav>
      <span class="mode">Stripe test mode, no real money</span>
    </header>

    <main>
      <KeepAlive>
        <PaymentsView v-if="tab === 'payments'" ref="payments" />
        <RepairView v-else ref="repair" />
      </KeepAlive>
    </main>

    <div v-if="caption" class="caption" aria-live="polite">{{ caption }}</div>
    <div v-show="cursor.visible" class="cursor" :class="{ down: cursor.down }" :style="{ transform: `translate(${cursor.x}px, ${cursor.y}px)` }" aria-hidden="true">
      <svg width="30" height="30" viewBox="0 0 30 30"><path d="M4 3 L4 24 L10 18 L14 27 L18 25.5 L14 16.5 L22 16.5 Z" fill="#1f2a24" stroke="#fff" stroke-width="2" stroke-linejoin="round" /></svg>
    </div>
  </div>
</template>

<style scoped>
.frame { max-width: 1760px; margin: 0 auto; padding: 22px clamp(16px, 3vw, 56px) 40px; }
.top { display: flex; align-items: center; gap: 24px; margin-bottom: clamp(18px, 3vh, 40px); flex-wrap: wrap; }
.brand { display: flex; align-items: center; gap: 10px; font-family: var(--font-display); font-weight: 800; font-size: 22px; letter-spacing: -0.02em; }
.tabs { display: flex; gap: 4px; background: var(--paper-deep); padding: 5px; border-radius: 999px; }
.tabs button { border: 0; background: transparent; padding: 9px 18px; border-radius: 999px; font-weight: 600; cursor: pointer; transition: background-color 0.2s, transform 0.2s var(--spring); }
.tabs button.on { background: var(--ink); color: #fff; }
.tabs button:active { transform: scale(0.95); }
.mode { margin-left: auto; font-size: 14px; font-weight: 600; color: var(--ink-soft); background: #fff; border: 2px dashed var(--line); padding: 6px 12px; border-radius: 999px; }
.caption {
  position: fixed; left: 50%; bottom: 34px; transform: translateX(-50%); z-index: 50; background: var(--ink); color: #fff;
  font-family: var(--font-display); font-weight: 700; font-size: 34px; letter-spacing: -0.01em; padding: 14px 28px; border-radius: 22px;
  box-shadow: 0 18px 40px -12px rgba(0, 0, 0, 0.45); animation: cap 0.45s var(--spring); max-width: 80vw; text-align: center;
}
@keyframes cap { from { transform: translate(-50%, 24px) scale(0.92); opacity: 0; } to { transform: translateX(-50%); opacity: 1; } }
.cursor { position: fixed; left: 0; top: 0; z-index: 60; pointer-events: none; transition: scale 0.12s; }
.cursor.down svg { transform: scale(0.82); }
.cursor svg { transition: transform 0.12s var(--spring); filter: drop-shadow(0 3px 4px rgba(0, 0, 0, 0.3)); }
</style>
