import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { CollectedRefundFacts, CustomerMessage, PaymentSnapshot, RefundHistory } from "../refunds/contracts.ts";
import type { RefundHandoffs } from "../refunds/handoffs.ts";
import type { KnownOrder, RefundIntake } from "../refunds/live-intake.ts";
import type { RefundQueue } from "../refunds/queue.ts";
import { describeRefundStatus } from "../refunds/status.ts";
import { conversationUsage } from "../usage.ts";
import type { ChatReply, ChatTurn, Conversations } from "./conversations.ts";

export interface ChatRoutes {
  storeToken: string;
  conversations: Conversations;
  intake: RefundIntake;
  queue: RefundQueue;
  handoffs: RefundHandoffs;
}

const account = z.strictObject({ accountId: z.string().trim().min(1).max(128) });
const idParam = z.strictObject({ id: z.uuid() });
const messageInput = z.strictObject({ id: z.uuid(), text: z.string().trim().min(1).max(8_000) });

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

type Conversation = NonNullable<ReturnType<Conversations["read"]>>;

function publicTurn({ message, reply }: ChatTurn) {
  return { message, reply };
}

function transferred(requestId: string, reason: string) {
  const messages: Record<string, string> = {
    refund_history_unavailable: "Не удалось проверить историю возвратов в ЮKassa. Обращение передано менеджеру.",
    reported_refund_request_not_found: "У нас не нашлась заявка по этому заказу. Передал переписку менеджеру, чтобы он проверил, что с вашей заявкой.",
  };
  const text = messages[reason] ?? "Обращение и переписка переданы менеджеру.";
  return { type: "transferred" as const, text, requestId };
}

