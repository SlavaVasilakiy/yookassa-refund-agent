import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { RefundIntake } from "../refunds/live-intake.ts";
import type { RefundQueue } from "../refunds/queue.ts";
import type { ChatReply, Conversations } from "./conversations.ts";

export interface ChatRoutes {
  storeToken: string;
  conversations: Conversations;
  intake: RefundIntake;
  queue: RefundQueue;
}

const account = z.strictObject({ accountId: z.string().trim().min(1).max(128) });
const idParam = z.strictObject({ id: z.uuid() });
const messageInput = z.strictObject({ id: z.uuid(), text: z.string().trim().min(1).max(8_000) });

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

export function registerChatRoutes(app: FastifyInstance, { storeToken, conversations, intake, queue }: ChatRoutes) {
  const expected = digest(`Bearer ${storeToken}`);

  app.register(async (chat) => {
    chat.addHook("onRequest", async (_request, reply) => {
      reply.header("Cache-Control", "no-store");
    });

    chat.post("/store/conversations", { bodyLimit: 4096 }, async (request, reply) => {
      const authorization = request.headers.authorization;
      if (!authorization || !timingSafeEqual(digest(authorization), expected)) {
        return reply.code(401).send({ error: "store_access_required" });
      }
      const input = account.safeParse(request.body);
      if (!input.success) return reply.code(400).send({ error: "invalid_account" });

      return reply.code(201).send(conversations.create(input.data.accountId));
    });

    function session(params: unknown, authorization: string | undefined) {
      const id = idParam.safeParse(params);
      const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization ?? "")?.[1];
      return id.success && token ? conversations.read(id.data.id, token) : null;
    }

    chat.get("/chat/conversations/:id", async (request, reply) => {
      const current = session(request.params, request.headers.authorization);
      if (!current) return reply.code(404).send({ error: "conversation_not_found" });
      return { id: current.id, closed: Boolean(current.closed), turns: current.turns };
    });

    chat.post("/chat/conversations/:id/messages", { bodyLimit: 64_000 }, async (request, reply) => {
      const current = session(request.params, request.headers.authorization);
      if (!current) return reply.code(404).send({ error: "conversation_not_found" });
      const input = messageInput.safeParse(request.body);
      if (!input.success) return reply.code(400).send({ error: "invalid_message" });
      const message = input.data;
      const previous = current.turns.find(turn => turn.message.id === message.id);
      if (previous) {
        return previous.message.text === message.text
          ? previous
          : reply.code(409).send({ error: "message_conflict" });
      }
      if (current.closed) return reply.code(409).send({ error: "conversation_closed" });
      if (current.version >= 40) return reply.code(409).send({ error: "conversation_limit" });

      const messages = [...current.turns.map(turn => turn.message), message];
      const { result, knownOrder } = await intake.process(current.accountId, messages, current.knownOrder);
      const saved = conversations.append(
        current.id, current.version, message, knownOrder, result.type === "refund_request",
        (): ChatReply => {
          if (result.type === "refund_request") {
            const submitted = queue.enqueue({
              accountId: current.accountId,
              key: current.id,
              sourceHash: digest(JSON.stringify(messages)).toString("hex"),
            }, result);
            return { type: "submitted", text: "Заявка на возврат передана менеджеру на проверку.", requestId: submitted.id };
          }
          if (result.type === "clarify") {
            const lastReply = current.turns.at(-1)?.reply;
            const wasAsked = lastReply && "missing" in lastReply &&
              result.missing.length === lastReply.missing.length &&
              result.missing.every(field => lastReply.missing.includes(field));
            return wasAsked
              ? { type: "awaiting_details", missing: result.missing }
              : { type: "clarify", missing: result.missing, text: result.question };
          }
          if (result.type === "refund_status") {
            const confirmedRefund = result.history.status === "available" &&
              result.history.refunds.some(refund => refund.status === "succeeded");
            return {
              type: "refund_status",
              text: confirmedRefund ? "По платежу есть подтверждённый возврат."
                : "Статус возврата пока не подтверждён.",
            };
          }
          if (result.type === "manual_review") {
            return { type: "manual_review", text: "Эту ситуацию нужно проверить менеджеру." };
          }
          return { type: "no_action", text: "Если нужна помощь с возвратом, напишите, что хотите сделать." };
        },
      );
      if (saved.type !== "stored") return reply.code(409).send({ error: saved.type });
      return saved.turn;
    });
  }, { prefix: "/api" });
}
