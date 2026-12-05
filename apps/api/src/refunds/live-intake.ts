import { createAliceAgent } from "../agent/alice.ts";
import { reviewPayment } from "../mcp/yookassa.ts";
import { openOrderRegistry } from "../orders/registry.ts";
import { configuredReceiptReader } from "../yookassa/rest-config.ts";
import type { CustomerMessage, Evidence, TrustedOrder } from "./contracts.ts";
import { prepareRefund } from "./prepare.ts";

export interface KnownOrder {
  order: TrustedOrder;
  reference: Evidence;
}

interface IntakeCredentials {
  key: string;
  folder: string;
  mcpToken: string;
}

export function liveIntake(credentials: IntakeCredentials) {
  const agent = createAliceAgent(credentials.key, credentials.folder);
  const registry = openOrderRegistry();

  return {
    async process(accountId: string, customerMessages: readonly CustomerMessage[], knownOrder: KnownOrder | null) {
      let current = knownOrder;
      const result = await prepareRefund(
        { order: current?.order ?? null, orderReference: current?.reference, customerMessages },
        agent,
        id => reviewPayment(credentials.mcpToken, id),
        async (reference, withItems) => {
          current = null;
          const link = registry.resolve(accountId, reference.quote);
          if (!link) return null;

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
