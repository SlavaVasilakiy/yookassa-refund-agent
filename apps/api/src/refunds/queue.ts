import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { openLocalDatabase } from "../storage/sqlite.ts";
import type { ManagerRefundRequest } from "./contracts.ts";

export interface Submission {
  accountId: string;
  key: string;
  sourceHash: string;
}

export type QueuedRefundRequest = ManagerRefundRequest & { id: string; createdAt: string };

export class SubmissionConflict extends Error {
  constructor() {
    super("The submission key already belongs to a different conversation snapshot");
  }
}

interface StoredRequest {
  id: string;
  createdAt: string;
  sourceHash: string;
  payload: string;
}

function details(row: StoredRequest): QueuedRefundRequest {
  const request = JSON.parse(row.payload) as ManagerRefundRequest;
  return { ...request, id: row.id, createdAt: row.createdAt };
}

export function createRefundQueue(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS refund_requests (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      account_id TEXT NOT NULL,
      source_key TEXT NOT NULL,
      source_hash TEXT NOT NULL,
      order_id TEXT NOT NULL,
      requested_kopecks INTEGER NOT NULL CHECK (requested_kopecks > 0),
      payload TEXT NOT NULL,
      UNIQUE (account_id, source_key)
    ) STRICT;

    CREATE INDEX IF NOT EXISTS refund_requests_by_date ON refund_requests (created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS refund_requests_by_account_order ON refund_requests (account_id, order_id);
  `);

  const bySubmission = db.prepare(`
    SELECT id, created_at AS createdAt, source_hash AS sourceHash, payload
    FROM refund_requests WHERE account_id = ? AND source_key = ?
  `);
  const byId = db.prepare(`
    SELECT id, created_at AS createdAt, source_hash AS sourceHash, payload
    FROM refund_requests WHERE id = ?
  `);
  const byAccountOrder = db.prepare("SELECT 1 FROM refund_requests WHERE account_id = ? AND order_id = ? LIMIT 1");
  const append = db.prepare(`
    INSERT INTO refund_requests
      (id, created_at, account_id, source_key, source_hash, order_id, requested_kopecks, payload)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (account_id, source_key) DO NOTHING
  `);
  const summaries = db.prepare(`
    SELECT id, created_at AS createdAt, order_id AS orderId, requested_kopecks AS requestedKopecks,
           'refund_request' AS type, 'needs_review' AS status
    FROM refund_requests ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?
  `);

  function findSubmission(submission: Submission) {
    const row = bySubmission.get(submission.accountId, submission.key) as StoredRequest | undefined;
    if (!row) return null;
    if (row.sourceHash !== submission.sourceHash) throw new SubmissionConflict();
    return details(row);
  }

  return {
    findSubmission,
    hasForOrder(accountId: string, orderId: string) {
      return byAccountOrder.get(accountId, orderId) !== undefined;
    },
    enqueue(submission: Submission, request: ManagerRefundRequest) {
      append.run(randomUUID(), new Date().toISOString(), submission.accountId, submission.key,
        submission.sourceHash, request.orderId, request.requestedKopecks, JSON.stringify(request));
      const saved = findSubmission(submission);
      if (!saved) throw new Error("Refund request was not saved");
      return saved;
    },
    list(limit: number, offset: number) {
      return summaries.all(limit, offset);
    },
    get(id: string) {
      const row = byId.get(id) as StoredRequest | undefined;
      return row ? details(row) : null;
    },
  };
}

export function openRefundQueue(path?: string) {
  const db = openLocalDatabase("refunds.sqlite", path);
  return { ...createRefundQueue(db), close: () => db.close() };
}

export type RefundQueue = ReturnType<typeof createRefundQueue>;
