import { agentDecision } from "../agent/contract.ts";
import type { ManagerRefundRequest, PaymentSnapshot, RefundContext } from "../refunds/contracts.ts";

function manualReview(reason: string) {
  return { type: "manual_review" as const, reason };
}

export function checkDraft(raw: unknown, context: RefundContext, payment: PaymentSnapshot) {
  const parsed = agentDecision.safeParse(raw);
  if (!parsed.success) return manualReview("invalid_agent_decision");
  const decision = parsed.data;
  if (decision.type !== "prepare_refund") return decision;

  const { order, customerMessages } = context;
  const citedMessage = customerMessages.find(({ id }) => id === decision.evidence.messageId);
  if (!decision.evidence.quote.trim() || !citedMessage?.text.includes(decision.evidence.quote)) {
    return manualReview("unverified_quote");
  }

  if (payment.id !== order.paymentId || payment.status !== "succeeded") {
    return manualReview("payment_unconfirmed");
  }

  const lines: ManagerRefundRequest["lines"] = [];
  const selected = new Set<string>();
  for (const { lineId, quantity } of decision.lines) {
    const line = order.lines.find(({ id }) => id === lineId);
    if (!line || selected.has(lineId) ||
        !Number.isSafeInteger(line.quantity) || quantity > line.quantity) {
      return manualReview("invalid_order_selection");
    }

    const amountKopecks = quantity * line.unitPriceKopecks;
    if (!Number.isSafeInteger(line.unitPriceKopecks) || line.unitPriceKopecks < 0 ||
        !Number.isSafeInteger(amountKopecks)) {
      return manualReview("invalid_line_amount");
    }
    selected.add(lineId);
    lines.push({ lineId, title: line.title, quantity, amountKopecks });
  }

  const requestedKopecks = lines.reduce((sum, line) => sum + line.amountKopecks, 0);
  if (!Number.isSafeInteger(requestedKopecks) || requestedKopecks <= 0 ||
      !Number.isSafeInteger(payment.amountKopecks) || requestedKopecks > payment.amountKopecks) {
    return manualReview("invalid_requested_amount");
  }

  const request: ManagerRefundRequest = {
    status: "needs_review",
    orderId: order.id,
    paymentId: payment.id,
    lines,
    requestedKopecks,
    reason: decision.reason,
    evidence: decision.evidence,
  };
  return { type: "refund_request" as const, request };
}
