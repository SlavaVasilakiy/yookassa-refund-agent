import { z } from "zod";
import type { RefundContext } from "../refunds/contracts.ts";

const evidence = z.strictObject({
  messageId: z.string().min(1),
  quote: z.string().min(1),
});

export const refundExtraction = z.strictObject({
  intent: z.enum(["return_item", "refund_status", "exchange", "request_manager", "ambiguous", "none"]),
  action: evidence,
  order: z.strictObject({
    messageId: z.string(),
    quote: z.string(),
  }).describe("The order number as written by the customer. Both fields are empty if no order number was stated."),
  reason: evidence.nullable(),
  items: z.array(z.strictObject({
    lineId: z.string().min(1).nullable(),
    item: evidence.nullable(),
    quantity: z.int().positive().nullable(),
    quantitySource: evidence.nullable(),
  })),
});

export interface RefundAgent {
  extract(context: RefundContext): Promise<unknown>;
}
