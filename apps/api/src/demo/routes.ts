import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Conversations } from "../chat/conversations.ts";
import type { OrderLink } from "../orders/registry.ts";
import { configuredReceiptReader } from "../yookassa/rest-config.ts";
import { caseSummaries, demoCases } from "./cases.ts";

export interface DemoSettings {
  accountId: string;
  orderNumber: string;
  itemName: string;
  conversations: Conversations;
  findOrder: (accountId: string, number: string) => OrderLink | null;
}

const selection = z.strictObject({ caseId: z.string().min(1) });
const orderNumber = z.strictObject({
  number: z.string().trim().regex(/^[\p{L}\p{N}][\p{L}\p{N}_-]{0,63}$/u),
});

export function registerDemoRoutes(manager: FastifyInstance, config: DemoSettings) {
  const cases = demoCases(config.orderNumber, config.itemName);
  const [initial, order, item] = cases[0].messages;

  manager.get("/demo/cases", async () => ({
    items: caseSummaries(cases),
  }));

  manager.get("/demo/manual-case", async () => ({
    initial,
    selection: { orderNumber: config.orderNumber, itemName: config.itemName, quantity: 1 },
    steps: [
      { question: "Подскажите номер заказа.", answer: order },
      { question: "Какой товар хотите вернуть и почему?", answer: item },
    ],
  }));

  const findOrder = (number: string) => config.findOrder(config.accountId, number);

  manager.get("/demo/manual/orders", async (request, reply) => {
    const input = orderNumber.safeParse(request.query);
    if (!input.success) return reply.code(400).send({ error: "invalid_order_number" });

    const link = findOrder(input.data.number);
    return { order: link ? { number: link.id } : null };
  });

  manager.get("/demo/manual/orders/:number", async (request, reply) => {
    const input = orderNumber.safeParse(request.params);
    const link = input.success ? findOrder(input.data.number) : null;
    if (!link) return reply.code(404).send({ error: "order_not_found" });

    try {
      const lines = await configuredReceiptReader().readLines(link.paymentId);
      return { number: link.id, lines };
    } catch {
      return reply.code(502).send({ error: "receipt_unavailable" });
    }
  });

  manager.get("/demo/manual/orders/:number/payment", async (request, reply) => {
    const input = orderNumber.safeParse(request.params);
    const link = input.success ? findOrder(input.data.number) : null;
    if (!link) return reply.code(404).send({ error: "order_not_found" });

    try {
      return await configuredReceiptReader().readPayment(link.id, link.paymentId);
    } catch {
      return reply.code(502).send({ error: "payment_unavailable" });
    }
  });

  manager.post("/demo/conversations", { bodyLimit: 4096 }, async (request, reply) => {
    const input = selection.safeParse(request.body);
    const scenario = input.success && cases.find(({ id }) => id === input.data.caseId);
    if (!scenario) return reply.code(400).send({ error: "invalid_demo_case" });
    const chat = config.conversations.create(config.accountId);
    return reply.code(201).send({ ...chat, messages: scenario.messages, handoff: scenario.handoff });
  });
}
