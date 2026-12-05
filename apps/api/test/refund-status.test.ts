import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareRefund } from "../src/refunds/prepare.ts";
import { describeRefundStatus } from "../src/refunds/status.ts";
import { readRefundPages } from "../src/yookassa/refund-history.ts";

test("reports an empty history and distinguishes the amounts in mixed refund states", () => {
  assert.match(describeRefundStatus("order-1", []), /по заказу order-1 в ЮKassa пока нет возвратов/i);
  const text = describeRefundStatus("order-1", [
    { id: "paid-1", status: "succeeded", amountKopecks: 38000 },
    { id: "paid-2", status: "succeeded", amountKopecks: 22000 },
    { id: "pending-1", status: "pending", amountKopecks: 21550 },
    { id: "canceled-1", status: "canceled", amountKopecks: 50000 },
  ]);
  assert.match(text, /Выполнено: 600\s₽/);
  assert.match(text, /В обработке: 215,5\s₽/);
  assert.match(text, /Отменено: 500\s₽/);
  assert.match(text, /Точная дата зачисления не указана/);
});

test("paginates the full history and rejects another payment's refund", async () => {
  const item = { id: "refund-1", payment_id: "payment-1", status: "pending", amount: { value: "12.50", currency: "RUB" } };
  const pages = [
    { items: [item], next_cursor: "more" },
    { items: [{ ...item, id: "refund-2", status: "canceled" }] },
  ];
  const result = await readRefundPages("payment-1", async cursor => {
    assert.equal(cursor, pages.length === 2 ? undefined : "more");
    return pages.shift();
  });
  assert.deepEqual(result.refunds, [
    { id: "refund-1", status: "pending", amountKopecks: 1250 },
    { id: "refund-2", status: "canceled", amountKopecks: 1250 },
  ]);
  await assert.rejects(readRefundPages("payment-2", async () => ({ items: [item] })), /history mismatch/);
});

test("an unavailable refund history triggers review with the verified order and payment", async () => {
  const message = { id: "m1", text: "Когда поступит возврат по заказу order-1?" };
  const payment = { id: "payment-1", status: "succeeded", amountKopecks: 100000 } as const;
  const history = { status: "unavailable", reason: "forbidden" } as const;
  const result = await prepareRefund({ order: null, customerMessages: [message] }, {
    async extract() {
      return {
        managerRequest: null,
        applicationReply: null,
        intent: "refund_status",
        action: { messageId: message.id, quote: "Когда поступит возврат" },
        order: { messageId: message.id, quote: "order-1" }, reason: null, items: [],
      };
    },
  }, async (paymentId, orderId) => {
    assert.equal(paymentId, payment.id);
    assert.equal(orderId, "order-1");
    return { payment, history };
  }, async () => ({ id: "order-1", paymentId: payment.id, lines: [] }));
  assert.deepEqual(result, {
    type: "manual_review", reason: "refund_history_unavailable", orderId: "order-1", payment, history, customerMessages: [message],
  });
});
