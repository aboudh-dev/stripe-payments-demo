<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { api, money, sfx, type Finding, type StoreRow } from '../lib/api';

type TileState = 'idle' | 'ok' | 'problem' | 'ghost' | 'fixed' | 'removed';
interface Tile {
  key: string;
  order_no: string | null;
  customer: string;
  amount: number;
  status: string;
  state: TileState;
  problem: string;
  fix: string;
  kind: Finding['kind'] | null;
}

const tiles = reactive<Tile[]>([]);
const phase = ref<'loading' | 'ready' | 'scanning' | 'found' | 'fixing' | 'done' | 'error'>('loading');
const message = ref('');
const findings = ref<Finding[]>([]);

const STATUS: Record<string, string> = { paid: 'Paid', unpaid: 'Unpaid', refunded: 'Refunded', failed: 'Payment failed' };

const problems = computed(() => findings.value.filter((f) => f.kind !== 'ok'));
const summary = computed(() => {
  const p = problems.value;
  const sum = (k: Finding['kind'][]) => p.filter((f) => k.includes(f.kind)).reduce((a, f) => a + f.stripe.amount, 0);
  return {
    stuck: sum(['missed_payment', 'missing_order']),
    refunds: sum(['refund_not_synced']),
    unpaid: sum(['shipped_unpaid']),
    other: p.filter((f) => f.kind === 'duplicate' || f.kind === 'amount_mismatch').length,
  };
});

function fromStore(rows: StoreRow[]) {
  tiles.splice(0, tiles.length, ...rows.map((r) => ({ key: r.order_no, order_no: r.order_no, customer: r.customer, amount: r.amount, status: r.status, state: 'idle' as TileState, problem: '', fix: '', kind: null })));
}

