import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../src/app.ts";
import type { ManagerRefundRequest } from "../src/refunds/contracts.ts";
import { openRefundQueue, SubmissionConflict } from "../src/refunds/queue.ts";

const action = { messageId: "u1", quote: "Хочу вернуть" };
const item = { messageId: "u1", quote: "книгу" };
const reason = { messageId: "u1", quote: "помята обложка" };

const request: ManagerRefundRequest = {
  type: "refund_request",
  status: "needs_review",
  orderId: "order-1",
  requestedKopecks: 1000,
  lines: [{ lineId: "book", title: "Книга", quantity: 1, amountKopecks: 1000, item, quantitySource: null }],
  evidence: { action, order: null, reason },
  payment: { id: "payment-1", status: "succeeded", amountKopecks: 1000 },
  history: { status: "unavailable", reason: "forbidden" },
  customerMessages: [{ id: "u1", text: "Хочу вернуть книгу: помята обложка." }],
};
const submission = { accountId: "owner", key: "submission-id", sourceHash: "snapshot-a" };

test("a retry after reopening the database returns the first request and changed input conflicts", async () => {
  const folder = await mkdtemp(join(tmpdir(), "refund-queue-"));
  try {
    const path = join(folder, "queue.sqlite");
    const first = openRefundQueue(path);
    let id: string;
    try {
      id = first.enqueue(submission, request).id;
    } finally {
      first.close();
    }

    const reopened = openRefundQueue(path);
    try {
      assert.equal(reopened.enqueue(submission, request).id, id);
      assert.throws(() => reopened.enqueue({ ...submission, sourceHash: "snapshot-b" }, request), SubmissionConflict);
      assert.equal(reopened.list(10, 0).length, 1);
      assert.equal(reopened.hasForOrder(submission.accountId, request.orderId), true);
      assert.equal(reopened.hasForOrder("different-account", request.orderId), false);
      assert.equal(reopened.hasForOrder(submission.accountId, "different-order"), false);
      assert.deepEqual(reopened.get(id)?.customerMessages, request.customerMessages);
    } finally {
      reopened.close();
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("the manager API requires the manager token and lists summaries without transcripts", async () => {
  const queue = openRefundQueue(":memory:");
  const record = queue.enqueue(submission, request);
  const token = "test-manager-token-for-api-verification";
  const app = createApp({ token, queue });
  const url = "/api/manager/refund-requests";

  try {
    const unauthorized = await app.inject(url);
    assert.equal(unauthorized.statusCode, 401);
    assert.deepEqual(unauthorized.json(), { error: "manager_access_required" });

    const headers = { authorization: `Bearer ${token}` };
    const list = await app.inject({ url, headers });
    assert.equal(list.statusCode, 200);
    assert.equal(list.headers["cache-control"], "no-store");
    assert.deepEqual(list.json().items[0], {
      id: record.id,
      createdAt: record.createdAt,
      orderId: request.orderId,
      requestedKopecks: request.requestedKopecks,
      type: "refund_request",
      status: "needs_review",
    });

    const detail = await app.inject({ url: `${url}/${record.id}`, headers });
    assert.equal(detail.statusCode, 200);
    assert.deepEqual(detail.json(), record);

    const forbidden = await app.inject({ url: `${url}/${record.id}`, headers: { authorization: "Bearer wrong" } });
    assert.equal(forbidden.statusCode, 401);
  } finally {
    await app.close();
    queue.close();
  }
});
