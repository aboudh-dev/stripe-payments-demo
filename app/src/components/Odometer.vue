<script setup lang="ts">
import { computed } from 'vue';
const props = defineProps<{ value: number }>();
const digits = computed(() => String(Math.max(0, props.value)).padStart(2, '0').split('').map(Number));
</script>

<template>
  <span class="odo" :aria-label="String(value)">
    <span v-for="(d, i) in digits" :key="i" class="col">
      <span class="strip" :style="{ transform: `translateY(-${d * 10}%)` }">
        <span v-for="n in 10" :key="n">{{ n - 1 }}</span>
      </span>
    </span>
  </span>
</template>

<style scoped>
.odo { display: inline-flex; font-variant-numeric: tabular-nums; }
.col { display: inline-block; height: 1em; overflow: hidden; line-height: 1; }
.strip { display: flex; flex-direction: column; transition: transform 0.7s var(--spring); }
.strip span { height: 1em; }
</style>