async function reset() {
  phase.value = 'loading';
  findings.value = [];
  try {
    const { store } = await api.repairReset();
    fromStore(store);
    phase.value = 'ready';
  } catch (e) {
    phase.value = 'error';
    message.value = e instanceof Error ? e.message : String(e);
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function scan() {
  phase.value = 'scanning';
  try {
    const [res] = await Promise.all([api.repairScan(), wait(1500)]);
    findings.value = res.findings;
    for (const f of res.findings) {
      const t = tiles.find((x) => x.key === f.key);
      if (t) {
        Object.assign(t, { problem: f.problem, fix: f.fix, kind: f.kind });
      } else if (f.kind === 'missing_order') {
        tiles.push({ key: f.key, order_no: null, customer: f.customer, amount: f.stripe.amount, status: f.stripe.status, state: 'idle', problem: f.problem, fix: f.fix, kind: f.kind });
      }
    }
    // reveal row by row, like a scanner passing over them
    for (const t of tiles) {
      t.state = t.kind === 'missing_order' ? 'ghost' : t.kind && t.kind !== 'ok' ? 'problem' : 'ok';
      sfx(t.state === 'ok' ? 'tick' : 'thud');
      await wait(t.state === 'ok' ? 60 : 170);
    }
    phase.value = 'found';
  } catch (e) {
    phase.value = 'error';
    message.value = e instanceof Error ? e.message : String(e);
  }
}

async function repair() {
  phase.value = 'fixing';
  try {
    const res = await api.repairFix();
    const stillWrong = res.findings.filter((f) => f.kind !== 'ok').length;
    for (const t of tiles) {
      if (t.state !== 'problem' && t.state !== 'ghost') continue;
      const f = findings.value.find((x) => x.key === t.key);
      if (!f) continue;
      if (f.kind === 'duplicate') { t.state = 'removed'; sfx('crumple'); }
      else {
        t.status = f.stripe.status;
        t.amount = f.stripe.amount;
        t.state = 'fixed';
        sfx('pop');
      }
      await wait(260);
    }
    await wait(500);
    for (let i = tiles.length - 1; i >= 0; i--) if (tiles[i]!.state === 'removed') tiles.splice(i, 1);
    message.value = stillWrong === 0 ? `Your store now matches Stripe: ${tiles.length} of ${tiles.length} orders correct.` : `${stillWrong} still differ. Run the comparison again.`;
    phase.value = 'done';
    sfx('success');
  } catch (e) {
    phase.value = 'error';
    message.value = e instanceof Error ? e.message : String(e);
  }
}

onMounted(reset);
defineExpose({ scan, repair, reset, phase });
</script>

<template>
  <section class="repair">
    <div class="intro">
      <h1>Your store says one thing. Stripe says another.</h1>
      <p class="lede">
        Missed webhooks and half-finished integrations leave orders out of sync: paid orders stuck as unpaid, refunds still marked paid,
        orders shipped on failed cards. This compares every order with live Stripe data and fixes it.
      </p>
      <div class="actions">
        <button v-if="phase === 'ready' || phase === 'scanning'" class="cta press" data-testid="scan" :disabled="phase === 'scanning'" @click="scan">
          {{ phase === 'scanning' ? 'Comparing with Stripe…' : 'Compare with Stripe' }}
        </button>
        <button v-if="phase === 'found' || phase === 'fixing'" class="cta fix press" data-testid="repair" :disabled="phase === 'fixing' || problems.length === 0" @click="repair">
          {{ phase === 'fixing' ? 'Repairing…' : `Repair ${problems.length} orders` }}
        </button>
        <button v-if="phase === 'done' || phase === 'error'" class="cta ghost-btn press" data-testid="reset" @click="reset">Break it again</button>
      </div>

      <dl v-if="phase === 'found' || phase === 'fixing' || phase === 'done'" class="tally" :class="{ done: phase === 'done' }">
        <div><dt>Paid but stuck or missing</dt><dd>{{ money(summary.stuck) }}</dd></div>
        <div><dt>Refunded, still marked paid</dt><dd>{{ money(summary.refunds) }}</dd></div>
        <div><dt>Shipped on a failed payment</dt><dd>{{ money(summary.unpaid) }}</dd></div>
        <div><dt>Duplicates and wrong amounts</dt><dd>{{ summary.other }}</dd></div>
      </dl>
      <p v-if="message" class="message" :class="{ ok: phase === 'done' }" aria-live="polite">{{ message }}</p>
    </div>

    <div class="board" :class="{ scanning: phase === 'scanning' }">
      <div class="board-head"><span>Your store's orders</span><span v-if="phase !== 'loading'">{{ tiles.filter((t) => t.state !== 'ghost').length }} records</span></div>
      <div class="grid">
        <article v-for="t in tiles" :key="t.key" class="tile" :class="t.state" :data-kind="t.kind ?? ''">
          <div class="face">
            <div class="row1">
              <span class="no">{{ t.order_no ?? 'No record' }}</span>
              <span class="amt">{{ money(t.amount) }}</span>
            </div>
            <div class="who">{{ t.customer }}</div>
            <span class="status" :class="t.status">{{ STATUS[t.status] ?? t.status }}</span>
            <p v-if="t.state === 'problem' || t.state === 'ghost'" class="why">{{ t.problem }}</p>
            <p v-if="t.state === 'fixed'" class="why fixed-note">Fixed: {{ t.fix.charAt(0).toLowerCase() + t.fix.slice(1) }}</p>
          </div>
        </article>
      </div>
      <div class="beam" aria-hidden="true" />
    </div>
  </section>
</template>

<style scoped>
.repair { display: grid; grid-template-columns: minmax(340px, 0.78fr) 1.5fr; gap: clamp(20px, 3vw, 56px); align-items: start; }
h1 { font-family: var(--font-display); font-weight: 800; font-size: clamp(38px, 3.8vw, 68px); line-height: 0.97; letter-spacing: -0.035em; margin: 0 0 18px; }
.lede { font-size: 18px; color: var(--ink-soft); max-width: 36ch; margin: 0 0 26px; }
.actions { display: flex; gap: 10px; }
.cta { background: var(--crema); border-radius: 16px; padding: 16px 22px; font-weight: 700; font-size: 18px; }
.cta.fix { background: var(--ok); color: #fff; }
.ghost-btn { background: #fff; border: 2px solid var(--ink); }
.tally { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 24px 0 0; }
.tally div { background: var(--card); border: 2px solid var(--ink); border-radius: 18px; padding: 12px 14px; animation: pop 0.45s var(--spring) both; }
.tally div:nth-child(2) { animation-delay: 0.06s; } .tally div:nth-child(3) { animation-delay: 0.12s; } .tally div:nth-child(4) { animation-delay: 0.18s; }
.tally dt { font-size: 13px; color: var(--ink-soft); }
.tally dd { margin: 2px 0 0; font-family: var(--font-display); font-weight: 800; font-size: 32px; color: var(--bad); }
.tally.done dd { color: var(--ok); }
@keyframes pop { from { transform: scale(0.85); opacity: 0; } to { transform: none; opacity: 1; } }
.message { font-weight: 700; margin-top: 16px; }
.message.ok { color: var(--ok); font-size: 20px; }

.board { position: relative; background: var(--card); border: 2px solid var(--ink); border-radius: 32px; padding: 20px; overflow: hidden; min-height: 560px; }
.board-head { display: flex; justify-content: space-between; font-weight: 700; margin-bottom: 14px; color: var(--ink-soft); }
.grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.tile { perspective: 700px; }
.face {
  background: var(--paper); border-radius: 18px; padding: 12px 14px; min-height: 118px; border: 2px solid transparent;
  transition: background-color 0.3s, border-color 0.3s, transform 0.5s var(--spring);
  transform-style: preserve-3d;
}
.row1 { display: flex; justify-content: space-between; font-family: var(--font-display); font-weight: 700; }
.amt { font-size: 18px; }
.who { font-size: 14px; color: var(--ink-soft); margin: 2px 0 8px; }
.status { display: inline-block; border-radius: 999px; padding: 3px 10px; font-size: 12px; font-weight: 700; background: #fff; }
.status.paid { color: var(--ok); } .status.unpaid { color: var(--warn); } .status.refunded { color: #5a6cc4; } .status.failed { color: var(--bad); }
.why { font-size: 12.5px; font-weight: 600; margin: 8px 0 0; line-height: 1.25; }
.tile.ok .face { border-color: rgba(31, 157, 99, 0.35); }
.tile.problem .face { background: #fde9e7; border-color: var(--bad); animation: wobble 0.6s var(--spring), nag 2.4s ease-in-out 0.6s infinite; }
.tile.problem .why { color: var(--bad); }
.tile.ghost .face { background: transparent; border: 2px dashed var(--bad); animation: wobble 0.6s var(--spring), nag 2.4s ease-in-out 0.6s infinite; }
.tile.ghost .why { color: var(--bad); }
.tile.fixed .face { background: #e3f5ea; border-color: var(--ok); animation: flip 0.6s var(--spring); }
.tile.fixed .why { color: var(--ok); }
.tile.removed .face { animation: crumple 0.5s ease-in forwards; }
@keyframes wobble { 0% { transform: scale(1); } 30% { transform: scale(1.06) rotate(-2deg); } 60% { transform: scale(0.98) rotate(1.5deg); } 100% { transform: none; } }
@keyframes nag { 0%, 100% { transform: rotate(0); } 50% { transform: rotate(-0.8deg) translateY(-1px); } }
@keyframes flip { 0% { transform: rotateY(0); } 50% { transform: rotateY(90deg) scale(0.96); } 100% { transform: rotateY(0); } }
@keyframes crumple { to { transform: scale(0.2) rotate(18deg); opacity: 0; } }
.beam { position: absolute; top: 0; bottom: 0; width: 140px; left: -160px; background: linear-gradient(90deg, transparent, rgba(233, 184, 114, 0.55), transparent); pointer-events: none; }
.board.scanning .beam { animation: sweep 1.4s ease-in-out infinite; }
@keyframes sweep { to { left: 110%; } }
@media (max-width: 900px) { .repair { grid-template-columns: 1fr; } .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
