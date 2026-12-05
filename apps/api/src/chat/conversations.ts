import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { CollectedRefundFacts, CustomerMessage } from "../refunds/contracts.ts";
import type { KnownOrder } from "../refunds/live-intake.ts";
import { createUsageStore } from "./usage-store.ts";

export type ChatReply =
  | { type: "clarify"; text: string; missing: string[] }
  | { type: "awaiting_details"; missing: string[] }
  | { type: "submitted"; text: string; requestId: string }
  | { type: "transferred"; text: string; requestId: string }
  | { type: "refund_status" | "refund_offer" | "no_action"; text: string };

export interface ChatTurn {
  message: CustomerMessage;
  reply: ChatReply;
  collected?: CollectedRefundFacts;
}

interface ConversationRow {
  id: string;
  accountId: string;
  version: number;
  closed: number;
  knownOrder: string | null;
}

interface TurnRow {
  id: string;
  text: string;
  reply: string;
}

function readTurn({ id, text, reply }: TurnRow): ChatTurn {
  const { collected, ...publicReply } = JSON.parse(reply) as ChatReply & { collected?: CollectedRefundFacts };
  return { message: { id, text }, reply: publicReply as ChatReply, collected };
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function createConversations(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_conversations (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 0,
      closed INTEGER NOT NULL DEFAULT 0,
      known_order TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS chat_turns (
      conversation_id TEXT NOT NULL REFERENCES chat_conversations(id),
      position INTEGER NOT NULL,
      message_id TEXT NOT NULL,
      text TEXT NOT NULL,
      reply TEXT NOT NULL,
      PRIMARY KEY (conversation_id, position),
      UNIQUE (conversation_id, message_id)
    ) STRICT;
  `);

  const insert = db.prepare("INSERT INTO chat_conversations (id, account_id, token_hash) VALUES (?, ?, ?)");
  const byToken = db.prepare(`
    SELECT id, account_id AS accountId, version, closed, known_order AS knownOrder
    FROM chat_conversations WHERE id = ? AND token_hash = ?
  `);
  const turns = db.prepare(`
    SELECT message_id AS id, text, reply FROM chat_turns
    WHERE conversation_id = ? AND position <= ? ORDER BY position
  `);
  const byMessage = db.prepare("SELECT message_id AS id, text, reply FROM chat_turns WHERE conversation_id = ? AND message_id = ?");
  const advance = db.prepare(`
    UPDATE chat_conversations SET version = version + 1, closed = ?, known_order = ?
    WHERE id = ? AND version = ? AND closed = 0
  `);
  const insertTurn = db.prepare("INSERT INTO chat_turns VALUES (?, ?, ?, ?, ?)");

  function transaction<T>(write: () => T) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = write();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  return {
    ...createUsageStore(db),
    create(accountId: string) {
      const id = randomUUID();
      const token = randomBytes(32).toString("base64url");
      insert.run(id, accountId, hashToken(token));
      return { id, token };
    },
    read(id: string, token: string) {
      const row = byToken.get(id, hashToken(token)) as ConversationRow | undefined;
      if (!row) return null;
      return {
        ...row,
        knownOrder: row.knownOrder ? JSON.parse(row.knownOrder) as KnownOrder : null,
        turns: (turns.all(id, row.version) as unknown as TurnRow[]).map(readTurn),
      };
    },
    append(
      conversationId: string, version: number, message: CustomerMessage,
      knownOrder: KnownOrder | null, close: boolean, putReply: () => ChatReply, collected?: CollectedRefundFacts,
    ) {
      return transaction(() => {
        const existing = byMessage.get(conversationId, message.id) as TurnRow | undefined;
        if (existing) {
          return existing.text === message.text
            ? { type: "stored" as const, turn: readTurn(existing) }
            : { type: "message_conflict" as const };
        }

        if (advance.run(Number(close), knownOrder && JSON.stringify(knownOrder), conversationId, version).changes !== 1) {
          return { type: "stale_conversation" as const };
        }
        const reply = putReply();
        insertTurn.run(conversationId, version + 1, message.id, message.text, JSON.stringify({ ...reply, collected }));
        return { type: "stored" as const, turn: { message, reply, collected } };
      });
    },
    close<T>(id: string, version: number, knownOrder: KnownOrder | null, publish: () => T) {
      return transaction(() => {
        const updated = advance.run(1, knownOrder && JSON.stringify(knownOrder), id, version);
        return updated.changes === 1 ? publish() : null;
      });
    },
  };
}

export type Conversations = ReturnType<typeof createConversations>;
