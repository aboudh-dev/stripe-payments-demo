<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { loadStripe, type StripeEmbeddedCheckout } from '@stripe/stripe-js';
import { api } from '../lib/api';

const props = defineProps<{ kind: 'bag' | 'subscription' }>();
const emit = defineEmits<{ close: []; paid: [] }>();

const mountEl = ref<HTMLDivElement | null>(null);
const state = ref<'loading' | 'ready' | 'paid' | 'error'>('loading');
const error = ref('');
let checkout: StripeEmbeddedCheckout | null = null;

onMounted(async () => {
  try {
    const { publishableKey } = await api.config();
    const stripe = await loadStripe(publishableKey);
    if (!stripe) throw new Error('Stripe.js did not load. Check your connection and try again.');
    checkout = await stripe.createEmbeddedCheckoutPage({
      fetchClientSecret: async () => (await api.checkout(props.kind)).clientSecret,
      onComplete: () => {
        state.value = 'paid';
        emit('paid');
        window.setTimeout(() => emit('close'), 1400);
      },
    });
    checkout.mount(mountEl.value!);
    state.value = 'ready';
  } catch (e) {
    state.value = 'error';
    error.value = e instanceof Error ? e.message : String(e);
  }
});

onBeforeUnmount(() => checkout?.destroy());
</script>

<template>
  <div class="sheet" data-testid="checkout-sheet">
    <header>
      <div>
        <h3>{{ kind === 'bag' ? 'House Blend, one bag' : "Roaster's Choice, monthly" }}</h3>
        <p>Test mode. Card <b>4242 4242 4242 4242</b> pays, <b>4000 0000 0000 0002</b> is declined.</p>
      </div>
      <button class="close press" aria-label="Close checkout" @click="emit('close')">×</button>
    </header>
    <div v-if="state === 'loading'" class="loading"><span class="dot" /><span class="dot" /><span class="dot" /></div>
    <p v-if="state === 'error'" class="err">{{ error }}</p>
    <div v-if="state === 'paid'" class="paid">Paid. Watch the event roll in.</div>
    <div ref="mountEl" class="mount" :class="{ hidden: state === 'paid' }" />
  </div>
</template>

<style scoped>
.sheet {
  position: absolute; inset: 0; z-index: 5; background: var(--card); border-radius: 28px; padding: 22px 22px 10px;
  box-shadow: 0 30px 60px -20px rgba(31, 42, 36, 0.45), 0 0 0 3px var(--ink);
  display: flex; flex-direction: column; animation: up 0.5s var(--spring);
}
@keyframes up { from { transform: translateY(40px) scale(0.96); opacity: 0; } to { transform: none; opacity: 1; } }
header { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; }
h3 { font-family: var(--font-display); font-size: 26px; margin: 0; letter-spacing: -0.01em; }
header p { margin: 4px 0 0; color: var(--ink-soft); font-size: 14px; }
.close { width: 42px; height: 42px; border-radius: 50%; background: var(--paper); font-size: 24px; line-height: 1; flex: none; }
.mount { flex: 1; overflow: auto; margin-top: 14px; border-radius: 16px; }
.mount.hidden { display: none; }
.loading { display: flex; gap: 10px; justify-content: center; padding: 60px 0; }
.dot { width: 14px; height: 14px; border-radius: 50%; background: var(--bean); animation: hop 0.9s var(--spring) infinite; }
.dot:nth-child(2) { animation-delay: 0.12s; } .dot:nth-child(3) { animation-delay: 0.24s; }
@keyframes hop { 0%, 100% { transform: translateY(0); } 40% { transform: translateY(-14px); } }
.paid { margin: auto; font-family: var(--font-display); font-size: 30px; font-weight: 700; color: var(--ok); animation: up 0.5s var(--spring); }
.err { color: var(--bad); }
</style>
