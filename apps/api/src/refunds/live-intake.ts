import type { RefundAgent } from "../agent/contract.ts";
import { reviewPayment } from "../mcp/yookassa.ts";
import { openOrderRegistry } from "../orders/registry.ts";
import { configuredReceiptReader } from "../yookassa/rest-config.ts";
import type { CustomerMessage, Evidence, TrustedOrder } from "./contracts.ts";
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
      allowedOrder?: string,
    ) {
      let current = knownOrder;
      const result = await prepareRefund(
        { order: current?.order ?? null, orderReference: current?.reference, customerMessages },
        agent,
        id => reviewPayment(mcpToken, id),
        async (reference, withItems) => {
          current = null;
          const link = registry.resolve(accountId, reference.quote);
          if (!link || (allowedOrder && link.id.toUpperCase() !== allowedOrder.toUpperCase())) return null;

          const lines = withItems ? await configuredReceiptReader().readLines(link.paymentId) : [];
          const order = { ...link, lines };
          if (withItems) current = { order, reference };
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
