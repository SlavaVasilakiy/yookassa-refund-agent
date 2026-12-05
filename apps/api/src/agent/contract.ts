import { z } from "zod";
import type { RefundContext } from "../refunds/contracts.ts";

const evidence = z.strictObject({
  messageId: z.string().min(1),
  quote: z.string().min(1),
});

export const agentDecision = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("clarify"),
    question: z.string().trim().min(1),
  }),
  z.strictObject({
    type: z.literal("handoff"),
    note: z.string().trim().min(1),
  }),
  z.strictObject({
    type: z.literal("prepare_refund"),
    evidence,
    reason: z.string().trim().min(1),
    lines: z.array(z.strictObject({
      lineId: z.string().min(1),
      quantity: z.int().positive(),
    })).min(1),
  }),
]);

export interface RefundAgent {
  decide(context: RefundContext): Promise<unknown>;
}
