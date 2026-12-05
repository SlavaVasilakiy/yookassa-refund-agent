import type { RefundAgent } from "../agent/contract.ts";
import { checkDraft } from "../harness/check-draft.ts";
import type { ManagerRefundRequest, PaymentReview, RefundContext } from "./contracts.ts";

export async function prepareRefund(
  context: RefundContext,
  agent: RefundAgent,
  reviewPayment: (paymentId: string) => Promise<PaymentReview>,
) {
  let raw: unknown;
  try {
    raw = await agent.extract(context);
  } catch {
    return {
      type: "manual_review" as const,
      reason: "model_unavailable",
      customerMessages: context.customerMessages,
    };
  }

  const result = checkDraft(raw, context);
  if (result.type === "manual_review") {
    return { ...result, customerMessages: context.customerMessages };
  }
  if (result.type !== "draft" && result.type !== "refund_status") return result;

  function manualReview(reason: string) {
    return { type: "manual_review" as const, reason, intake: result, customerMessages: context.customerMessages };
  }

  if (!context.order) return manualReview("order_not_verified");
  let review: PaymentReview;
  try {
    review = await reviewPayment(context.order.paymentId);
  } catch {
    return manualReview("payment_lookup_failed");
  }

  const { payment, history } = review;
  if (payment.id !== context.order.paymentId) return manualReview("payment_mismatch");
  if (result.type === "refund_status") {
    return { ...result, orderId: context.order.id, payment, history };
  }
  if (payment.status !== "succeeded") return manualReview("payment_unconfirmed");
  const committed = history.status === "available"
    ? history.refunds.reduce((total, refund) => refund.status === "canceled" ? total : total + refund.amountKopecks, 0)
    : 0;
  if (!Number.isSafeInteger(payment.amountKopecks) || !Number.isSafeInteger(committed) ||
      result.draft.requestedKopecks > payment.amountKopecks - committed) {
    return { ...manualReview("requested_amount_exceeds_balance"), payment, history };
  }

  const request: ManagerRefundRequest = {
    ...result.draft,
    type: "refund_request",
    status: "needs_review",
    payment,
    history,
    customerMessages: context.customerMessages,
  };
  return request;
}
