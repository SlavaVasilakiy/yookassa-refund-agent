<script setup lang="ts">
import { computed } from "vue";
import type { DialogueUsage } from "./demo-api";

const props = defineProps<{ usage: DialogueUsage | null; unavailable: boolean }>();
const number = new Intl.NumberFormat("ru-RU");
const rubles = new Intl.NumberFormat("ru-RU", {
  style: "currency", currency: "RUB", minimumFractionDigits: 2, maximumFractionDigits: 6,
});
const model = computed(() => props.usage?.model);
const reads = computed(() => props.usage?.reads ?? []);
const cost = computed(() => model.value?.pricedCalls ? rubles.format(model.value.costMicrorubles / 1_000_000) : "—");
const operationNames: Record<string, string> = {
  "mcp:connect": "MCP · подключение",
  "mcp:tools/list": "MCP · tools/list",
  "mcp:get_payment": "MCP · get_payment",
  "mcp:get_refunds_list": "MCP · get_refunds_list",
  "mcp:get_refunds": "MCP · get_refunds",
  "rest:receipts": "REST · GET /v3/receipts",
  "rest:payments": "REST · GET /v3/payments/{id}",
  "rest:refunds": "REST · GET /v3/refunds",
};
</script>

<template>
  <details class="usage">
    <summary>
      <strong>Расход диалога</strong>
      <span v-if="model?.reportedCalls">{{ number.format(model.input + model.output) }} токенов · {{ cost }}</span>
    </summary>
    <p v-if="unavailable" role="status">Не удалось обновить расход диалога.</p>
    <dl v-if="model">
      <div><dt>Вызовы Алисы Flash</dt><dd>{{ model.calls }}<template v-if="model.failed"> · С ошибкой: {{ model.failed }}</template></dd></div>
      <div v-if="model.reportedCalls"><dt>Входящие токены</dt><dd>{{ number.format(model.input) }} · Из кеша: {{ number.format(model.cached) }}</dd></div>
      <div v-if="model.reportedCalls"><dt>Исходящие токены</dt><dd>{{ number.format(model.output) }}</dd></div>
      <div><dt>Стоимость Алисы по тарифу</dt><dd>{{ cost }}</dd></div>
    </dl>
    <p v-if="model && model.reportedCalls < model.calls">Токены получены для {{ model.reportedCalls }} из {{ model.calls }} вызовов.</p>
    <p v-if="model && model.pricedCalls < model.calls">Стоимость рассчитана для {{ model.pricedCalls }} из {{ model.calls }} вызовов.</p>
    <p v-if="reads.length" class="usage-heading">Обращения к ЮKassa</p>
    <dl v-if="reads.length">
      <div v-for="read in reads" :key="read.operation">
        <dt>{{ operationNames[read.operation] ?? read.operation }}</dt>
        <dd>{{ read.calls }}<template v-if="read.failed"> · С ошибкой: {{ read.failed }}</template></dd>
      </div>
    </dl>
  </details>
</template>

<style scoped>
.usage { margin-top: .8rem; padding-top: .65rem; border-top: 1px solid var(--line); font-size: .89rem; }
.usage summary span { float: right; margin-inline-start: .5rem; color: var(--muted); font-variant-numeric: tabular-nums; }
.usage dl { display: grid; gap: .3rem; margin: .55rem 0; }
.usage dl div { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .25rem .5rem; }
.usage dd { margin: 0; font-variant-numeric: tabular-nums; }
.usage-heading { font-weight: 650; }
</style>
