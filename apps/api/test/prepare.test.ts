import assert from "node:assert/strict";
import { test } from "node:test";
import type { PaymentReview, RefundContext } from "../src/refunds/contracts.ts";
import { prepareRefund } from "../src/refunds/prepare.ts";

const context: RefundContext = {
  order: {
    id: "example-order",
    paymentId: "example-payment",
    lines: [{ id: "item-1", title: "Книга", quantity: 1, unitPriceKopecks: 78000 }],
  },
  customerMessages: [{ id: "u1", text: "Хочу вернуть книгу. Обложка помята." }],
};

const extraction = {
  intent: "return_item",
  action: { messageId: "u1", quote: "Хочу вернуть" },
  order: null,
  items: [{
    lineId: "item-1",
    item: { messageId: "u1", quote: "книгу" },
    quantity: null,
    quantitySource: null,
  }],
  reason: { messageId: "u1", quote: "Обложка помята" },
};

const payment = { id: "example-payment", status: "succeeded", amountKopecks: 78000 } as const;

test("hands a request to the manager with unavailable history explicitly marked", async () => {
  const history = { status: "unavailable", reason: "forbidden" } as const;
  const result = await prepareRefund(
    context, { extract: async () => extraction }, async id => {
      assert.equal(id, payment.id);
      return { payment, history };
    },
  );
  assert.equal(result.type, "refund_request");
  assert.equal(result.status, "needs_review");
  assert.deepEqual(result.history, history);
  assert.deepEqual(result.customerMessages, context.customerMessages);
});

test("accounts for previous and pending refunds before preparing a new request", async () => {
  const review: PaymentReview = {
    payment,
    history: { status: "available", refunds: [
      { id: "previous", status: "succeeded", amountKopecks: 100 },
      { id: "processing", status: "pending", amountKopecks: 200 },
    ] },
  };
  const result = await prepareRefund(context, { extract: async () => extraction }, async () => review);
  assert.equal(result.type, "manual_review");
  assert.equal(result.reason, "requested_amount_exceeds_balance");
});

test("does not contact the payment provider while waiting for a verified order", async () => {
  const result = await prepareRefund(
    { ...context, order: null }, { extract: async () => extraction },
    () => assert.fail("Unexpected payment lookup"),
  );
  assert.equal(result.type, "clarify");
  assert.deepEqual(result.missing, ["order"]);
});
