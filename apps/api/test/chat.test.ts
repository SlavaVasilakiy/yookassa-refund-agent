import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../src/app.ts";
import { createConversations } from "../src/chat/conversations.ts";
import { createHandoffs } from "../src/refunds/handoffs.ts";
import { prepareRefund } from "../src/refunds/prepare.ts";
import { createRefundQueue } from "../src/refunds/queue.ts";
import { openLocalDatabase } from "../src/storage/sqlite.ts";

test("conversation access is scoped and a retried message returns the stored reply", async () => {
  const db = openLocalDatabase("unused", ":memory:");
  const conversations = createConversations(db);
  const queue = createRefundQueue(db);
  const handoffs = createHandoffs(db);
  const storeToken = "store-api-token-for-isolation";
  const managerToken = "manager-api-token-for-isolation";
  let calls = 0;
  const app = createApp({ token: managerToken, queue, handoffs }, {
    storeToken, conversations, queue, handoffs,
    intake: {
      async process(accountId, messages) {
        assert.equal(accountId, "verified-account");
        calls += 1;
        assert.equal(messages.length, calls);
        return {
          result: { type: "clarify", missing: ["order"], question: "Подскажите номер заказа." },
          knownOrder: null,
        };
      },
    },
  });
  const create = (authorization: string, accountId: string) => app.inject({
    url: "/api/store/conversations", method: "POST", headers: { authorization },
    payload: { accountId },
  });

  try {
    assert.equal((await create(`Bearer ${managerToken}`, "verified-account")).statusCode, 401);
    const first = (await create(`Bearer ${storeToken}`, "verified-account")).json();
    const other = (await create(`Bearer ${storeToken}`, "another-account")).json();
    const url = `/api/chat/conversations/${first.id}`;
    assert.equal((await app.inject({ url, headers: { authorization: `Bearer ${other.token}` } })).statusCode, 404);
    assert.equal((await app.inject({
      url: "/api/manager/refund-requests", headers: { authorization: `Bearer ${first.token}` },
    })).statusCode, 401);

    const send = (payload: { id: string; text: string }) => app.inject({
      method: "POST", url: `${url}/messages`,
      headers: { authorization: `Bearer ${first.token}` }, payload,
    });
    const message = { id: randomUUID(), text: "Хочу возврат." };
    const sent = await send(message);
    assert.equal(sent.statusCode, 200);
    assert.equal(sent.json().reply.type, "clarify");
    assert.deepEqual((await send(message)).json(), sent.json());
    assert.equal((await send({ ...message, text: "Другой текст." })).statusCode, 409);
    assert.equal((await send({ id: randomUUID(), text: "Понял, спасибо." })).json().reply.type, "awaiting_details");
    assert.equal(calls, 2);
  } finally {
    await app.close();
    db.close();
  }
});

test("competing messages cannot both commit against the same conversation version", () => {
  const db = openLocalDatabase("unused", ":memory:");
  const conversations = createConversations(db);
  try {
    const { id, token } = conversations.create("account");
    const message = { id: randomUUID(), text: "Хочу возврат." };
    const answer = { type: "clarify", missing: ["order"], text: "Уточните номер." } as const;
    assert.throws(() => conversations.append(id, 0, message, null, false, () => {
      throw Error("Failed to persist final result");
    }), /Failed to persist/);
    assert.equal(conversations.read(id, token)?.version, 0);

    assert.equal(conversations.append(id, 0, message, null, false, () => ({
      ...answer, missing: [...answer.missing],
    })).type, "stored");

    const skipped = conversations.append(id, 0, { ...message, id: randomUUID() }, null, false,
      () => assert.fail("A stale write cannot publish a reply or create a request"));
    assert.equal(skipped.type, "stale_conversation");
    assert.equal(conversations.read(id, token)?.turns.length, 1);
  } finally {
    db.close();
  }
});