export function registerChatRoutes(app: FastifyInstance, { storeToken, conversations, intake, queue, handoffs }: ChatRoutes) {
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
      const handoff = current.closed ? handoffs.getByConversation(current.id) : null;
      return {
        id: current.id,
        closed: Boolean(current.closed),
        turns: current.turns.map(publicTurn),
        handoff: handoff ? transferred(handoff.id, handoff.reason) : null,
      };
    });

    function forward(
      current: Conversation,
      messages: readonly CustomerMessage[],
      knownOrder: KnownOrder | null,
      reason: string,
      details?: { orderId?: string; paymentId?: string; facts?: CollectedRefundFacts; payment?: PaymentSnapshot; history?: RefundHistory },
    ) {
      const lastTurn = current.turns.at(-1);
      const orderId = knownOrder?.order.id ?? details?.orderId ?? details?.facts?.orderId
        ?? (reason === "customer_requested_handoff" ? lastTurn?.collected?.orderId : null) ?? null;
      const lastFacts = lastTurn?.collected?.orderId === orderId ? lastTurn?.collected : null;
      const payment = details?.payment ?? lastFacts?.payment;
      const handoff = handoffs.enqueue(current.id, {
        type: "manual_handoff",
        status: "needs_review",
        reason,
        orderId,
        paymentId: knownOrder?.order.paymentId ?? details?.paymentId ?? payment?.id ?? null,
        missing: lastTurn && "missing" in lastTurn.reply ? lastTurn.reply.missing : [],
        facts: details?.facts ?? lastFacts ?? null,
        payment,
        receipt: knownOrder?.order.receipt,
        history: details?.history ?? lastFacts?.history,
        customerMessages: messages,
      });
      return transferred(handoff.id, reason);
    }

    chat.post("/chat/conversations/:id/handoff", async (request, reply) => {
      const current = session(request.params, request.headers.authorization);
      if (!current) return reply.code(404).send({ error: "conversation_not_found" });
      const existing = handoffs.getByConversation(current.id);
      if (existing) return transferred(existing.id, existing.reason);
      if (current.closed) return reply.code(409).send({ error: "conversation_closed" });
      const messages = current.turns.map(turn => turn.message);
      const result = conversations.close(current.id, current.version, current.knownOrder,
        () => forward(current, messages, current.knownOrder, "customer_requested_handoff"));
      return result ?? reply.code(409).send({ error: "stale_conversation" });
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
          ? publicTurn(previous)
          : reply.code(409).send({ error: "message_conflict" });
      }
      if (current.closed) return reply.code(409).send({ error: "conversation_closed" });
      if (current.version >= 40) return reply.code(409).send({ error: "conversation_limit" });

      const messages = [...current.turns.map(turn => turn.message), message];
      const agentReplies = current.turns.flatMap(({ message, reply }) => (
        "text" in reply ? [{ afterMessageId: message.id, text: reply.text }] : []
      ));
      const lastTurn = current.turns.at(-1);
      const offer = lastTurn?.reply.type === "refund_offer" ? lastTurn.collected : undefined;
      const refundOffer = offer?.orderReference && {
        orderId: offer.orderId, reference: offer.orderReference,
        hasRequest: queue.hasForOrder(current.accountId, offer.orderId),
      };
      const activeRefund = lastTurn?.collected?.orderId === current.knownOrder?.order.id
        ? lastTurn?.collected?.refundAction : undefined;
      const { result, knownOrder } = await conversationUsage.run(
        event => conversations.recordUsage(current.id, event),
        () => intake.process(current.accountId, messages, current.knownOrder, { agentReplies, refundOffer, activeRefund }),
      );
      const collected = result.type === "refund_status"
        ? {
          orderId: result.orderId, orderReference: result.orderReference ?? undefined, payment: result.payment,
          history: result.history, lines: [], reason: null,
        }
        : result.type === "clarify" ? result.facts : undefined;
      const checkingRequest = result.type === "refund_status" || result.type === "refund_request_status";
      const hasRequest = checkingRequest && queue.hasForOrder(current.accountId, result.orderId);
      const missingReportedRequest = result.type === "refund_request_status" && !hasRequest;
      const saved = conversations.append(
        current.id, current.version, message, knownOrder,
        result.type === "refund_request" || result.type === "manual_review" || missingReportedRequest,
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
              knownOrder?.order.id === current.knownOrder?.order.id &&
              result.missing.length === lastReply.missing.length &&
              result.missing.every(field => lastReply.missing.includes(field));
            return wasAsked
              ? { type: "awaiting_details", missing: result.missing }
              : { type: "clarify", missing: result.missing, text: result.question };
          }
          if (result.type === "refund_request_status") {
            if (missingReportedRequest) {
              return forward(current, messages, knownOrder, "reported_refund_request_not_found", result);
            }
            return { type: "refund_status", text: `По заказу ${result.orderId} есть заявка на возврат. В нашей системе она на проверке у менеджера.` };
          }
          if (result.type === "refund_status") {
            const status = describeRefundStatus(result.orderId, result.history.refunds);
            if (result.history.refunds.length) return { type: "refund_status", text: status };
            if (hasRequest) {
              return { type: "refund_status", text: `${status} В нашей системе есть заявка на проверке у менеджера.` };
            }
            if (result.orderReference) {
              return { type: "refund_offer", text: `${status} В нашей системе заявки на возврат тоже нет. Хотите подать заявку?` };
            }
            return { type: "refund_status", text: status };
          }
          if (result.type === "manual_review") {
            const draft = "intake" in result && result.intake.type === "draft" ? result.intake.draft : undefined;
            const facts = draft && {
              orderId: draft.orderId,
              lines: draft.lines.map(({ lineId, title, quantity, item }) => ({ lineId, title, quantity, item })),
              reason: draft.evidence.reason,
            };
            return forward(current, messages, knownOrder, result.reason, {
              orderId: "orderId" in result ? result.orderId : undefined,
              facts,
              payment: "payment" in result ? result.payment : undefined,
              history: "history" in result ? result.history : undefined,
            });
          }
          return { type: "no_action", text: "Если нужна помощь с возвратом, напишите, что хотите сделать." };
        },
        collected,
      );
      if (saved.type !== "stored") return reply.code(409).send({ error: saved.type });
      return publicTurn(saved.turn);
    });
  }, { prefix: "/api" });
}
