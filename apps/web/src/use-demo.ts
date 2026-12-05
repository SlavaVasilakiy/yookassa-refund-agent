import { computed, nextTick, onMounted, ref } from "vue";
import { demoApi, localError } from "./demo-api";
import type { ChatReply, DemoCase, DemoSession, ManagerDetail, QueueItem } from "./demo-api";

interface Bubble {
  id: string;
  role: "customer" | "assistant";
  text: string;
}

export function useDemo() {
  const credentials = ref("");
  const mode = ref<"loading" | "visitor" | "manager" | "unavailable">("loading");
  const connected = computed(() => mode.value === "visitor" || mode.value === "manager");
  const manager = computed(() => mode.value === "manager");
  const resultNote = ref("");
  const cases = ref<DemoCase[]>([]);
  const selected = ref("");
  const entries = ref<QueueItem[]>([]);
  const detail = ref<ManagerDetail | null>(null);
  const preparedDemoId = ref("");
  const bubbles = ref<Bubble[]>([]);
  const draft = ref("");
  const busy = ref(false);
  const error = ref("");
  const running = ref("");
  const thread = ref<HTMLElement | null>(null);
  const closed = ref(false);
  const active = computed(() => manager.value && Boolean(session.value) && !closed.value);
  const session = ref<DemoSession | null>(null);
  let managerToken = "";
  const unsent = ref<{ id: string; text: string } | null>(null);
  let detailVersion = 0;
  const pendingMessage = () => unsent.value?.text ?? "";

  async function refreshQueue() {
    const [refunds, handoffs] = await Promise.all([
      demoApi.list(managerToken, "refund_request"),
      demoApi.list(managerToken, "manual_handoff"),
    ]);
    entries.value = [...refunds.items, ...handoffs.items]
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  onMounted(async () => {
    try {
      const result = await demoApi.publicCases();
      cases.value = result.items;
      selected.value = result.items[0]?.id ?? "";
      mode.value = "visitor";
    } catch {
      mode.value = "unavailable";
    }
  });

  async function connect() {
    if (!credentials.value.trim() || busy.value) return;
    busy.value = true;
    error.value = "";
    try {
      managerToken = credentials.value.trim();
      const result = await demoApi.cases(managerToken);
      await refreshQueue();
      cases.value = result.items;
      selected.value = result.items[0]?.id ?? "";
      mode.value = "manager";
      bubbles.value = [];
      detail.value = null;
      resultNote.value = "";
      credentials.value = "";
    } catch (failure) {
      managerToken = "";
      error.value = localError(failure);
    } finally {
      busy.value = false;
    }
  }

  async function inspect(type: QueueItem["type"], id: string) {
    const version = ++detailVersion;
    try {
      const result = await demoApi.detail(managerToken, type, id);
      if (version === detailVersion) detail.value = result;
    } catch (failure) {
      if (version === detailVersion) error.value = localError(failure);
    }
  }

  function bubble(role: Bubble["role"], text: string) {
    bubbles.value.push({ id: crypto.randomUUID(), role, text });
    void nextTick(() => {
      if (thread.value) thread.value.scrollTop = thread.value.scrollHeight;
    });
  }

  async function receive(reply: ChatReply) {
    if (reply.text) bubble("assistant", reply.text);
    const type = reply.type === "submitted" ? "refund_request" : reply.type === "transferred" ? "manual_handoff" : null;
    if (type && reply.requestId) {
      closed.value = true;
      if (type === "refund_request" && running.value === "partial") preparedDemoId.value = reply.requestId;
      await refreshQueue();
      await inspect(type, reply.requestId);
    }
  }

  async function sendTurn(text: string) {
    if (!session.value) return;
    if (!unsent.value || unsent.value.text !== text) {
      unsent.value = { id: crypto.randomUUID(), text };
      bubble("customer", text);
    }
    const { reply } = await demoApi.send(session.value, unsent.value.id, text);
    unsent.value = null;
    await receive(reply);
  }

  async function runPublic() {
    const started = await demoApi.openPublic(running.value);
    for (const [index, text] of started.messages.entries()) {
      bubble("customer", text);
      const response = await demoApi.publicStep(started, index + 1);
      if (response.step.reply.text) bubble("assistant", response.step.reply.text);
      if (!response.done) continue;

      detail.value = response.detail;
      if (response.detail?.type === "manual_handoff" && response.step.reply.type !== "transferred") {
        bubble("assistant", "Переписка и собранные данные готовы для менеджера.");
      }
      if (response.step.reply.type === "refund_status") resultNote.value = response.step.reply.text ?? "";
      break;
    }
  }

  async function run() {
    if (!selected.value || busy.value) return;
    busy.value = true;
    running.value = selected.value;
    error.value = "";
    bubbles.value = [];
    detail.value = null;
    resultNote.value = "";
    detailVersion += 1;
    draft.value = "";
    closed.value = false;
    session.value = null;
    unsent.value = null;
    try {
      if (!manager.value) {
        await runPublic();
        return;
      }
      const started = await demoApi.open(managerToken, running.value);
      session.value = started;
      for (const message of started.messages) {
        await sendTurn(message);
        if (closed.value) break;
      }
      if (started.handoff && !closed.value) await receive(await demoApi.handoff(started));
    } catch (failure) {
      error.value = localError(failure);
      draft.value = pendingMessage();
    } finally {
      busy.value = false;
    }
  }

  async function send() {
    const text = draft.value.trim();
    if (!text || !active.value || busy.value) return;
    busy.value = true;
    error.value = "";
    try {
      await sendTurn(text);
      draft.value = "";
    } catch (failure) {
      error.value = localError(failure);
    } finally {
      busy.value = false;
    }
  }

  async function handoff() {
    if (!session.value || !active.value || busy.value) return;
    busy.value = true;
    error.value = "";
    try {
      await receive(await demoApi.handoff(session.value));
    } catch (failure) {
      error.value = localError(failure);
    } finally {
      busy.value = false;
    }
  }

  return {
    credentials, connected, manager, mode, resultNote, cases, selected, entries, detail, bubbles, draft, busy, error,
    running, thread, active, preparedDemoId, connect, inspect, run, send, handoff,
    loadManualCase: () => demoApi.manualCase(managerToken),
    manualDesk: {
      search: (number: string) => demoApi.searchManualOrder(managerToken, number),
      open: (number: string) => demoApi.openManualOrder(managerToken, number),
      payment: (number: string) => demoApi.readManualPayment(managerToken, number),
    },
  };
}
