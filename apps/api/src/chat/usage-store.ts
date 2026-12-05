import type { DatabaseSync } from "node:sqlite";
import { aliceCostMicrorubles, type UsageEvent } from "../usage.ts";

interface OperationTotals {
  operation: UsageEvent["operation"];
  calls: number;
  failed: number;
  input: number;
  output: number;
  cached: number;
  reportedCalls: number;
  pricedCalls: number;
  costMicrorubles: number;
}

export function createUsageStore(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_usage (
      id INTEGER PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES chat_conversations(id),
      operation TEXT NOT NULL,
      succeeded INTEGER NOT NULL CHECK (succeeded IN (0, 1)),
      input_tokens INTEGER,
      output_tokens INTEGER,
      cached_tokens INTEGER,
      cost_microrubles INTEGER
    ) STRICT;

    CREATE INDEX IF NOT EXISTS chat_usage_by_conversation ON chat_usage (conversation_id);
  `);

  const append = db.prepare(`
    INSERT INTO chat_usage (conversation_id, operation, succeeded, input_tokens, output_tokens, cached_tokens, cost_microrubles)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const owned = db.prepare("SELECT 1 FROM chat_conversations WHERE id = ? AND account_id = ?");
  const totals = db.prepare(`
    SELECT operation, count(*) AS calls, sum(1 - succeeded) AS failed,
           coalesce(sum(input_tokens), 0) AS input, coalesce(sum(output_tokens), 0) AS output,
           coalesce(sum(cached_tokens), 0) AS cached, count(input_tokens) AS reportedCalls,
           count(cost_microrubles) AS pricedCalls, coalesce(sum(cost_microrubles), 0) AS costMicrorubles
    FROM chat_usage WHERE conversation_id = ? GROUP BY operation ORDER BY operation
  `);

  return {
    recordUsage(id: string, { operation, succeeded, tokens }: UsageEvent) {
      append.run(id, operation, Number(succeeded), tokens?.input ?? null, tokens?.output ?? null,
        tokens?.cached ?? null, operation === "alice" ? aliceCostMicrorubles(tokens) : null);
    },
    readUsage(id: string, accountId: string) {
      if (!owned.get(id, accountId)) return null;
      const rows = totals.all(id) as unknown as OperationTotals[];
      return {
        model: rows.find(row => row.operation === "alice") ?? null,
        reads: rows.filter(row => row.operation !== "alice").map(({ operation, calls, failed }) => ({ operation, calls, failed })),
      };
    },
  };
}
