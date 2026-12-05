import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Conversations } from "../chat/conversations.ts";
import type { OrderLink } from "../orders/registry.ts";
import { configuredReceiptReader } from "../yookassa/rest-config.ts";

export interface DemoSettings {
  accountId: string;
  orderNumber: string;
  itemName: string;
  conversations: Conversations;
  findOrder: (accountId: string, number: string) => OrderLink | null;
}

const selection = z.strictObject({ caseId: z.string().min(1) });
const conversationId = z.strictObject({ id: z.uuid() });
const orderNumber = z.strictObject({
  number: z.string().trim().regex(/^[\p{L}\p{N}][\p{L}\p{N}_-]{0,63}$/u),
});

export function registerDemoRoutes(manager: FastifyInstance, config: DemoSettings) {
  const order = `Заказ ${config.orderNumber}.`;
  const item = `Хочу вернуть одну единицу товара «${config.itemName}».`;
  const cases = [
    {
      id: "partial",
      title: "Частичный возврат",
      description: "Клиент уточняет заказ, товар и причину. Агент готовит заявку менеджеру.",
      messages: ["Здравствуйте, хочу вернуть покупку.", order, `${item} На товаре пятно.`],
    },
    {
      id: "handoff",
      title: "Нужен менеджер",
      description: "Клиент называет товар без количества. Ответьте на уточнение или попросите менеджера в чате.",
      messages: [`${order} Хочу вернуть товар «${config.itemName}».`],
    },
    {
      id: "status",
      title: "Где мой возврат",
      description: "Агент проверяет доступную информацию о возврате через ЮKassa.",
      messages: [`Подскажите, когда поступит возврат по заказу ${config.orderNumber}?`],
    },
  ];

  manager.get("/demo/cases", async () => ({
    items: cases.map(({ id, title, description }) => ({ id, title, description })),
  }));

  manager.get("/demo/conversations/:id/usage", async (request, reply) => {
    const input = conversationId.safeParse(request.params);
    const usage = input.success && config.conversations.readUsage(input.data.id, config.accountId);
    return usage || reply.code(404).send({ error: "conversation_not_found" });
  });

  manager.get("/demo/manual-case", async () => ({
    initial: cases[0].messages[0],
    selection: { orderNumber: config.orderNumber, itemName: config.itemName, quantity: 1 },
    steps: [
      { question: "Подскажите номер заказа.", answer: order },
      { question: "Какой товар хотите вернуть и почему?", answer: `${item} На товаре пятно.` },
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
    return reply.code(201).send({ ...chat, messages: scenario.messages });
  });
}
