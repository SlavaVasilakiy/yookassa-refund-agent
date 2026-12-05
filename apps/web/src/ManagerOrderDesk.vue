<script setup lang="ts">
import { ref } from "vue";
import type { ManualCase, ManualDesk, ManualOrder, ManualPayment } from "./demo-api";
import { formatRubles, parseRubles } from "./money";

const props = defineProps<{ api: ManualDesk; expected: ManualCase["selection"]; active: boolean }>();
const emit = defineEmits<{ verified: [] }>();

const number = ref("");
const found = ref<{ number: string } | null>(null);
const order = ref<ManualOrder | null>(null);
const payment = ref<ManualPayment | null>(null);
const lineId = ref("");
const quantity = ref("");
const amount = ref("");
const busy = ref(false);
const error = ref("");

async function search() {
  if (!props.active || busy.value || !number.value.trim()) return;
  error.value = "";
  found.value = null;
  order.value = null;
  payment.value = null;
  lineId.value = "";
  quantity.value = "";
  amount.value = "";
  busy.value = true;
  try {
    found.value = await props.api.search(number.value.trim());
    if (!found.value) error.value = "Заказ не найден. Проверьте номер из переписки.";
  } catch {
    error.value = "Не удалось выполнить поиск. Проверьте формат номера и повторите.";
  } finally {
    busy.value = false;
  }
}

async function openOrder() {
  if (!props.active || busy.value || !found.value) return;
  error.value = "";
  busy.value = true;
  try {
    order.value = await props.api.open(found.value.number);
  } catch {
    error.value = "Не удалось загрузить чек заказа.";
  } finally {
    busy.value = false;
  }
}

async function checkPayment() {
  if (!props.active || busy.value || !order.value) return;
  error.value = "";
  busy.value = true;
  try {
    payment.value = await props.api.payment(order.value.number);
  } catch {
    error.value = "Не удалось проверить платёж в ЮKassa.";
  } finally {
    busy.value = false;
  }
}

function verify() {
  if (!props.active || !order.value || !payment.value) return;
  const selected = order.value.lines.find(line => line.id === lineId.value);
  const count = Number(quantity.value);
  const entered = parseRubles(amount.value);
  const receiptTotal = order.value.lines.reduce((sum, line) => sum + line.unitPriceKopecks * line.quantity, 0);

  if (order.value.number.toUpperCase() !== props.expected.orderNumber.toUpperCase()) {
    error.value = "Открыт другой заказ. Сверьте номер с сообщением клиента.";
  } else if (payment.value.status !== "succeeded" || !payment.value.paid || !payment.value.refundable) {
    error.value = "ЮKassa не подтвердила, что по этому платежу возможен возврат.";
  } else if (!Number.isSafeInteger(receiptTotal) || receiptTotal !== payment.value.amountKopecks) {
    error.value = "Сумма чека расходится с суммой платежа.";
  } else if (!selected || selected.title !== props.expected.itemName || count !== props.expected.quantity ||
      count > selected.quantity) {
    error.value = "Сверьте выбранный товар и количество с просьбой клиента.";
  } else if (entered === null || entered <= 0 || entered !== selected.unitPriceKopecks * count) {
    error.value = "Сумма должна совпадать с ценой выбранной позиции, умноженной на количество возврата.";
  } else if (payment.value.refundedKopecks === null ||
      entered > payment.value.amountKopecks - payment.value.refundedKopecks) {
    error.value = "Сумму нужно дополнительно сверить с предыдущими возвратами.";
  } else {
    error.value = "";
    emit("verified");
  }
}
</script>

<template>
  <section class="manual-desk" aria-labelledby="manual-desk-title">
    <h4 id="manual-desk-title">Админка магазина</h4>

    <form class="desk-form" @submit.prevent="search">
      <label for="manual-order-number">Номер заказа</label>
      <div class="desk-controls">
        <input id="manual-order-number" v-model="number" placeholder="Введите номер из чата" :disabled="!active || busy" required>
        <button type="submit" class="primary" :disabled="!active || busy">Найти заказ</button>
      </div>
    </form>

    <div v-if="found && !order" class="desk-result">
      <strong>{{ found.number }}</strong>
      <button type="button" class="ghost" :disabled="!active || busy" @click="openOrder">Открыть заказ</button>
    </div>

    <form v-if="order" class="desk-form" @submit.prevent="verify">
      <fieldset class="receipt-items" :disabled="!active || busy">
        <legend>Товары по чеку · {{ order.number }}</legend>
        <label v-for="line in order.lines" :key="line.id" class="receipt-line">
          <input v-model="lineId" type="radio" name="manual-receipt-line" :value="line.id" required>
          <span>{{ line.title }}</span>
          <small>{{ line.quantity }} шт. × {{ formatRubles(line.unitPriceKopecks) }}</small>
        </label>
      </fieldset>

      <button v-if="!payment" type="button" class="ghost" :disabled="!active || busy" @click="checkPayment">Проверить платёж</button>
      <div v-else class="payment">
        <strong>{{ payment.status === "succeeded" && payment.paid ? "Оплата подтверждена" : "Оплата требует проверки" }}</strong>
        <p>{{ formatRubles(payment.amountKopecks) }} · REST ЮKassa</p>
        <p>Уже возвращено — {{ payment.refundedKopecks === null ? "данные недоступны" : formatRubles(payment.refundedKopecks) }}.</p>
        <p>ID платежа <code>{{ payment.id }}</code></p>
      </div>

      <div v-if="payment" class="desk-controls desk-amount">
        <label>Количество к возврату <input v-model="quantity" inputmode="numeric" :disabled="!active || busy" required></label>
        <label>Сумма, ₽ <input v-model="amount" inputmode="decimal" :disabled="!active || busy" required></label>
      </div>
      <button v-if="payment" type="submit" class="primary" :disabled="!active || busy">Сверка завершена</button>
    </form>

    <p v-if="busy" role="status" class="pending">Загружаем данные…</p>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
  </section>
</template>
