import { z } from "zod";
import type { RefundContext } from "../refunds/contracts.ts";

const evidence = z.strictObject({
  messageId: z.string().min(1),
  quote: z.string().min(1),
});

export const refundExtraction = z.strictObject({
  intent: z.enum(["return_item", "refund_status", "exchange", "ambiguous", "none"]),
  action: evidence.nullable(),
  order: evidence.nullable(),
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
