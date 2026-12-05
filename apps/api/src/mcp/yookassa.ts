import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import type { PaymentReview, PaymentSnapshot, RefundHistory, RefundRecord } from "../refunds/contracts.ts";

const endpoint = new URL("https://mcp.yookassa.ru");
const timeout = 10_000;

const rubles = z.object({
  value: z.string().regex(/^\d+\.\d{2}$/).transform(value => Number(value.replace(".", ""))).pipe(z.int().nonnegative()),
  currency: z.literal("RUB"),
});

const paymentResponse = z.object({
  id: z.string(),
  status: z.enum(["pending", "waiting_for_capture", "succeeded", "canceled"]),
  amount: rubles,
});

const refundPage = z.object({
  next_cursor: z.string().min(1).optional(),
  items: z.array(z.object({
    id: z.string().min(1),
    payment_id: z.string(),
    status: z.enum(["pending", "succeeded", "canceled"]),
    amount: rubles,
  })),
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
    await client.connect(transport, { timeout });
    return await read(client);
  } finally {
    await client.close();
  }
}

async function readTool(client: Client, name: string, args: Record<string, unknown>): Promise<unknown> {
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout });
  const block = Array.isArray(result.content) ? result.content[0] : undefined;
  const text = block?.type === "text" ? block.text : undefined;
  if (result.isError) throw new ToolError(text === "forbidden" ? "forbidden" : "lookup_failed");
  return result.structuredContent ?? (typeof text === "string" ? JSON.parse(text) : undefined);
}

async function readPayment(client: Client, id: string): Promise<PaymentSnapshot> {
  const payment = paymentResponse.parse(await readTool(client, "get_payment", { id }));
  if (payment.id !== id) throw new Error("Payment ID mismatch");
  return { id, status: payment.status, amountKopecks: payment.amount.value };
}

async function readRefundHistory(client: Client, id: string): Promise<RefundHistory> {
  try {
    const { tools } = await client.listTools(undefined, { timeout });
    const names = new Set(tools.map(tool => tool.name));
    const tool = ["get_refunds_list", "get_refunds"].find(name => names.has(name));
    if (!tool) return { status: "unavailable", reason: "unsupported" };

    const refunds: RefundRecord[] = [];
    const seenRefunds = new Set<string>();
    const seenCursors = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < 10; page += 1) {
      const data = refundPage.parse(await readTool(client, tool, {
        payment_id: id,
        limit: 100,
        ...(cursor ? { next_cursor: cursor } : {}),
      }));
      for (const refund of data.items) {
        if (refund.payment_id !== id || seenRefunds.has(refund.id)) {
          throw new Error("Refund history mismatch");
        }
        seenRefunds.add(refund.id);
        refunds.push({ id: refund.id, status: refund.status, amountKopecks: refund.amount.value });
      }
      if (!data.next_cursor) return { status: "available", refunds };
      if (seenCursors.has(data.next_cursor)) throw new Error("Repeated refund cursor");
      seenCursors.add(data.next_cursor);
      cursor = data.next_cursor;
    }
  } catch (error) {
    if (error instanceof ToolError && error.message === "forbidden") {
      return { status: "unavailable", reason: "forbidden" };
    }
  }
  return { status: "unavailable", reason: "lookup_failed" };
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
