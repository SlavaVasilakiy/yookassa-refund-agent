export interface Evidence {
  messageId: string;
  quote: string;
}

export interface CustomerMessage {
  id: string;
  text: string;
}

export interface OrderLine {
  id: string;
  title: string;
  quantity: number;
  unitPriceKopecks: number;
}

export interface TrustedOrder {
  id: string;
  paymentId: string;
  lines: readonly OrderLine[];
}

export interface RefundContext {
  order: TrustedOrder | null;
  orderReference?: Evidence;
  customerMessages: readonly CustomerMessage[];
  agentReplies?: readonly { afterMessageId: string; text: string }[];
  refundOffer?: { orderId: string; reference: Evidence; hasRequest: boolean };
  activeRefund?: Evidence;
}

export interface PaymentSnapshot {
  id: string;
  status: "pending" | "waiting_for_capture" | "succeeded" | "canceled";
  amountKopecks: number;
}

export interface RefundDraft {
  orderId: string;
  lines: {
    lineId: string;
    title: string;
    quantity: number;
    amountKopecks: number;
    item: Evidence;
    quantitySource: Evidence | null;
  }[];
  requestedKopecks: number;
  evidence: {
    action: Evidence;
    order: Evidence | null;
    reason: Evidence;
  };
}

export type RefundHistory =
  | { status: "available"; refunds: RefundRecord[] }
  | { status: "unavailable"; reason: "forbidden" | "unsupported" | "lookup_failed" };

export interface RefundRecord {
  id: string;
  status: "pending" | "succeeded" | "canceled";
  amountKopecks: number;
}

export interface PaymentReview {
  payment: PaymentSnapshot;
  history: RefundHistory;
}

export interface ManagerRefundRequest extends RefundDraft {
  type: "refund_request";
  status: "needs_review";
  payment: PaymentSnapshot;
  history: RefundHistory;
  customerMessages: readonly CustomerMessage[];
}

export interface CollectedRefundFacts {
  orderId: string;
  orderReference?: Evidence;
  payment?: PaymentSnapshot;
  lines: {
    lineId: string;
    title: string;
    quantity: number | null;
    item: Evidence;
  }[];
  reason: Evidence | null;
  refundAction?: Evidence;
}
