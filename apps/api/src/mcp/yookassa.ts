import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import type { PaymentReview, PaymentSnapshot, RefundHistory } from "../refunds/contracts.ts";
import { readRefundPages } from "../yookassa/refund-history.ts";
import { rubles } from "../yookassa/rub.ts";
import { trackCall } from "../usage.ts";

const endpoint = new URL("https://mcp.yookassa.ru");
const timeout = 10_000;
const refundTools = ["get_refunds_list", "get_refunds"] as const;

const paymentResponse = z.object({
  id: z.string(),
  status: z.enum(["pending", "waiting_for_capture", "succeeded", "canceled"]),
  amount: rubles,
});

class ToolError extends Error {}

async function usingClient<T>(token: string, read: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: "yookassa-refund-agent", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    reconnectionOptions: {
      maxReconnectionDelay: 1_000,
      initialReconnectionDelay: 1_000,
      reconnectionDelayGrowFactor: 1,
      maxRetries: 0,
    },
  });

  try {
    await trackCall("mcp:connect", () => client.connect(transport, { timeout }));
    return await read(client);
  } finally {
    await client.close();
  }
}

function readTool(client: Client, name: "get_payment" | typeof refundTools[number], args: Record<string, unknown>): Promise<unknown> {
  return trackCall(`mcp:${name}`, async () => {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout });
    const block = Array.isArray(result.content) ? result.content[0] : undefined;
    const text = block?.type === "text" ? block.text : undefined;
    if (result.isError) throw new ToolError(text === "forbidden" ? "forbidden" : "lookup_failed");
    return result.structuredContent ?? (typeof text === "string" ? JSON.parse(text) : undefined);
  });
}

async function readPayment(client: Client, id: string): Promise<PaymentSnapshot> {
  const payment = paymentResponse.parse(await readTool(client, "get_payment", { id }));
  if (payment.id !== id) throw new Error("Payment ID mismatch");
  return { id, status: payment.status, amountKopecks: payment.amount.value, source: "mcp" };
}

async function readRefundHistory(client: Client, id: string): Promise<RefundHistory> {
  let tool: typeof refundTools[number] | undefined;
  try {
    const { tools } = await trackCall("mcp:tools/list", () => client.listTools(undefined, { timeout }));
    const names = new Set(tools.map(({ name }) => name));
    const name = refundTools.find(candidate => names.has(candidate));
    tool = name;
    if (!name) return { status: "unavailable", reason: "unsupported", mcp: { status: "unsupported" } };

    const history = await readRefundPages(id, cursor => readTool(client, name, {
      payment_id: id,
      limit: 100,
      ...(cursor ? { next_cursor: cursor } : {}),
    }));
    return { ...history, mcp: { tool: name, status: "available" } };
  } catch (error) {
    const reason = error instanceof ToolError && error.message === "forbidden" ? "forbidden" : "lookup_failed";
    return { status: "unavailable", reason, mcp: { tool, status: reason } };
  }
}

export function getPayment(token: string, id: string): Promise<PaymentSnapshot> {
  const paymentId = z.uuid().parse(id);
  return usingClient(token, client => readPayment(client, paymentId));
}

export function reviewPayment(token: string, id: string): Promise<PaymentReview> {
  const paymentId = z.uuid().parse(id);
  return usingClient(token, async client => ({
    payment: await readPayment(client, paymentId),
    history: await readRefundHistory(client, paymentId),
  }));
}
