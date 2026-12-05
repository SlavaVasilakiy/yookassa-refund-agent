import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../src/app.ts";
import { createConversations } from "../src/chat/conversations.ts";
import { createHandoffs } from "../src/refunds/handoffs.ts";
import { createRefundQueue } from "../src/refunds/queue.ts";
import { openLocalDatabase } from "../src/storage/sqlite.ts";
import { trackCall } from "../src/usage.ts";

test("totals the calls for one conversation, including failed reads and reported tokens on a failed call", async () => {
  const db = openLocalDatabase("unused", ":memory:");
  const conversations = createConversations(db);
  const queue = createRefundQueue(db);
  const handoffs = createHandoffs(db);
  const current = conversations.create("demo-account");
  const other = conversations.create("other-account");
  const app = createApp({ token: "manager-token", queue, handoffs, demo: {
    accountId: "demo-account", orderNumber: "ORDER-1", itemName: "Плед", conversations, findOrder: () => null,
  } }, { storeToken: "store-token", conversations, queue, handoffs, intake: {
    async process() {
      await assert.rejects(trackCall("alice", async report => {
        report({ input: 1_000, output: 100, cached: 200 });
        throw Error("Incomplete model response");
      }), /Incomplete/);
      await trackCall("alice", async report => report({ input: 500, output: 10, cached: null }));
      await assert.rejects(trackCall("mcp:get_refunds", async () => { throw Error("Forbidden"); }), /Forbidden/);
      await trackCall("rest:refunds", async () => []);
      return { knownOrder: null, result: { type: "no_action" } };
    },
  } });

  try {
    const headers = { authorization: `Bearer ${current.token}` };
    const payload = { id: randomUUID(), text: "Спасибо" };
    const send = () => app.inject({ method: "POST", url: `/api/chat/conversations/${current.id}/messages`, headers, payload });
    assert.equal((await send()).statusCode, 200);
    assert.equal((await send()).statusCode, 200);

    const url = `/api/manager/demo/conversations/${current.id}/usage`;
    assert.equal((await app.inject({ url, headers })).statusCode, 401);
    const manager = { authorization: "Bearer manager-token" };
    assert.equal((await app.inject({ url: `/api/manager/demo/conversations/${other.id}/usage`, headers: manager })).statusCode, 404);
    const result = await app.inject({ url, headers: manager });
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.json(), {
      model: { operation: "alice", calls: 2, failed: 1, input: 1500, output: 110, cached: 200,
        reportedCalls: 2, pricedCalls: 1, costMicrorubles: 105000 },
      reads: [{ operation: "mcp:get_refunds", calls: 1, failed: 1 }, { operation: "rest:refunds", calls: 1, failed: 0 }],
    });
  } finally {
    await app.close();
    db.close();
  }
});
