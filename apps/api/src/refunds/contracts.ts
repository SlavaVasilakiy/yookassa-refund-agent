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
  receipt?: ReceiptSnapshot;
}

export interface ReceiptSnapshot {
  source: "rest";
  lineCount: number;
  amountKopecks: number;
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
  source?: "mcp";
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

type RefundHistoryResult =
  | { status: "available"; refunds: RefundRecord[] }
  | { status: "unavailable"; reason: "forbidden" | "unsupported" | "lookup_failed" };

export type RefundHistory = RefundHistoryResult & {
  mcp?: { tool?: "get_refunds_list" | "get_refunds"; status: "available" | "forbidden" | "unsupported" | "lookup_failed" };
  rest?: "available" | "unavailable";
};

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
  receipt?: ReceiptSnapshot;
  payment: PaymentSnapshot;
  history: RefundHistory;
  customerMessages: readonly CustomerMessage[];
}

export interface CollectedRefundFacts {
  orderId: string;
  orderReference?: Evidence;
  payment?: PaymentSnapshot;
  history?: RefundHistory;
  lines: {
    lineId: string;
    title: string;
    quantity: number | null;
    item: Evidence;
  }[];
  reason: Evidence | null;
  refundAction?: Evidence;
}
