<script setup lang="ts">
import { computed, ref } from "vue";
import { useDemo } from "./use-demo";
import ManagerTiming from "./ManagerTiming.vue";
import { formatRubles as money } from "./money";

const {
  credentials, connected, manager, mode, resultNote, cases, selected, entries, detail, bubbles, draft, busy, error,
  running, thread, active, preparedDemoId, connect, inspect, run, send, handoff, loadManualCase, manualDesk,
} = useDemo();
const managerLogin = ref(false);

const shortId = (id: string) => `№${id.slice(0, 8)}`;
const lines = computed(() => detail.value?.lines ?? detail.value?.facts?.lines ?? []);
const reason = computed(() => detail.value?.evidence?.reason.quote ?? detail.value?.facts?.reason?.quote);
const questions = computed(() => bubbles.value.reduce((count, bubble) => (
  bubble.role === "assistant" ? count + (bubble.text.match(/\?/g)?.length ?? 0) : count
), 0));

const fieldLabel: Record<string, string> = {
  order: "номер заказа", product: "товар", quantity: "количество", reason: "причина возврата", intent: "действие",
};
</script>

<template>
  <header class="masthead">
    <div class="mark" aria-hidden="true">↶</div>
    <div>
      <h1>Возвраты</h1>
      <p>Агент и платёжная сверка через ЮKassa MCP</p>
    </div>
    <button v-if="mode === 'visitor'" type="button" class="sign-in-toggle"
      :aria-expanded="managerLogin" @click="managerLogin = !managerLogin">Вход менеджера</button>
  </header>

  <main v-if="mode === 'loading'" class="sign-in">
    <p class="panel" role="status">Открываем демо…</p>
  </main>
  <main v-else-if="!connected || (managerLogin && !manager)" class="sign-in">
    <form class="panel" @submit.prevent="connect">
      <h2>Вход менеджера</h2>
      <label for="manager-token">Токен менеджера</label>
      <input id="manager-token" v-model="credentials" type="password" autocomplete="off" required>
      <button type="submit" class="primary" :disabled="busy">Подключиться</button>
      <button v-if="mode === 'visitor'" type="button" class="ghost" :disabled="busy" @click="managerLogin = false">Вернуться к демо</button>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
    </form>
  </main>

  <main v-else class="workspace">
    <section class="panel scenarios" aria-labelledby="scenario-title">
      <h2 id="scenario-title">Сценарии</h2>
      <fieldset>
        <legend class="visually-hidden">Выберите сценарий</legend>
        <label v-for="scenario in cases" :key="scenario.id" class="scenario"
          :class="{ selected: selected === scenario.id }">
          <input v-model="selected" :value="scenario.id" type="radio" name="scenario" :disabled="busy">
          <span>
            <strong>{{ scenario.title }}</strong>
            <small>{{ scenario.description }}</small>
          </span>
        </label>
      </fieldset>
      <button type="button" class="primary run" :disabled="!selected || busy" @click="run">
        {{ busy && running === selected ? "Обработка…" : "Запустить" }}
      </button>
    </section>

    <section class="panel chat" aria-labelledby="chat-title">
      <div class="panel-header">
        <h2 id="chat-title">Чат с клиентом</h2>
        <span v-if="bubbles.length" class="count">{{ questions }} уточн.</span>
      </div>
      <div ref="thread" class="thread" aria-live="polite" role="log">
        <p v-if="!bubbles.length" class="empty">Запустите сценарий, чтобы увидеть переписку.</p>
        <div v-for="bubble in bubbles" :key="bubble.id" class="bubble" :class="bubble.role">
          <small>{{ bubble.role === "customer" ? "Клиент" : "Агент" }}</small>
          <p>{{ bubble.text }}</p>
        </div>
        <p v-if="busy && bubbles.length" class="pending" role="status">Обрабатываем обращение…</p>
      </div>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <form v-if="active" class="composer" @submit.prevent="send">
        <label class="visually-hidden" for="message">Сообщение клиента</label>
        <input id="message" v-model="draft" placeholder="Сообщение клиента" maxlength="8000" :disabled="busy">
        <button class="primary" type="submit" :disabled="busy || !draft.trim()">Отправить</button>
      </form>
      <button v-if="active" type="button" class="ghost" :disabled="busy" @click="handoff">Позвать менеджера</button>
    </section>

    <section class="panel manager" aria-labelledby="manager-title">
      <div class="panel-header">
        <h2 id="manager-title">{{ manager ? "Очередь менеджера" : "Результат кейса" }}</h2>
        <span v-if="manager" class="count">{{ entries.length }}</span>
      </div>
      <p v-if="manager && !entries.length" class="empty">Здесь появятся заявки и обращения.</p>
      <p v-if="!manager && !detail" class="empty">{{ resultNote || "Здесь появится результат выбранного сценария." }}</p>
      <ul v-if="manager && entries.length" class="queue">
        <li v-for="entry in entries" :key="entry.id">
          <button type="button" class="entry" :class="{ selected: detail?.id === entry.id }"
            @click="inspect(entry.type, entry.id)">
            <span>
              <strong>{{ entry.type === "refund_request" ? "Заявка на возврат" : "Нужен менеджер" }}</strong>
              <small>{{ entry.orderId ?? "Заказ уточняется" }} · {{ shortId(entry.id) }}</small>
            </span>
            <span v-if="entry.requestedKopecks !== undefined">{{ money(entry.requestedKopecks) }}</span>
          </button>
        </li>
      </ul>

      <article v-if="detail" class="card">
        <div class="panel-header">
          <h3>{{ detail.type === "refund_request" ? "Заявка на возврат" : "Обращение" }}</h3>
          <span class="state">На проверке</span>
        </div>
        <p class="order">{{ shortId(detail.id) }}<template v-if="detail.orderId"> · {{ detail.orderId }}</template></p>
        <ul v-if="lines.length" class="lines">
          <li v-for="line in lines" :key="line.lineId">
            <span>{{ line.title }}</span><span>{{ line.quantity === null ? "Количество уточняется" : line.quantity + ' шт.' }}</span>
          </li>
        </ul>
        <p v-if="reason"><strong>Причина</strong> {{ reason }}</p>
        <p v-if="detail.missing?.length"><strong>Нужно уточнить</strong> {{ detail.missing.map(field => fieldLabel[field] ?? field).join(", ") }}</p>
        <div v-if="detail.payment" class="payment">
          <strong>ЮKassa MCP</strong>
          <p>{{ detail.payment.status === "succeeded" ? "Оплата подтверждена" : "Оплата требует проверки" }} · {{ money(detail.payment.amountKopecks) }}</p>
          <p v-if="detail.history?.status === 'unavailable'">История возвратов требует сверки в кабинете.</p>
        </div>
        <div v-if="detail.requestedKopecks !== undefined" class="total">
          <span>Сумма заявки</span><strong>{{ money(detail.requestedKopecks) }}</strong>
        </div>
        <details v-if="detail.customerMessages.length">
          <summary>Переписка клиента</summary>
          <p v-for="message in detail.customerMessages" :key="message.id">{{ message.text }}</p>
        </details>
        <p v-if="manager && (detail.payment || detail.paymentId)"><strong>ID платежа</strong> <code>{{ detail.payment?.id ?? detail.paymentId }}</code></p>
        <a v-if="manager && (detail.payment || detail.paymentId)" class="primary link"
          href="https://yookassa.ru/my/payments" target="_blank" rel="noopener noreferrer">Перейти в ЮKassa ↗</a>
      </article>
    </section>
    <ManagerTiming v-if="manager" :load-case="loadManualCase" :desk="manualDesk" :assisted-ready="Boolean(preparedDemoId) && detail?.id === preparedDemoId" />
  </main>
</template>
