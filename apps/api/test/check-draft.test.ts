import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDraft } from "../src/harness/check-draft.ts";
import type { PaymentSnapshot, RefundContext } from "../src/refunds/contracts.ts";

const context: RefundContext = {
  order: {
    id: "example-order",
    paymentId: "example-payment",
    lines: [{ id: "item-1", title: "Книга", quantity: 2, unitPriceKopecks: 78000 }],
  },
  customerMessages: [{ id: "message-1", text: "Хочу вернуть одну книгу. Помята обложка." }],
};

const payment: PaymentSnapshot = {
  id: "example-payment",
  status: "succeeded",
  amountKopecks: 156000,
};

const draft = {
  type: "prepare_refund",
  lines: [{ lineId: "item-1", quantity: 1 }],
  reason: "Помята обложка.",
  evidence: { messageId: "message-1", quote: "Хочу вернуть одну книгу." },
};

test("computes the partial amount from the order and requires manager review", () => {
  const result = checkDraft(draft, context, payment);
  assert.equal(result.type, "refund_request");
  assert.equal(result.request.status, "needs_review");
  assert.equal(result.request.requestedKopecks, 78000);
  assert.equal(result.request.paymentId, payment.id);
});

test("does not prepare a refund using language that the customer did not write", () => {
  assert.deepEqual(checkDraft({
    ...draft, evidence: { ...draft.evidence, quote: "Хочу вернуть две книги." },
  }, context, payment), { type: "manual_review", reason: "unverified_quote" });
});

test("rejects duplicate order lines instead of adding their amounts twice", () => {
  assert.deepEqual(checkDraft({
    ...draft, lines: [draft.lines[0], draft.lines[0]],
  }, context, payment), { type: "manual_review", reason: "invalid_order_selection" });
});

test("requires a successful payment linked to the same order", () => {
  assert.deepEqual(checkDraft(draft, context, { ...payment, id: "another-payment" }), {
    type: "manual_review", reason: "payment_unconfirmed",
  });
});

test("rejects a requested amount above the verified payment total", () => {
  assert.deepEqual(checkDraft(draft, context, { ...payment, amountKopecks: 100 }), {
    type: "manual_review", reason: "invalid_requested_amount",
  });
});
