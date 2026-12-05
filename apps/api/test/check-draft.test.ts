import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDraft } from "../src/harness/check-draft.ts";
import type { RefundContext } from "../src/refunds/contracts.ts";

const context: RefundContext = {
  order: {
    id: "example-order",
    paymentId: "example-payment",
    lines: [{ id: "item-1", title: "Книга", quantity: 2, unitPriceKopecks: 78000 }],
  },
  customerMessages: [
    { id: "u1", text: "Хочу вернуть книгу из заказа example-order." },
    { id: "u2", text: "Одну. Помята обложка." },
  ],
};

const source = (messageId: string, quote: string) => ({ messageId, quote });
const extraction = {
  managerRequest: null,
  applicationReply: null,
  intent: "return_item",
  action: source("u1", "Хочу вернуть"),
  order: source("u1", "example-order"),
  items: [{
    lineId: "item-1",
    quantity: 1,
    item: source("u1", "книгу"),
    quantitySource: source("u2", "Одну"),
  }],
  reason: source("u2", "Помята обложка"),
};

test("combines separate verified quotations across turns and prices from the order", () => {
  const result = checkDraft(extraction, context);
  assert.equal(result.type, "draft");
  assert.equal(result.draft.requestedKopecks, 78000);
  assert.equal(result.draft.evidence.reason.messageId, "u2");
  assert.deepEqual(result.draft.lines[0].quantitySource, source("u2", "Одну"));
});

test("requires exact evidence for the action and reconfirms an invented reason", () => {
  assert.deepEqual(checkDraft({ ...extraction, action: source("u1", "запрос на возврат") }, context), {
    type: "manual_review", reason: "unverified_quote",
  });
  const result = checkDraft({ ...extraction, reason: source("u2", "брак") }, context);
  assert.equal(result.type, "clarify");
  assert.deepEqual(result.missing, ["reason"]);
});

test("clarifies quantity when the cited count disagrees with the selected count", () => {
  const result = checkDraft({
    ...extraction, items: [{ ...extraction.items[0], quantity: 2 }],
  }, context);
  assert.equal(result.type, "clarify");
  assert.deepEqual(result.missing, ["quantity"]);
});

test("does not substitute the available order for another order named by the customer", () => {
  const result = checkDraft(extraction, {
    ...context, order: { ...context.order!, id: "unrelated-order" },
  });
  assert.equal(result.type, "lookup_order");
  assert.deepEqual(result.evidence, extraction.order);
});

test("collects missing product and reason in one turn", () => {
  const result = checkDraft({ ...extraction, items: [], reason: null }, context);
  assert.equal(result.type, "clarify");
  assert.deepEqual(result.missing, ["product", "reason"]);
});

test("routes a status question away from preparation of a new refund", () => {
  const result = checkDraft({ ...extraction, intent: "refund_status" }, context);
  assert.equal(result.type, "refund_status");
});

test("accepts the preceding offer only for its verified order and distinguishes a previously filed request", () => {
  const latest = { id: "u3", text: "Давайте, оформим." };
  const reply = { ...extraction, intent: "refund_status", applicationReply: { type: "accept_offer", quote: latest.text } };
  const current = { ...context, customerMessages: [...context.customerMessages, latest] };
  assert.equal(checkDraft(reply, current).type, "clarify");
  const refundOffer = { orderId: "example-order", reference: extraction.order, hasRequest: false };
  const confirmed = checkDraft(reply, { ...current, order: null, refundOffer });
  assert.equal(confirmed.type, "lookup_order");
  assert.equal(confirmed.intent, "return_item");
  assert.deepEqual(confirmed.action, source(latest.id, latest.text));
  const filed = { ...latest, text: "Но заявку я уже подавал." };
  const disputed = checkDraft({ ...reply, applicationReply: { type: "previously_filed", quote: filed.text } }, {
    ...context, customerMessages: [...context.customerMessages, filed], refundOffer,
  });
  assert.deepEqual(disputed, { type: "refund_request_status", action: source(filed.id, filed.text) });
});

test("an answer to a clarification reuses the confirmed action and order and keeps the customer's original wording", () => {
  const result = checkDraft({
    ...extraction,
    intent: "refund_status",
    applicationReply: { type: "provide_details", quote: "Одну" },
    order: source("u1", "заказ example-order"),
    items: [{ ...extraction.items[0], item: source("u1", "Книгу") }],
  }, { ...context, orderReference: extraction.order, activeRefund: extraction.action });
  assert.equal(result.type, "draft");
  assert.deepEqual(result.draft.evidence.action, extraction.action);
  assert.deepEqual(result.draft.evidence.order, extraction.order);
  assert.equal(result.draft.lines[0].item.quote, "книгу");
});

test("requires a manager request to cite the current customer message", () => {
  const message = { id: "u3", text: "Можете соединить меня с оператором?" };
  const request = { ...extraction, managerRequest: source(message.id, message.text), intent: "refund_status" };
  const current = { ...context, order: null, customerMessages: [...context.customerMessages, message] };
  assert.deepEqual(checkDraft(request, current), {
    type: "manual_review", reason: "customer_requested_handoff",
  });
  assert.equal(checkDraft({ ...request, managerRequest: source(message.id, "Позовите менеджера") }, current).type, "clarify");
  assert.equal(checkDraft(request, {
    ...current, customerMessages: [...current.customerMessages, { id: "u4", text: "Оператор уже не нужен." }],
  }).type, "clarify");
});

test("uses the requested portion of a group and rejects an unsupported product quote", () => {
  const result = checkDraft({
    ...extraction,
    items: [{ ...extraction.items[0], quantitySource: source("u2", "Одну из двух") }],
  }, {
    ...context,
    customerMessages: [context.customerMessages[0], { id: "u2", text: "Одну из двух. Помята обложка." }],
  });
  assert.equal(result.type, "draft");
  assert.equal(result.draft.lines[0].quantity, 1);

  const noItem = checkDraft({
    ...extraction, items: [{ ...extraction.items[0], item: source("u1", "Каталожное название") }],
  }, context);
  assert.equal(noItem.type, "clarify");
  assert.deepEqual(noItem.missing, ["product"]);
});

test("repairs a fact's message ID only if its exact quote has a unique source", () => {
  const reply = {
    ...extraction,
    items: [{ ...extraction.items[0], item: source("u2", "книгу") }],
  };

  const verifiedUnique = checkDraft(reply, context);
  assert.equal(verifiedUnique.type, "draft");
  assert.deepEqual(verifiedUnique.draft.lines[0].item, source("u1", "книгу"));

  const ambiguous = checkDraft(reply, {
    ...context,
    customerMessages: [...context.customerMessages, { id: "u3", text: "Да, книгу." }],
  });
  assert.equal(ambiguous.type, "clarify");
  assert.deepEqual(ambiguous.missing, ["product"]);
});
