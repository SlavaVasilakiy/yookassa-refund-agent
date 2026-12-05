import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { ChatReply } from "../chat/conversations.ts";
import type { CustomerMessage } from "../refunds/contracts.ts";
import type { RefundHandoff } from "../refunds/handoffs.ts";
import type { KnownOrder, RefundIntake } from "../refunds/live-intake.ts";
import type { QueuedRefundRequest } from "../refunds/queue.ts";
import type { DemoCase } from "./cases.ts";

type IntakeResult = Awaited<ReturnType<RefundIntake["process"]>>["result"];
type DemoResult = QueuedRefundRequest | (RefundHandoff & { id: string; createdAt: string });

interface Step {
  message: CustomerMessage;
  reply: ChatReply;
}

interface RunState {
  knownOrder: KnownOrder | null;
  steps: Step[];
  detail: DemoResult | null;
  done: boolean;
}

interface RunRow {
  caseId: string;
  position: number;
  state: string;
}

const hour = 60 * 60 * 1000;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

function responseFor(result: IntakeResult, detail: DemoResult | null): ChatReply {
  if (detail?.type === "refund_request") {
    return { type: "submitted", text: "Заявка подготовлена для менеджера.", requestId: detail.id };
  }
  if (result.type === "manual_review" && detail) {
    return { type: "transferred", text: "Обращение требует проверки менеджера.", requestId: detail.id };
  }
  if (result.type === "clarify") {
    return { type: "clarify", text: result.question, missing: result.missing };
  }
  if (result.type === "refund_status") {
    const confirmed = result.history.status === "available" &&
      result.history.refunds.some(refund => refund.status === "succeeded");
    return { type: "refund_status", text: confirmed ? "Возврат подтверждён." : "Статус возврата пока не подтверждён." };
  }
  return { type: "no_action", text: "Уточните, какая помощь нужна с покупкой." };
}

function caseResult(
  result: IntakeResult, knownOrder: KnownOrder | null, messages: CustomerMessage[], handoff: boolean,
): DemoResult | null {
  const identity = { id: randomUUID(), createdAt: new Date().toISOString() };
  if (result.type === "refund_request") return { ...result, ...identity };
  if (result.type !== "manual_review" && !handoff) return null;
  const collected = result.type === "clarify" ? result.facts ?? null : null;
  return {
    ...identity,
    type: "manual_handoff",
    status: "needs_review",
    reason: result.type === "manual_review" ? result.reason : "customer_requested_handoff",
    orderId: knownOrder?.order.id ?? null,
    paymentId: knownOrder?.order.paymentId ?? null,
    customerMessages: messages,
    missing: result.type === "clarify" ? result.missing : [],
    facts: collected,
  };
}

export function publicRuns(
  db: DatabaseSync, cases: readonly DemoCase[], intake: RefundIntake, accountId: string, orderNumber: string,
) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS public_demo_runs (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL,
      case_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL DEFAULT 0,
      lock_until INTEGER NOT NULL DEFAULT 0,
      state TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS public_demo_by_expiry ON public_demo_runs(expires_at);
  `);
  const removeExpired = db.prepare("DELETE FROM public_demo_runs WHERE expires_at <= ?");
  const insert = db.prepare(`
    INSERT INTO public_demo_runs (id, token_hash, case_id, expires_at, state)
    SELECT ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM public_demo_runs WHERE expires_at > ?) < 30
  `);
  const read = db.prepare(`
    SELECT case_id AS caseId, position, state FROM public_demo_runs
    WHERE id = ? AND token_hash = ? AND expires_at > ?
  `);
  const claim = db.prepare(`
    UPDATE public_demo_runs SET attempts = attempts + 1, lock_until = ?
    WHERE id = ? AND position = ? AND lock_until <= ? AND attempts < ?
  `);
  const finish = db.prepare(`
    UPDATE public_demo_runs SET position = ?, state = ?, lock_until = 0 WHERE id = ? AND lock_until = ?
  `);
  const unlock = db.prepare("UPDATE public_demo_runs SET lock_until = 0 WHERE id = ? AND lock_until = ?");

  return {
    open(caseId: string) {
      const scenario = cases.find(demo => demo.id === caseId);
      if (!scenario) return { error: "invalid_demo_case" as const };

      const now = Date.now();
      removeExpired.run(now);
      const id = randomUUID();
      const token = randomBytes(32).toString("base64url");
      const empty: RunState = { knownOrder: null, steps: [], detail: null, done: false };
      if (!insert.run(id, digest(token), caseId, now + hour, JSON.stringify(empty), now).changes) {
        return { error: "public_demo_limit" as const };
      }
      return { id, token, messages: scenario.messages };
    },
    async step(id: string, token: string, position: number) {
      const now = Date.now();
      const row = read.get(id, digest(token), now) as RunRow | undefined;
      if (!row) return { error: "demo_run_not_found" as const };
      const scenario = cases.find(demo => demo.id === row.caseId);
      if (!scenario) return { error: "demo_run_not_found" as const };
      const previous = JSON.parse(row.state) as RunState;
      if (position <= row.position) {
        return { step: previous.steps[position - 1], detail: previous.detail, done: previous.done };
      }
      if (previous.done || position !== row.position + 1 || position > scenario.messages.length) {
        return { error: "invalid_demo_step" as const };
      }

      const lock = now + 180_000;
      if (!claim.run(lock, id, row.position, now, scenario.messages.length + 2).changes) {
        return { error: "demo_step_unavailable" as const };
      }
      try {
        const message = { id: randomUUID(), text: scenario.messages[position - 1] };
        const messages = [...previous.steps.map(step => step.message), message];
        const { result, knownOrder } = await intake.process(accountId, messages, previous.knownOrder, orderNumber);
        const last = position === scenario.messages.length;
        const detail = caseResult(result, knownOrder, messages, last && scenario.handoff);
        const step = { message, reply: responseFor(result, detail) };
        const done = last || detail !== null;
        const next = { knownOrder, steps: [...previous.steps, step], detail, done };
        if (!finish.run(position, JSON.stringify(next), id, lock).changes) {
          return { error: "demo_step_unavailable" as const };
        }
        return { step, detail, done };
      } catch (error) {
        unlock.run(id, lock);
        throw error;
      }
    },
  };
}

export type PublicRuns = ReturnType<typeof publicRuns>;
