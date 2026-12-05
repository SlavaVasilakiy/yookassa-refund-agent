import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import type { PaymentSnapshot } from "../refunds/contracts.ts";

const endpoint = new URL("https://mcp.yookassa.ru");
const timeout = 10_000;

const paymentResponse = z.object({
  id: z.string(),
  status: z.enum(["pending", "waiting_for_capture", "succeeded", "canceled"]),
  amount: z.object({
    value: z.string().regex(/^\d+\.\d{2}$/),
    currency: z.literal("RUB"),
  }),
});

export async function getPayment(token: string, id: string): Promise<PaymentSnapshot> {
  const paymentId = z.uuid().parse(id);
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
    const response = await client.callTool(
      { name: "get_payment", arguments: { id: paymentId } },
      undefined,
      { timeout },
    );
    if (response.isError) throw new Error("get_payment failed");

    let payload = response.structuredContent;
    if (payload === undefined && Array.isArray(response.content)) {
      const first = response.content[0];
      if (first?.type === "text") payload = JSON.parse(first.text);
    }

    const payment = paymentResponse.parse(payload);
    const amountKopecks = Number(payment.amount.value.replace(".", ""));
    if (payment.id !== paymentId || !Number.isSafeInteger(amountKopecks)) {
      throw new Error("Unexpected payment data");
    }
    return { id: payment.id, status: payment.status, amountKopecks };
  } finally {
    await client.close();
  }
}
