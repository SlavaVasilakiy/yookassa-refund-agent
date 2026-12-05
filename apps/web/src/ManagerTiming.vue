<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import type { ManagerDetail, ManualCase, ManualDesk } from "./demo-api";
import ManagerOrderDesk from "./ManagerOrderDesk.vue";
import ManagerRequestCard from "./ManagerRequestCard.vue";

const props = defineProps<{ loadCase: () => Promise<ManualCase>; desk: ManualDesk; assistedRequest: ManagerDetail | null }>();
type Lane = "manual" | "assisted";
interface Run {
  startedAt: number | null;
  elapsedMs: number;
  state: "idle" | "running" | "paused" | "finished";
  questions: number;
}

const newRun = (): Run => ({ startedAt: null, elapsedMs: 0, state: "idle", questions: 0 });
const runs = ref<Record<Lane, Run>>({ manual: newRun(), assisted: newRun() });
const example = ref<ManualCase>();
const waiting = ref(false);
const error = ref("");
const manualTurns = ref<string[]>([]);
const manualAttempt = ref(0);
const timedRequest = ref<ManagerDetail | null>(null);
const questionDraft = ref("");
const assistedQuestions = ref<string[]>([]);
const now = ref(0);
let interval: ReturnType<typeof setInterval> | undefined;

const lanes = [
  { id: "manual", title: "Вручную" },
  { id: "assisted", title: "С заявкой Агента" },
] as const;
const running = computed(() => lanes.some(({ id }) => runs.value[id].state === "running"));
const result = computed(() => {
  const { manual, assisted } = runs.value;
  if (manual.state !== "finished" || assisted.state !== "finished") return null;
  return {
    seconds: Math.round((manual.elapsedMs - assisted.elapsedMs) / 1000),
    questions: manual.questions - assistedQuestions.value.length,
  };
});

onMounted(() => { interval = setInterval(() => { if (running.value) now.value = performance.now(); }, 250); });
onUnmounted(() => { if (interval) clearInterval(interval); });

function start(lane: Lane) {
  const startedAt = performance.now();
  now.value = startedAt;
  runs.value[lane] = { ...newRun(), state: "running", startedAt };
}

async function begin(lane: Lane) {
  if (waiting.value || running.value) return;
  error.value = "";
  if (lane === "assisted") {
    if (!props.assistedRequest) return;
    timedRequest.value = props.assistedRequest;
    questionDraft.value = "";
    assistedQuestions.value = [];
  } else {
    waiting.value = true;
    try {
      example.value = await props.loadCase();
      manualTurns.value = [example.value.initial];
      manualAttempt.value += 1;
    } catch {
      error.value = "Ручной сценарий недоступен.";
      return;
    } finally {
      waiting.value = false;
    }
  }
  start(lane);
}

function change(lane: Lane, state: "paused" | "finished") {
  const run = runs.value[lane];
  if (run.startedAt !== null) run.elapsedMs += performance.now() - run.startedAt;
  run.startedAt = null;
  run.state = state;
}

function resume(lane: Lane) {
  const startedAt = performance.now();
  now.value = startedAt;
  runs.value[lane].startedAt = startedAt;
  runs.value[lane].state = "running";
}

function answer() {
  const run = runs.value.manual;
  const step = example.value?.steps[run.questions];
  if (run.state !== "running" || !step) return;
  manualTurns.value.push(step.question, step.answer);
  run.questions += 1;
}

function recordQuestion() {
  const text = questionDraft.value.trim();
  if (runs.value.assisted.state !== "running" || !text) return;
  assistedQuestions.value.push(text);
  questionDraft.value = "";
}

function timestamp(run: Run) {
  const total = Math.floor((run.elapsedMs + (run.startedAt === null ? 0 : Math.max(0, now.value - run.startedAt))) / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}
</script>

<template>
  <details class="panel timing">
    <summary>Замер работы менеджера</summary>
    <p class="empty">Один частичный возврат в двух режимах. Поставьте таймер на паузу, пока ждёте ответа. Остановите, когда сверили платёж, товар и сумму.</p>
    <div class="timing-grid">
      <section v-for="lane in lanes" :key="lane.id" class="card">
        <div class="panel-header">
          <h3>{{ lane.title }}</h3>
          <strong class="stopwatch">{{ timestamp(runs[lane.id]) }}</strong>
        </div>
        <p v-if="runs[lane.id].state !== 'idle'">Вопросов менеджера клиенту — {{ lane.id === "manual" ? runs.manual.questions : assistedQuestions.length }}</p>
        <button v-if="runs[lane.id].state === 'idle' || runs[lane.id].state === 'finished'" type="button" class="primary"
          :disabled="waiting || running || (lane.id === 'assisted' && !assistedRequest)" @click="begin(lane.id)">
          {{ runs[lane.id].state === 'finished' ? "Начать заново" : "Начать замер" }}
        </button>
        <p v-if="lane.id === 'assisted' && runs.assisted.state === 'idle' && !assistedRequest" class="empty">
          Запустите «Частичный возврат», чтобы получить заявку для замера.
        </p>
        <template v-if="runs[lane.id].state === 'running' || runs[lane.id].state === 'paused'">
          <div class="timing-actions">
            <button v-if="runs[lane.id].state === 'running'" type="button" class="ghost" @click="change(lane.id, 'paused')">Пауза</button>
            <button v-else type="button" class="ghost" :disabled="running" @click="resume(lane.id)">Продолжить</button>
            <button v-if="lane.id === 'assisted'" type="button" class="primary" @click="change(lane.id, 'finished')">Сверка завершена</button>
          </div>
        </template>
        <template v-if="lane.id === 'assisted' && timedRequest">
          <ManagerRequestCard :key="timedRequest.id" :detail="timedRequest" heading-tag="h4" class="timing-request" />
          <details v-if="runs.assisted.state !== 'finished'" class="timing-questions">
            <summary>Нужно уточнение у клиента?</summary>
            <form class="desk-form" @submit.prevent="recordQuestion">
              <label for="assisted-question">Какой вопрос задал бы менеджер?</label>
              <div class="desk-controls">
                <input id="assisted-question" v-model="questionDraft" maxlength="500" :disabled="runs.assisted.state !== 'running'">
                <button type="submit" class="primary" :disabled="runs.assisted.state !== 'running' || !questionDraft.trim()">Записать вопрос</button>
              </div>
            </form>
          </details>
          <ul v-if="assistedQuestions.length" class="timing-question-list" aria-label="Вопросы менеджера">
            <li v-for="(question, index) in assistedQuestions" :key="index">{{ question }}</li>
          </ul>
        </template>
        <div v-if="lane.id === 'manual' && manualTurns.length" class="timing-thread" aria-live="polite">
          <p v-for="(text, index) in manualTurns" :key="index"><strong>{{ index % 2 === 0 ? "Клиент" : "Менеджер" }}</strong> {{ text }}</p>
          <button v-if="runs.manual.state === 'running' && example?.steps[runs.manual.questions]"
            type="button" class="ghost" @click="answer">{{ example.steps[runs.manual.questions].question }}</button>
        </div>
        <ManagerOrderDesk v-if="lane.id === 'manual' && example" :key="manualAttempt"
          :api="desk" :expected="example.selection" :active="runs.manual.state === 'running'"
          @verified="change('manual', 'finished')" />
      </section>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="result" class="timing-result">
      С заявкой Агента: {{ result.seconds >= 0 ? "быстрее на" : "дольше на" }} {{ Math.abs(result.seconds) }} с.
      Разница в числе вопросов: {{ result.questions }}.
    </p>
  </details>
</template>
