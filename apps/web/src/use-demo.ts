import { computed, nextTick, ref } from "vue";
import { demoApi, localError } from "./demo-api";
import type { ChatReply, DemoCase, DemoSession, DialogueUsage, ManagerDetail } from "./demo-api";

interface Bubble {
  id: string;
  role: "customer" | "assistant";
  text: string;
}

export function useDemo() {
  const credentials = ref("");
  const connected = ref(false);
  const cases = ref<DemoCase[]>([]);
  const selected = ref("");
  const detail = ref<ManagerDetail | null>(null);
  const usage = ref<DialogueUsage | null>(null);
  const usageUnavailable = ref(false);
  const bubbles = ref<Bubble[]>([]);
  const draft = ref("");
  const busy = ref(false);
  const error = ref("");
  const running = ref("");
  const assistedReady = computed(() => running.value === "partial" && detail.value?.type === "refund_request");
  const thread = ref<HTMLElement | null>(null);
  const closed = ref(false);
  const active = computed(() => Boolean(session.value) && !closed.value);
  const session = ref<DemoSession | null>(null);
  let managerToken = "";
  const unsent = ref<{ id: string; text: string } | null>(null);
  const pendingMessage = () => unsent.value?.text ?? "";

  async function connect() {
    if (!credentials.value.trim() || busy.value) return;
    busy.value = true;
    error.value = "";
    try {
      managerToken = credentials.value.trim();
      const result = await demoApi.cases(managerToken);
      cases.value = result.items;
      selected.value = result.items[0]?.id ?? "";
      connected.value = true;
      credentials.value = "";
    } catch (failure) {
      managerToken = "";
      error.value = localError(failure);
    } finally {
      busy.value = false;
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
      detail.value = await demoApi.detail(managerToken, type, reply.requestId);
    }
  }

  async function refreshUsage(current: DemoSession) {
    try {
      usage.value = await demoApi.usage(managerToken, current);
      usageUnavailable.value = false;
    } catch {
      usageUnavailable.value = true;
    }
  }

  async function sendTurn(text: string) {
    const current = session.value;
    if (!current) return;
    if (!unsent.value || unsent.value.text !== text) {
      unsent.value = { id: crypto.randomUUID(), text };
      bubble("customer", text);
    }
    try {
      const { reply } = await demoApi.send(current, unsent.value.id, text);
      unsent.value = null;
      await receive(reply);
    } finally {
      await refreshUsage(current);
    }
  }

  async function run() {
    if (!selected.value || busy.value) return;
    busy.value = true;
    running.value = selected.value;
    error.value = "";
    bubbles.value = [];
    detail.value = null;
    usage.value = null;
    usageUnavailable.value = false;
    draft.value = "";
    closed.value = false;
    session.value = null;
    unsent.value = null;
    try {
      const started = await demoApi.open(managerToken, running.value);
      session.value = started;
      for (const message of started.messages) {
        await sendTurn(message);
        if (closed.value) break;
      }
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
    credentials, connected, cases, selected, detail, usage, usageUnavailable, bubbles, draft, busy, error,
    running, thread, active, assistedReady, connect, run, send, handoff,
    loadManualCase: () => demoApi.manualCase(managerToken),
    manualDesk: {
      search: (number: string) => demoApi.searchManualOrder(managerToken, number),
      open: (number: string) => demoApi.openManualOrder(managerToken, number),
      payment: (number: string) => demoApi.readManualPayment(managerToken, number),
    },
  };
}
