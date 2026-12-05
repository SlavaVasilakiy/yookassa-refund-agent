<script setup lang="ts">
import { computed } from "vue";
import type { ManagerDetail } from "./demo-api";
import { formatRubles as money } from "./money";

const props = defineProps<{ detail: ManagerDetail; headingTag?: "h3" | "h4" }>();
const lines = computed(() => props.detail.lines ?? props.detail.facts?.lines ?? []);
const reason = computed(() => props.detail.evidence?.reason.quote ?? props.detail.facts?.reason?.quote);
const refunded = computed(() => props.detail.history?.status === "available"
  ? props.detail.history.refunds.reduce((total, refund) => total + (refund.status === "succeeded" ? refund.amountKopecks : 0), 0)
  : null);
const refundCount = computed(() => props.detail.history?.status === "available" ? props.detail.history.refunds.length : null);

const fieldLabel: Record<string, string> = {
  order: "номер заказа", product: "товар", quantity: "количество", reason: "причина возврата", intent: "действие",
};
const historyStatus = {
  available: "список получен",
  forbidden: "токену запрещён доступ к списку",
  unsupported: "инструмент недоступен для этого подключения",
  lookup_failed: "не удалось получить данные",
};
</script>

<template>
  <article class="card request-card">
    <div class="panel-header">
      <component :is="headingTag ?? 'h3'">{{ detail.type === "refund_request" ? "Заявка на возврат" : "Нужен менеджер" }}</component>
      <span class="state">На проверке</span>
    </div>
    <p class="order">№{{ detail.id.slice(0, 8) }}<template v-if="detail.orderId"> · {{ detail.orderId }}</template></p>
    <p v-if="detail.reason === 'customer_requested_handoff'">Клиент попросил подключить менеджера.</p>
    <p v-else-if="detail.reason === 'refund_history_unavailable'">Нужно проверить историю возвратов в ЮKassa.</p>
    <p v-else-if="detail.reason === 'reported_refund_request_not_found'">Клиент говорит, что уже подавал заявку. В системе её нет.</p>
    <ul v-if="lines.length" class="lines">
      <li v-for="line in lines" :key="line.lineId">
        <span>{{ line.title }}</span><span>{{ line.quantity === null ? "Количество уточняется" : line.quantity + ' шт.' }}</span>
      </li>
    </ul>
    <p v-if="reason"><strong>Причина</strong> {{ reason }}</p>
    <p v-if="detail.missing?.length"><strong>Нужно уточнить</strong> {{ detail.missing.map(field => fieldLabel[field] ?? field).join(", ") }}</p>
    <div v-if="detail.payment" class="payment">
      <strong>Платёж ЮKassa</strong>
      <p>{{ detail.payment.status === "succeeded" ? "Оплата подтверждена" : "Оплата требует проверки" }} · {{ money(detail.payment.amountKopecks) }}</p>
      <p v-if="refunded !== null">Уже возвращено — {{ money(refunded) }}.</p>
      <p v-else-if="detail.history?.status === 'unavailable'">История возвратов требует сверки в кабинете.</p>
    </div>
    <div v-if="detail.requestedKopecks !== undefined" class="total">
      <span>Сумма заявки</span><strong>{{ money(detail.requestedKopecks) }}</strong>
    </div>
    <details class="verification">
      <summary>Источники проверки</summary>
      <dl v-if="detail.receipt || detail.payment?.source || detail.history?.mcp || detail.history?.rest">
        <div v-if="detail.receipt?.source === 'rest'">
          <dt>Товары и цены из чека</dt>
          <dd>REST ЮKassa · <code>GET /v3/receipts</code></dd>
          <dd>Позиций: {{ detail.receipt.lineCount }} · Сумма чека: {{ money(detail.receipt.amountKopecks) }}</dd>
        </div>
        <div>
          <dt>Оплата</dt>
          <dd v-if="detail.payment?.source === 'mcp'">MCP ЮKassa · <code>get_payment</code> · {{ detail.payment.status }} · {{ money(detail.payment.amountKopecks) }}</dd>
          <dd v-else-if="detail.payment">Источник проверки оплаты не сохранён.</dd>
          <dd v-else>Подтверждение оплаты не получено.</dd>
        </div>
        <div v-if="detail.history?.mcp || detail.history?.rest">
          <dt>История возвратов</dt>
          <dd v-if="detail.history.mcp">
            MCP ЮKassa<template v-if="detail.history.mcp.tool"> · <code>{{ detail.history.mcp.tool }}</code></template>
            · {{ historyStatus[detail.history.mcp.status] }}<template v-if="detail.history.mcp.status === 'available' && refundCount !== null">. Записей: {{ refundCount }}</template>
          </dd>
          <dd v-if="detail.history.rest">
            REST ЮKassa · <code>GET /v3/refunds</code> · {{ detail.history.rest === 'available' ? `Записей: ${refundCount}` : 'данные не получены' }}
          </dd>
        </div>
      </dl>
      <p v-else>Для этой карточки источники проверки не сохранены.</p>
    </details>
    <details v-if="detail.customerMessages.length">
      <summary>Переписка клиента</summary>
      <p v-for="message in detail.customerMessages" :key="message.id">{{ message.text }}</p>
    </details>
    <p v-if="detail.payment || detail.paymentId"><strong>ID платежа</strong> <code>{{ detail.payment?.id ?? detail.paymentId }}</code></p>
    <a v-if="detail.payment || detail.paymentId" class="primary link"
      href="https://yookassa.ru/my/payments" target="_blank" rel="noopener noreferrer">Перейти в ЮKassa ↗</a>
  </article>
</template>

<style scoped>
.verification {
  padding: .65rem .75rem;
  border: 1px solid var(--line);
  border-radius: 9px;
}
.verification dl { display: grid; gap: .65rem; margin: .65rem 0 0; }
.verification dt { font-weight: 650; }
.verification dd { margin: .18rem 0 0; overflow-wrap: anywhere; }
</style>
