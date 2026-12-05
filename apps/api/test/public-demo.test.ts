import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../src/app.ts";
import { publicRuns } from "../src/demo/public-runs.ts";
import { createRefundQueue } from "../src/refunds/queue.ts";
import { openLocalDatabase } from "../src/storage/sqlite.ts";

const cases = [{
  id: "subject",
  title: "Example",
  description: "Example scenario",
  messages: ["Хочу вернуть покупку."],
  handoff: true,
}];

test("guest access only runs fixed steps on explicit action and exposes no private queue", async () => {
  const db = openLocalDatabase("unused", ":memory:");
  const queue = createRefundQueue(db);
  let calls = 0;
  const runs = publicRuns(db, cases, {
    async process(accountId, messages, _order, allowedOrder) {
      calls += 1;
      assert.equal(accountId, "sandbox-account");
      assert.equal(allowedOrder, "sandbox-order");
      assert.equal(messages[0].text, cases[0].messages[0]);
      return {
        result: { type: "clarify", missing: ["order"], question: "Уточните заказ." },
        knownOrder: null,
      };
    },
  }, "sandbox-account", "sandbox-order");
  const app = createApp({ token: "manager-token", queue }, undefined, { cases, runs });

  const openRun = () => app.inject({
    method: "POST", url: "/api/demo/runs", payload: { caseId: cases[0].id },
  });
  try {
    const list = await app.inject("/api/demo/cases");
    assert.equal(list.statusCode, 200);
    assert.equal(calls, 0);

    const started = (await openRun()).json();
    const unrelated = (await openRun()).json();
    assert.equal(calls, 0);
    const url = `/api/demo/runs/${started.id}/step`;
    const step = (token: string, payload: object) => app.inject({
      method: "POST", url, headers: { authorization: `Bearer ${token}` }, payload,
    });
    assert.equal((await step(unrelated.token, { position: 1 })).statusCode, 404);
    assert.equal((await step(started.token, { position: 1, text: "Outside the demo" })).statusCode, 400);
    assert.equal(calls, 0);

    const result = (await step(started.token, { position: 1 })).json();
    assert.equal(result.detail.type, "manual_handoff");
    assert.equal(result.done, true);
    assert.deepEqual((await step(started.token, { position: 1 })).json(), result);
    assert.equal(calls, 1);
    assert.equal(queue.list(10, 0).length, 0);
    const privateQueue = await app.inject({
      url: "/api/manager/refund-requests", headers: { authorization: `Bearer ${started.token}` },
    });
    assert.equal(privateQueue.statusCode, 401);
  } finally {
    await app.close();
    db.close();
  }
});
