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
  managerRequest: null,
  applicationReply: null,
  intent: "return_item",
  action: { messageId: "u1", quote: "Хочу вернуть" },
  order: { messageId: "", quote: "" },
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

test("retains the receipt, payment and refund history sources in the manager request", async () => {
  const receipt = { source: "rest", lineCount: 1, amountKopecks: 78000 } as const;
  const review: PaymentReview = {
    payment: { ...payment, source: "mcp" },
    history: { status: "available", refunds: [], mcp: { tool: "get_refunds_list", status: "forbidden" }, rest: "available" },
  };
  const result = await prepareRefund(
    { ...context, order: { ...context.order!, receipt } },
    { extract: async () => extraction }, async () => review,
  );
  assert.equal(result.type, "refund_request");
  assert.deepEqual(result.receipt, receipt);
  assert.deepEqual(result.payment, review.payment);
  assert.deepEqual(result.history, review.history);
});

test("does not contact the payment provider while waiting for a verified order", async () => {
  const result = await prepareRefund(
    { ...context, order: null }, { extract: async () => extraction },
    () => assert.fail("Unexpected payment lookup"),
  );
  assert.equal(result.type, "clarify");
  assert.deepEqual(result.missing, ["order"]);
});

test("resolve requires a verified quote and reads the payment linked to the same order", async () => {
  const customerMessages = [{ id: "u1", text: "Хочу вернуть книгу из example-order. Обложка помята." }];
  const quotedOrder = { messageId: "u1", quote: "example-order" };
  const history = { status: "available", refunds: [] } as const;
  const result = await prepareRefund(
    { order: null, customerMessages },
    {
      extract: async ({ order }) => ({
        ...extraction,
        order: quotedOrder,
        items: order ? extraction.items : [],
      }),
    },
    async id => {
      assert.equal(id, payment.id);
      return { payment: { ...payment, amountKopecks: 77000 }, history: { ...history, refunds: [] } };
    },
    async (reference, withItems) => {
      assert.deepEqual(reference, quotedOrder);
      assert.equal(withItems, true);
      return context.order;
    },
  );
  assert.equal(result.type, "manual_review");
  assert.equal(result.reason, "receipt_total_mismatch");
});

test("does not read payment details for an order unverified in the current account", async () => {
  const customerMessages = [{ id: "u1", text: "Хочу вернуть книгу из example-order." }];
  const result = await prepareRefund(
    { order: null, customerMessages },
    {
      extract: async () => ({
        ...extraction, order: { messageId: "u1", quote: "example-order" }, reason: null, items: [],
      }),
    },
    () => assert.fail("No payment lookup allowed"),
    async () => null,
  );
  assert.equal(result.type, "manual_review");
  assert.equal(result.reason, "order_not_verified");
  assert.equal("payment" in result, false);
});
