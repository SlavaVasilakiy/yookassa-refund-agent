import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { CollectedRefundFacts, CustomerMessage, PaymentSnapshot, ReceiptSnapshot, RefundHistory } from "./contracts.ts";

export interface RefundHandoff {
  type: "manual_handoff";
  status: "needs_review";
  reason: string;
  orderId: string | null;
  paymentId: string | null;
  payment?: PaymentSnapshot;
  receipt?: ReceiptSnapshot;
  history?: RefundHistory;
  missing: string[];
  facts: CollectedRefundFacts | null;
  customerMessages: readonly CustomerMessage[];
}

interface StoredHandoff {
  id: string;
  createdAt: string;
  payload: string;
}

function read(row: StoredHandoff) {
  return { ...(JSON.parse(row.payload) as RefundHandoff), id: row.id, createdAt: row.createdAt };
}

export function createHandoffs(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS refund_handoffs (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL UNIQUE REFERENCES chat_conversations(id),
      order_id TEXT,
      created_at TEXT NOT NULL,
      payload TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS refund_handoffs_by_date ON refund_handoffs (created_at DESC, id DESC);
  `);

  const add = db.prepare(`
    INSERT INTO refund_handoffs (id, conversation_id, order_id, created_at, payload)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT (conversation_id) DO NOTHING
  `);
  const byConversation = db.prepare("SELECT id, created_at AS createdAt, payload FROM refund_handoffs WHERE conversation_id = ?");
  const byId = db.prepare("SELECT id, created_at AS createdAt, payload FROM refund_handoffs WHERE id = ?");
  const list = db.prepare(`
    SELECT id, order_id AS orderId, created_at AS createdAt,
           'manual_handoff' AS type, 'needs_review' AS status
    FROM refund_handoffs ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?
  `);

  function getByConversation(conversationId: string) {
    const row = byConversation.get(conversationId) as StoredHandoff | undefined;
    return row ? read(row) : null;
  }

  return {
    enqueue(conversationId: string, handoff: RefundHandoff) {
      add.run(randomUUID(), conversationId, handoff.orderId, new Date().toISOString(), JSON.stringify(handoff));
      const saved = getByConversation(conversationId);
      if (!saved) throw new Error("Manager handoff was not saved");
      return saved;
    },
    getByConversation,
    list: (limit: number, offset: number) => list.all(limit, offset),
    get(id: string) {
      const row = byId.get(id) as StoredHandoff | undefined;
      return row ? read(row) : null;
    },
  };
}

export type RefundHandoffs = ReturnType<typeof createHandoffs>;
