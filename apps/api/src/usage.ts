import { AsyncLocalStorage } from "node:async_hooks";

export type Operation = "alice" | "mcp:connect" | "mcp:tools/list" | "mcp:get_payment"
  | "mcp:get_refunds_list" | "mcp:get_refunds" | "rest:receipts" | "rest:payments" | "rest:refunds";

export interface ModelTokens {
  input: number;
  output: number;
  cached: number | null;
}

export interface UsageEvent {
  operation: Operation;
  succeeded: boolean;
  tokens?: ModelTokens;
}

export const conversationUsage = new AsyncLocalStorage<(event: UsageEvent) => void>();

export async function trackCall<T>(operation: Operation, run: (reportTokens: (tokens: ModelTokens) => void) => Promise<T>): Promise<T> {
  const record = conversationUsage.getStore();
  if (!record) return run(() => {});

  let succeeded = false;
  let tokens: ModelTokens | undefined;
  try {
    const result = await run(usage => { tokens = usage; });
    succeeded = true;
    return result;
  } finally {
    record({ operation, succeeded, tokens });
  }
}

export function aliceCostMicrorubles(tokens?: ModelTokens) {
  if (!tokens || tokens.cached === null) return null;
  // Synchronous Alice AI LLM Flash tariff, including VAT, in millionths of a ruble per token.
  return (tokens.input - tokens.cached) * 100 + tokens.cached * 25 + tokens.output * 200;
}
