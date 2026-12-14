<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import Pipe from './Pipe.vue';
import CheckoutSheet from './CheckoutSheet.vue';
import Odometer from './Odometer.vue';
import { api, money, sfx, type Delivery } from '../lib/api';

const pipe = ref<InstanceType<typeof Pipe> | null>(null);
const sheet = ref<null | 'bag' | 'subscription'>(null);
const ledger = reactive<(Delivery & { fresh: boolean })[]>([]);
const counts = reactive({ processed: 0, duplicate: 0, rejected: 0 });
const lastEventId = ref<string | null>(null);
const sending = ref<'' | 'retry' | 'forged'>('');
const toolNote = ref('');

let after = 0;
let timer = 0;
const queue: Delivery[] = [];
let launching = false;

async function poll() {
  try {
    const { deliveries } = await api.feed(after);
    for (const d of deliveries) {
      after = Math.max(after, d.seq);
      queue.push(d);
    }
    void drain();
  } catch {
    /* transient network error: try again next tick */
  }
  timer = window.setTimeout(poll, 900);
}

async function drain() {
  if (launching) return;
  launching = true;
  while (queue.length) {
    pipe.value?.launch(queue.shift()!);
    await new Promise((r) => setTimeout(r, 520));
  }
  launching = false;
}

function onLanded(d: Delivery) {
  if (d.result === 'processed' || d.result === 'ignored') counts.processed++;
  if (d.result === 'duplicate') counts.duplicate++;
  if (d.result === 'rejected') counts.rejected++;
  if (d.result === 'processed' && d.event_id && d.type?.startsWith('checkout.session')) lastEventId.value = d.event_id;
  ledger.unshift({ ...d, fresh: true });
  sfx('row');
  if (ledger.length > 7) ledger.pop();
  window.setTimeout(() => { const r = ledger.find((x) => x.seq === d.seq); if (r) r.fresh = false; }, 900);
}

async function resend() {
  if (!lastEventId.value) return;
  sending.value = 'retry';
  try { await api.retry(lastEventId.value); toolNote.value = 'Stripe resent the same event. Watch it bounce.'; }
  catch (e) { toolNote.value = e instanceof Error ? e.message : String(e); }
  finally { sending.value = ''; }
}

async function forge() {
  sending.value = 'forged';
  try { await api.forged(); toolNote.value = 'Someone faked a "paid" message. Watch it break.'; }
  catch (e) { toolNote.value = e instanceof Error ? e.message : String(e); }
  finally { sending.value = ''; }
}

const resultLabel: Record<string, string> = { processed: 'Applied', duplicate: 'Duplicate blocked', rejected: 'Forgery rejected', ignored: 'Acknowledged' };
const pretty = (t: string | null) => (t ?? 'unsigned request').replace(/_/g, ' ');
const hasEvents = computed(() => ledger.length > 0);

onMounted(poll);
onBeforeUnmount(() => clearTimeout(timer));
defineExpose({ open: (k: 'bag' | 'subscription') => (sheet.value = k), resend, forge, pipeBusy: () => pipe.value?.busy() ?? false });
</script>

<template>
  <section class="payments">
    <div class="shop">
      <h1>Every payment lands exactly once.</h1>
      <p class="lede">Real Stripe checkout in test mode. Each payment sends events to the shop's server, which checks they're genuine, skips repeats and only then updates the order.</p>

      <div class="products">
        <article class="product">
          <div class="bag bag-blend" aria-hidden="true"><span>House<br />Blend</span></div>
          <div class="info">
            <h2>House Blend bag</h2>
            <p>340 g, medium roast</p>
          </div>
          <button class="buy press" data-testid="buy-bag" @click="sheet = 'bag'">Buy for $18</button>
        </article>
        <article class="product">
          <div class="bag bag-choice" aria-hidden="true"><span>Roaster's<br />Choice</span></div>
          <div class="info">
            <h2>Monthly subscription</h2>
            <p>A new single-origin each month</p>
          </div>
          <button class="buy press" data-testid="buy-sub" @click="sheet = 'subscription'">Subscribe, $16/mo</button>
        </article>
      </div>

      <div class="tools">
        <p class="tools-title">Things that break real integrations:</p>
        <div class="tool-row">
          <button class="tool press" data-testid="resend" :disabled="!lastEventId || sending !== ''" @click="resend">Stripe sends it twice</button>
          <button class="tool press bad" data-testid="forge" :disabled="sending !== ''" @click="forge">Someone fakes a payment</button>
        </div>
        <p class="tool-note" aria-live="polite">{{ toolNote || (lastEventId ? '' : 'Make a test purchase first to try a repeat delivery.') }}</p>
      </div>

      <CheckoutSheet v-if="sheet" :key="sheet" :kind="sheet" @close="sheet = null" />
    </div>

    <div class="machine">
      <Pipe ref="pipe" @landed="onLanded" />
      <div class="stats">
        <div class="stat"><Odometer :value="counts.processed" /><span>events applied</span></div>
        <div class="stat warn"><Odometer :value="counts.duplicate" /><span>repeats skipped</span></div>
        <div class="stat bad"><Odometer :value="counts.rejected" /><span>fakes rejected</span></div>
      </div>
      <ol class="ledger" aria-live="polite">
        <li v-if="!hasEvents" class="empty">Waiting for the first event. Buy a bag to start the flow.</li>
        <li v-for="row in ledger" :key="row.seq" :class="[row.result, { fresh: row.fresh }]">
          <span class="chip">{{ resultLabel[row.result] }}</span>
          <code>{{ pretty(row.type) }}</code>
          <span class="note">{{ row.note }}</span>
          <span class="amt">{{ row.result === 'processed' ? money(row.amount, row.currency ?? 'usd') : '' }}</span>
        </li>
      </ol>
    </div>
  </section>
