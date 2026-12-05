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
}

export interface DialogueUsage {
  model: {
    calls: number;
    failed: number;
    input: number;
    output: number;
    cached: number;
    reportedCalls: number;
    pricedCalls: number;
    costMicrorubles: number;
  } | null;
  reads: { operation: string; calls: number; failed: number }[];
}

export interface ChatReply {
  type: "clarify" | "awaiting_details" | "submitted" | "transferred" | "refund_status" | "refund_offer" | "no_action";
  text?: string;
  requestId?: string;
  missing?: string[];
}

type Line = { lineId: string; title: string; quantity: number | null };

export interface ManagerDetail {
  id: string;
  type: "refund_request" | "manual_handoff";
  orderId: string | null;
  requestedKopecks?: number;
  reason?: string;
  lines?: Line[];
  facts?: { lines: Line[]; reason: { quote: string } | null } | null;
  evidence?: { reason: { quote: string } };
  customerMessages: { id: string; text: string }[];
  receipt?: { source: "rest"; lineCount: number; amountKopecks: number };
  payment?: { id: string; status: string; amountKopecks: number; source?: "mcp" };
  paymentId?: string;
  history?: ({ status: "available"; refunds: { status: string; amountKopecks: number }[] } | { status: "unavailable" }) & {
    mcp?: { tool?: "get_refunds_list" | "get_refunds"; status: "available" | "forbidden" | "unsupported" | "lookup_failed" };
    rest?: "available" | "unavailable";
  };
  missing?: string[];
}

class ApiError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

export function localError(error: unknown) {
  if (error instanceof ApiError && error.status === 401) return "Проверьте токен менеджера.";
  if (error instanceof ApiError && error.status === 404) return "Этот раздел недоступен. Проверьте настройку демо.";
  return "Запрос не прошёл. Проверьте подключение и повторите.";
}

async function call<T>(path: string, token: string, body?: object, timeoutMs = 95_000): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new ApiError(response.status);
  return await response.json() as T;
}

function chatPath(session: DemoSession) {
  return `/chat/conversations/${encodeURIComponent(session.id)}`;
}

export const demoApi = {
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
  usage: (token: string, session: DemoSession) =>
    call<DialogueUsage>(`/manager/demo/conversations/${encodeURIComponent(session.id)}/usage`, token, undefined, 5_000),
  send: (session: DemoSession, id: string, text: string) =>
    call<{ reply: ChatReply }>(`${chatPath(session)}/messages`, session.token, { id, text }),
  handoff: (session: DemoSession) => call<ChatReply>(`${chatPath(session)}/handoff`, session.token, {}),
  detail: (token: string, type: ManagerDetail["type"], id: string) => {
    const path = type === "refund_request" ? "refund-requests" : "handoffs";
    return call<ManagerDetail>(`/manager/${path}/${encodeURIComponent(id)}`, token);
  },
};
