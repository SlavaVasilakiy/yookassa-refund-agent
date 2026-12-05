import type { RefundAgent } from "../agent/contract.ts";
import { reviewPayment } from "../mcp/yookassa.ts";
import { openOrderRegistry } from "../orders/registry.ts";
import { configuredReceiptReader } from "../yookassa/rest-config.ts";
import type { CustomerMessage, Evidence, RefundContext, TrustedOrder } from "./contracts.ts";
import { prepareRefund } from "./prepare.ts";

export interface KnownOrder {
  order: TrustedOrder;
  reference: Evidence;
}

interface IntakeOptions {
  agent: RefundAgent;
  mcpToken: string;
}

export function liveIntake({ agent, mcpToken }: IntakeOptions) {
  const registry = openOrderRegistry();

  return {
    async process(
      accountId: string, customerMessages: readonly CustomerMessage[], knownOrder: KnownOrder | null,
      dialogue?: Pick<RefundContext, "agentReplies" | "refundOffer" | "activeRefund">,
    ) {
      let current = knownOrder;
      const result = await prepareRefund(
        { order: current?.order ?? null, orderReference: current?.reference, customerMessages, ...dialogue },
        agent,
        async (id, orderId) => {
          const review = await reviewPayment(mcpToken, id);
          if (review.history.status === "available") return review;
          try {
            const history = await configuredReceiptReader().readRefundHistory(orderId, id);
            return { ...review, history: { ...history, mcp: review.history.mcp, rest: "available" } };
          } catch {
            return { ...review, history: { ...review.history, rest: "unavailable" } };
          }
        },
        async (reference, withItems) => {
          current = null;
          const link = registry.resolve(accountId, reference.quote);
          if (!link) return null;

          if (!withItems) return { ...link, lines: [] };
          const lines = await configuredReceiptReader().readLines(link.paymentId);
          const amountKopecks = lines.reduce((total, line) => total + line.unitPriceKopecks * line.quantity, 0);
          if (!Number.isSafeInteger(amountKopecks)) throw new Error("Invalid receipt total");
          const order: TrustedOrder = {
            ...link, lines,
            receipt: { source: "rest", lineCount: lines.length, amountKopecks },
          };
          current = { order, reference };
          return order;
        },
      );
      return { result, knownOrder: current };
    },
    findOrder: registry.resolve,
    close: () => registry.close(),
  };
}

export type RefundIntake = Pick<ReturnType<typeof liveIntake>, "process">;
