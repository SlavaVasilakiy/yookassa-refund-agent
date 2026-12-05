import type { RefundAgent } from "../agent/contract.ts";
import { checkDraft } from "../harness/check-draft.ts";
import { hasId } from "../harness/order-id.ts";
import type {
  Evidence, ManagerRefundRequest, PaymentReview, RefundContext, TrustedOrder,
} from "./contracts.ts";

type OrderLookup = (reference: Evidence, withItems: boolean) => Promise<TrustedOrder | null>;

export async function prepareRefund(
  context: RefundContext,
  agent: RefundAgent,
  reviewPayment: (paymentId: string, orderId: string) => Promise<PaymentReview>,
  lookupOrder?: OrderLookup,
) {
  const { customerMessages } = context;
  function manualReview(reason: string) {
    return { type: "manual_review" as const, reason, customerMessages };
  }

  async function interpret(order: TrustedOrder | null) {
    const trusted = { ...context, order };
    try {
      return checkDraft(await agent.extract(trusted), trusted);
    } catch {
      return manualReview("model_unavailable");
    }
  }

  let order = context.order;
  let result = await interpret(order);
  let orderReference = context.orderReference ?? null;

  if (result.type === "lookup_order") {
    if (!lookupOrder) return manualReview(order ? "different_order_reference" : "order_not_verified");
    const { intent, evidence, action } = result;
    try {
      order = await lookupOrder(evidence, intent === "return_item");
    } catch {
      return { ...manualReview("order_source_unavailable"), orderReference: evidence };
    }
    if (!order || !hasId(evidence.quote.toUpperCase(), order.id.toUpperCase())) {
      return { ...manualReview("order_not_verified"), orderReference: evidence };
    }

    orderReference = evidence;
    if (intent === "return_item") result = await interpret(order);
    else if (intent === "refund_status") result = { type: "refund_status", action };
    else result = { type: "refund_request_status", action };
  }

  if (result.type === "manual_review") return { ...result, customerMessages };
  if (result.type !== "draft" && result.type !== "refund_status" && result.type !== "refund_request_status") return result;
  if (!order) return manualReview("order_not_verified");
  if (result.type === "refund_request_status") {
    return { ...result, orderId: order.id, paymentId: order.paymentId };
  }

  let review: PaymentReview;
  try {
    review = await reviewPayment(order.paymentId, order.id);
  } catch {
    return { ...manualReview("payment_lookup_failed"), intake: result };
  }

  const { payment, history } = review;
  if (payment.id !== order.paymentId) return { ...manualReview("payment_mismatch"), intake: result };
  if (result.type === "refund_status") {
    if (history.status === "unavailable") {
      return { ...manualReview("refund_history_unavailable"), orderId: order.id, payment, history };
    }
    return { ...result, orderId: order.id, orderReference, payment, history };
  }
  if (payment.status !== "succeeded") {
    return { ...manualReview("payment_unconfirmed"), intake: result, payment, history };
  }

  if (orderReference) {
    const lineTotal = order.receipt?.amountKopecks ?? order.lines.reduce((total, line) => total + line.unitPriceKopecks * line.quantity, 0);
    if (!Number.isSafeInteger(lineTotal) || lineTotal !== payment.amountKopecks) {
      return { ...manualReview("receipt_total_mismatch"), intake: result, payment, history };
    }
  }

  const committed = history.status === "available"
    ? history.refunds.reduce((total, refund) => refund.status === "canceled" ? total : total + refund.amountKopecks, 0)
    : 0;
  if (!Number.isSafeInteger(payment.amountKopecks) || !Number.isSafeInteger(committed) ||
      result.draft.requestedKopecks > payment.amountKopecks - committed) {
    return { ...manualReview("requested_amount_exceeds_balance"), intake: result, payment, history };
  }

  const request: ManagerRefundRequest = {
    ...result.draft,
    evidence: { ...result.draft.evidence, order: result.draft.evidence.order ?? orderReference },
    type: "refund_request",
    status: "needs_review",
    receipt: order.receipt,
    payment,
    history,
    customerMessages,
  };
  return request;
}