</template>

<style scoped>
.payments { display: grid; grid-template-columns: minmax(340px, 0.78fr) 1.5fr; gap: clamp(20px, 3vw, 56px); align-items: start; }
.shop { position: relative; min-height: 640px; }
h1 { font-family: var(--font-display); font-weight: 800; font-size: clamp(40px, 4.3vw, 76px); line-height: 0.95; letter-spacing: -0.035em; margin: 0 0 18px; font-variation-settings: 'opsz' 96; }
.lede { font-size: 18px; color: var(--ink-soft); max-width: 34ch; margin: 0 0 28px; }
.products { display: grid; gap: 14px; }
.product { display: grid; grid-template-columns: 74px 1fr auto; gap: 16px; align-items: center; background: var(--card); border-radius: 22px; padding: 14px 16px 14px 14px; border: 2px solid var(--ink); }
.product h2 { font-family: var(--font-display); font-size: 20px; margin: 0; }
.product p { margin: 2px 0 0; color: var(--ink-soft); font-size: 14px; }
.bag { width: 74px; height: 84px; border-radius: 12px 12px 18px 18px; display: grid; place-items: center; color: #fff; font-family: var(--font-display); font-weight: 700; font-size: 12px; text-align: center; line-height: 1.05; position: relative; animation: sway 4s ease-in-out infinite; transform-origin: bottom center; }
.bag::before { content: ''; position: absolute; top: 8px; left: 10px; right: 10px; height: 3px; border-radius: 2px; background: rgba(255, 255, 255, 0.4); }
.bag-blend { background: var(--bean); }
.bag-choice { background: #2f5d50; animation-delay: -2s; }
@keyframes sway { 0%, 100% { transform: rotate(-2deg); } 50% { transform: rotate(2deg) scaleY(1.02); } }
.product:hover .bag { animation-duration: 1.2s; }
.buy { background: var(--crema); border-radius: 14px; padding: 12px 16px; font-weight: 700; white-space: nowrap; }

.tools { margin-top: 26px; }
.tools-title { font-weight: 600; margin: 0 0 10px; }
.tool-row { display: flex; gap: 10px; flex-wrap: wrap; }
.tool { background: #fff; border-radius: 999px; padding: 10px 16px; font-weight: 600; border: 2px solid var(--ink); }
.tool.bad { color: var(--bad); }
.tool-note { min-height: 22px; margin: 10px 0 0; color: var(--ink-soft); font-size: 14px; }

.machine { background: var(--card); border-radius: 32px; padding: clamp(14px, 2vw, 28px); border: 2px solid var(--ink); }
.stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 4px 0 14px; }
.stat { background: var(--paper); border-radius: 18px; padding: 12px 16px; display: flex; flex-direction: column; }
.stat :deep(.odo) { font-family: var(--font-display); font-weight: 800; font-size: 44px; color: var(--ok); }
.stat.warn :deep(.odo) { color: var(--warn); }
.stat.bad :deep(.odo) { color: var(--bad); }
.stat span:last-child { color: var(--ink-soft); font-size: 14px; }

.ledger { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; min-height: 300px; align-content: start; }
.ledger li { display: grid; grid-template-columns: 150px minmax(0, 1fr) auto; grid-template-areas: 'chip code amt' 'chip note amt'; column-gap: 14px; align-items: center; background: var(--paper); border-radius: 16px; padding: 10px 14px; transform-origin: top center; }
.ledger li.fresh { animation: click-in 0.55s var(--spring); }
@keyframes click-in { 0% { transform: translateY(-14px) scale(0.94); opacity: 0; background: #fff6df; } 60% { background: #fff6df; } 100% { transform: none; opacity: 1; } }
.ledger li.empty { display: block; color: var(--ink-soft); text-align: center; padding: 26px; }
.chip { grid-area: chip; justify-self: start; border-radius: 999px; padding: 5px 12px; font-weight: 700; font-size: 13px; color: #fff; background: var(--ok); }
.duplicate .chip { background: var(--warn); }
.rejected .chip { background: var(--bad); }
.ignored .chip { background: var(--ink-soft); }
code { grid-area: code; font-family: var(--font-code); font-size: 13px; color: var(--ink-soft); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.note { grid-area: note; font-weight: 600; }
.amt { grid-area: amt; font-family: var(--font-display); font-weight: 700; font-size: 20px; }

@media (max-width: 900px) {
  .payments { grid-template-columns: 1fr; }
  .shop { min-height: 0; }
  .ledger li { grid-template-columns: 1fr auto; grid-template-areas: 'chip amt' 'code code' 'note note'; }
}
</style>
