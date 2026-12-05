export interface OrderLine {
  id: string;
  title: string;
  quantity: number;
  unitPriceKopecks: number;
}

export interface RefundContext {
  order: {
    id: string;
    paymentId: string;
    lines: readonly OrderLine[];
  };
  customerMessages: readonly {
    id: string;
    text: string;
  }[];
}

export interface PaymentSnapshot {
  id: string;
  status: "pending" | "waiting_for_capture" | "succeeded" | "canceled";
  amountKopecks: number;
}

export interface ManagerRefundRequest {
  status: "needs_review";
  orderId: string;
  paymentId: string;
  lines: {
    lineId: string;
    title: string;
    quantity: number;
    amountKopecks: number;
  }[];
  requestedKopecks: number;
  reason: string;
  evidence: { messageId: string; quote: string };
}
