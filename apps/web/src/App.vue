<script setup lang="ts">
import { computed } from "vue";
import DialogueUsage from "./DialogueUsage.vue";
import ManagerRequestCard from "./ManagerRequestCard.vue";
import { useDemo } from "./use-demo";
import ManagerTiming from "./ManagerTiming.vue";

const {
  credentials, connected, cases, selected, detail, usage, usageUnavailable, bubbles, draft, busy, error,
  running, thread, active, assistedReady, connect, run, send, handoff, loadManualCase, manualDesk,
} = useDemo();

const questions = computed(() => bubbles.value.reduce((count, bubble) => (
  bubble.role === "assistant" ? count + (bubble.text.match(/\?/g)?.length ?? 0) : count
), 0));
</script>

<template>
  <header class="masthead">
    <div class="mark" aria-hidden="true">↶</div>
    <div>
      <h1>Возвраты</h1>
      <p>Агент и платёжная сверка через ЮKassa MCP</p>
    </div>
  </header>

  <main v-if="!connected" class="sign-in">
    <form class="panel" @submit.prevent="connect">
      <h2>Открыть демо</h2>
      <label for="manager-token">Токен менеджера</label>
      <input id="manager-token" v-model="credentials" type="password" autocomplete="off" required>
      <button type="submit" class="primary" :disabled="busy">Подключиться</button>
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
      <DialogueUsage v-if="usage || usageUnavailable" :usage="usage" :unavailable="usageUnavailable" />
    </section>

    <section class="panel manager" aria-labelledby="manager-title">
      <h2 id="manager-title">Результат сценария</h2>
      <p v-if="!detail" class="empty">Карточка появится, если обращение передадут менеджеру.</p>
      <ManagerRequestCard v-else :detail="detail" />
    </section>
    <ManagerTiming :load-case="loadManualCase" :desk="manualDesk" :assisted-request="assistedReady ? detail : null" />
  </main>
</template>
