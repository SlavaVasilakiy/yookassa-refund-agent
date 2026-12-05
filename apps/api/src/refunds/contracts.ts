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
  customerMessages: readonly CustomerMessage[];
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