test("manual handoff retains verified facts without exposing them in the customer chat reply", async () => {
  const db = openLocalDatabase("unused", ":memory:");
  const conversations = createConversations(db);
  const queue = createRefundQueue(db);
  const handoffs = createHandoffs(db);
  const chat = conversations.create("account");
  const message = { id: randomUUID(), text: "Один плед из заказа order-1." };
  const item = { messageId: message.id, quote: "плед" };
  const line = { lineId: "line", title: "Плед", quantity: 1, item };
  const receipt = { source: "rest", lineCount: 1, amountKopecks: 100000 } as const;
  const app = createApp({ token: "manager-token", queue, handoffs }, {
    storeToken: "store-token", conversations, queue, handoffs,
    intake: {
      async process() {
        return {
          result: {
            type: "clarify", question: "Уточните причину.", missing: ["reason"],
            facts: { orderId: "order-1", lines: [line], reason: null },
          },
          knownOrder: {
            order: { id: "order-1", paymentId: "payment-1", lines: [], receipt },
            reference: { messageId: message.id, quote: "order-1" },
          },
        };
      },
    },
  });

  try {
    const url = `/api/chat/conversations/${chat.id}`;
    const headers = { authorization: `Bearer ${chat.token}` };
    const first = await app.inject({ method: "POST", url: `${url}/messages`, headers, payload: message });
    assert.equal(first.statusCode, 200);
    assert.equal("collected" in first.json(), false);
    const transferred = await app.inject({ method: "POST", url: `${url}/handoff`, headers });
    const saved = transferred.json();
    assert.equal(saved.type, "transferred");
    assert.deepEqual((await app.inject({ method: "POST", url: `${url}/handoff`, headers })).json(), saved);
    const history = (await app.inject({ url, headers })).json();
    assert.deepEqual(history.turns, [first.json()]);
    assert.equal(history.closed, true);

    const detail = await app.inject({
      url: `/api/manager/handoffs/${saved.requestId}`,
      headers: { authorization: "Bearer manager-token" },
    });
    assert.equal(detail.statusCode, 200);
    assert.equal(detail.json().paymentId, "payment-1");
    assert.deepEqual(detail.json().receipt, receipt);
    assert.deepEqual(detail.json().facts.lines, [line]);
    assert.deepEqual(detail.json().missing, ["reason"]);
    assert.deepEqual(detail.json().customerMessages, [message]);
    assert.equal(queue.list(10, 0).length, 0);
  } finally {
    await app.close();
    db.close();
  }
});

test("a request for a person after a status check hands off the verified payment and both messages once", async () => {
  const db = openLocalDatabase("unused", ":memory:");
  const conversations = createConversations(db);
  const queue = createRefundQueue(db);
  const handoffs = createHandoffs(db);
  const chat = conversations.create("account");
  const question = { id: randomUUID(), text: "Когда поступит возврат по заказу order-1?" };
  const request = { id: randomUUID(), text: "Можно мне поговорить с человеком?" };
  const payment = { id: "payment-1", status: "succeeded", amountKopecks: 100000, source: "mcp" } as const;
  const history = { status: "available", refunds: [], mcp: { status: "forbidden" }, rest: "available" } as const;
  let paymentChecks = 0;
  const app = createApp({ token: "manager-token", queue, handoffs }, {
    storeToken: "store-token", conversations, queue, handoffs,
    intake: {
      async process(_account, customerMessages) {
        const result = await prepareRefund({ order: null, customerMessages }, {
          async extract() {
            return {
              managerRequest: customerMessages.length === 1 ? null : { messageId: request.id, quote: request.text },
              applicationReply: null,
              intent: "refund_status", action: { messageId: question.id, quote: question.text },
              order: { messageId: question.id, quote: "order-1" }, reason: null, items: [],
            };
          },
        }, async () => {
          paymentChecks += 1;
          return { payment, history: { ...history, refunds: [] } };
        }, async () => ({ id: "order-1", paymentId: payment.id, lines: [] }));
        return { result, knownOrder: null };
      },
    },
  });

  try {
    const send = (message: typeof request) => app.inject({
      method: "POST", url: `/api/chat/conversations/${chat.id}/messages`,
      headers: { authorization: `Bearer ${chat.token}` }, payload: message,
    });
    const status = await send(question);
    assert.equal(status.json().reply.type, "refund_offer");
    assert.equal("collected" in status.json().reply, false);
    const response = await send(request);
    assert.equal(response.statusCode, 200);
    const { reply } = response.json();
    assert.equal(reply.type, "transferred");
    assert.deepEqual((await send(request)).json(), response.json());
    const handoff = handoffs.get(reply.requestId);
    assert.equal(handoff?.reason, "customer_requested_handoff");
    assert.equal(handoff?.orderId, "order-1");
    assert.deepEqual(handoff?.payment, payment);
    assert.deepEqual(handoff?.history, history);
    assert.deepEqual(handoff?.customerMessages, [question, request]);
    assert.equal(paymentChecks, 1);
    assert.equal(conversations.read(chat.id, chat.token)?.closed, 1);
    assert.equal(handoffs.list(10, 0).length, 1);
    assert.equal(queue.list(10, 0).length, 0);
  } finally {
    await app.close();
    db.close();
  }
});
