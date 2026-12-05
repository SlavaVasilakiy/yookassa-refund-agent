import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Conversations } from "../chat/conversations.ts";

export interface DemoSettings {
  accountId: string;
  orderNumber: string;
  itemName: string;
  conversations: Conversations;
}

const selection = z.strictObject({ caseId: z.string().min(1) });

export function registerDemoRoutes(manager: FastifyInstance, config: DemoSettings) {
  const order = `Заказ ${config.orderNumber}.`;
  const item = `Хочу вернуть одну единицу товара «${config.itemName}».`;
  const cases = [
    {
      id: "partial",
      title: "Частичный возврат",
      description: "Клиент уточняет заказ, товар и причину. Алиса готовит заявку менеджеру.",
      messages: ["Здравствуйте, хочу вернуть покупку.", order, `${item} На товаре пятно.`],
      handoff: false,
    },
    {
      id: "handoff",
      title: "Нужен менеджер",
      description: "Причины пока нет. Менеджер получает проверенные данные и переписку.",
      messages: [`${order} ${item}`],
      handoff: true,
    },
    {
      id: "status",
      title: "Где мой возврат",
      description: "Алиса проверяет доступную информацию о возврате через ЮKassa.",
      messages: [`Подскажите, когда поступит возврат по заказу ${config.orderNumber}?`],
      handoff: false,
    },
  ];

  manager.get("/demo/cases", async () => ({
    items: cases.map(({ id, title, description }) => ({ id, title, description })),
  }));

  manager.get("/demo/manual-case", async () => ({
    initial: cases[0].messages[0],
    steps: [
      { question: "Подскажите номер заказа.", answer: order },
      { question: "Какой товар хотите вернуть и почему?", answer: `${item} На товаре пятно.` },
    ],
  }));

  manager.post("/demo/conversations", { bodyLimit: 4096 }, async (request, reply) => {
    const input = selection.safeParse(request.body);
    const scenario = input.success && cases.find(({ id }) => id === input.data.caseId);
    if (!scenario) return reply.code(400).send({ error: "invalid_demo_case" });
    const chat = config.conversations.create(config.accountId);
    return reply.code(201).send({ ...chat, messages: scenario.messages, handoff: scenario.handoff });
  });
}
