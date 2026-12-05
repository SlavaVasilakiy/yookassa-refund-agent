export interface DemoCase {
  id: string;
  title: string;
  description: string;
}

export interface ManualCase {
  initial: string;
  steps: { question: string; answer: string }[];
  selection: { orderNumber: string; itemName: string; quantity: number };
}

export interface ManualOrder {
  number: string;
  lines: { id: string; title: string; quantity: number; unitPriceKopecks: number }[];
}

export interface ManualPayment {
  id: string;
  status: string;
  paid: boolean;
  refundable: boolean;
  amountKopecks: number;
  refundedKopecks: number | null;
}

export interface ManualDesk {
  search: (number: string) => Promise<{ number: string } | null>;
  open: (number: string) => Promise<ManualOrder>;
  payment: (number: string) => Promise<ManualPayment>;
}

export interface DemoSession {
  id: string;
  token: string;
  messages: string[];
  handoff: boolean;
}

export interface PublicRun {
  id: string;
  token: string;
  messages: string[];
}

export interface PublicStep {
  step: { message: { id: string; text: string }; reply: ChatReply };
  detail: ManagerDetail | null;
  done: boolean;
}

export interface ChatReply {
  type: "clarify" | "awaiting_details" | "submitted" | "transferred" | "refund_status" | "no_action";
  text?: string;
  requestId?: string;
  missing?: string[];
}

export interface QueueItem {
  id: string;
  type: "refund_request" | "manual_handoff";
  orderId: string | null;
  requestedKopecks?: number;
  createdAt: string;
}

type Line = { lineId: string; title: string; quantity: number | null };

export interface ManagerDetail extends QueueItem {
  lines?: Line[];
  facts?: { lines: Line[]; reason: { quote: string } | null } | null;
  evidence?: { reason: { quote: string } };
  customerMessages: { id: string; text: string }[];
  payment?: { id: string; status: string; amountKopecks: number };
  paymentId?: string;
  history?: { status: string };
  missing?: string[];
}

class ApiError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

export function localError(error: unknown) {
  if (error instanceof ApiError && error.status === 401) return "Проверьте токен менеджера.";
  if (error instanceof ApiError && error.status === 429) return "Достигнут лимит запусков демо. Попробуйте позже.";
  if (error instanceof ApiError && error.status === 404) return "Этот раздел недоступен. Проверьте настройку демо.";
  return "Запрос не прошёл. Проверьте подключение и повторите.";
}

async function call<T>(path: string, token: string, body?: object): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(95_000),
  });
  if (!response.ok) throw new ApiError(response.status);
  return await response.json() as T;
}

function chatPath(session: DemoSession) {
  return `/chat/conversations/${encodeURIComponent(session.id)}`;
}

function queuePath(type: QueueItem["type"]) {
  return type === "refund_request" ? "refund-requests" : "handoffs";
}

export const demoApi = {
  publicCases: () => call<{ items: DemoCase[] }>("/demo/cases", ""),
  openPublic: (caseId: string) => call<PublicRun>("/demo/runs", "", { caseId }),
  publicStep: (run: PublicRun, position: number) =>
    call<PublicStep>(`/demo/runs/${encodeURIComponent(run.id)}/step`, run.token, { position }),
  manualCase: (token: string) => call<ManualCase>("/manager/demo/manual-case", token),
  async searchManualOrder(token: string, number: string) {
    const result = await call<{ order: { number: string } | null }>(
      `/manager/demo/manual/orders?number=${encodeURIComponent(number)}`, token,
    );
    return result.order;
  },
  openManualOrder: (token: string, number: string) =>
    call<ManualOrder>(`/manager/demo/manual/orders/${encodeURIComponent(number)}`, token),
  readManualPayment: (token: string, number: string) =>
    call<ManualPayment>(`/manager/demo/manual/orders/${encodeURIComponent(number)}/payment`, token),
  cases: (token: string) => call<{ items: DemoCase[] }>("/manager/demo/cases", token),
  open: (token: string, caseId: string) => call<DemoSession>("/manager/demo/conversations", token, { caseId }),
  send: (session: DemoSession, id: string, text: string) =>
    call<{ reply: ChatReply }>(`${chatPath(session)}/messages`, session.token, { id, text }),
  handoff: (session: DemoSession) => call<ChatReply>(`${chatPath(session)}/handoff`, session.token, {}),
  list: (token: string, type: QueueItem["type"]) =>
    call<{ items: QueueItem[] }>(`/manager/${queuePath(type)}?limit=10`, token),
  detail: (token: string, type: QueueItem["type"], id: string) =>
    call<ManagerDetail>(`/manager/${queuePath(type)}/${encodeURIComponent(id)}`, token),
};
