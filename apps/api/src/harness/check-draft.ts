import { refundExtraction } from "../agent/contract.ts";
import type { CollectedRefundFacts, Evidence, RefundContext, RefundDraft } from "../refunds/contracts.ts";
import { hasId } from "./order-id.ts";
import { refundQuantity as readQuantity } from "./quantity.ts";

const prompts = {
  intent: "Уточните, пожалуйста, что нужно сделать с покупкой?",
  order: "Подскажите номер заказа, по которому обращаетесь.",
  product: "Какой товар вы хотите вернуть?",
  quantity: "Сколько единиц хотите вернуть?",
  reason: "По какой причине вы хотите вернуть товар?",
};

type Missing = keyof typeof prompts;

interface Clarification {
  type: "clarify";
  missing: Missing[];
  question: string;
  facts?: CollectedRefundFacts;
}

function ask(...missing: Missing[]): Clarification {
  return { type: "clarify" as const, missing, question: missing.map(field => prompts[field]).join(" ") };
}

function manualReview(reason: string) {
  return { type: "manual_review" as const, reason };
}

export function checkDraft(raw: unknown, context: RefundContext) {
  const parsed = refundExtraction.safeParse(raw);
  if (!parsed.success) return manualReview("invalid_agent_extraction");
  const { managerRequest, intent, action, order: orderQuote, reason, items } = parsed.data;
  const { order, customerMessages } = context;
  if (managerRequest) {
    const latest = customerMessages.at(-1);
    return latest?.id === managerRequest.messageId && managerRequest.quote.trim() && latest.text.includes(managerRequest.quote)
      ? manualReview("customer_requested_handoff")
      : ask("intent");
  }
  const orderEvidence = orderQuote.quote || orderQuote.messageId ? orderQuote : null;
  if (intent === "none") return { type: "no_action" as const };
  if (intent === "ambiguous") return ask("intent");

  const messages = new Map(customerMessages.map(message => [message.id, message.text]));
  function verified(evidence: Evidence | null) {
    return Boolean(evidence?.quote.trim() && messages.get(evidence.messageId)?.includes(evidence.quote));
  }

  function locateQuote(evidence: Evidence | null): Evidence | null {
    if (!evidence?.quote.trim()) return null;
    if (verified(evidence)) return evidence;

    const sources = customerMessages.filter(message => message.text.includes(evidence.quote));
    return sources.length === 1 ? { messageId: sources[0].id, quote: evidence.quote } : null;
  }

  if (!verified(action) || (orderEvidence && !verified(orderEvidence))) {
    return manualReview("unverified_quote");
  }
  if (intent === "exchange") return manualReview("exchange_request");
  if (!order) {
    if (orderEvidence) {
      return { type: "lookup_order" as const, intent, evidence: orderEvidence, action };
    }
    return ask("order");
  }
  if (orderEvidence && !hasId(orderEvidence.quote.toLowerCase(), order.id.toLowerCase())) {
    return { type: "lookup_order" as const, intent, evidence: orderEvidence, action };
  }
  if (intent === "refund_status") return { type: "refund_status" as const, action };

  const lines: RefundDraft["lines"] = [];
  const collected: CollectedRefundFacts["lines"] = [];
  const selected = new Set<string>();
  const unresolved = new Set<Missing>();
  if (items.length === 0) unresolved.add("product");

  for (const selection of items) {
    const line = order.lines.find(({ id }) => id === selection.lineId);
    const item = locateQuote(selection.item);
    if (!line || !item) {
      unresolved.add("product");
      continue;
    }
    if (selected.has(line.id)) return manualReview("duplicate_order_line");
    selected.add(line.id);

    const quantitySource = locateQuote(selection.quantitySource);
    const quantity = selection.quantity ?? (line.quantity === 1 && !selection.quantitySource ? 1 : null);
    const quotedQuantity = quantitySource ? readQuantity(quantitySource.quote) : null;
    const confirmed = selection.quantitySource
      ? quotedQuantity === quantity
      : quantity === 1 && line.quantity === 1;
    if (quantity === null || !confirmed) {
      collected.push({ lineId: line.id, title: line.title, quantity: null, item });
      unresolved.add("quantity");
      continue;
    }

    if (!Number.isSafeInteger(line.quantity) || quantity > line.quantity) {
      return manualReview("invalid_order_selection");
    }
    const amountKopecks = quantity * line.unitPriceKopecks;
    if (!Number.isSafeInteger(line.unitPriceKopecks) || line.unitPriceKopecks < 0 ||
        !Number.isSafeInteger(amountKopecks)) {
      return manualReview("invalid_line_amount");
    }
    collected.push({ lineId: line.id, title: line.title, quantity, item });
    lines.push({ lineId: line.id, title: line.title, quantity, amountKopecks, item, quantitySource });
  }

  const reasonSource = locateQuote(reason);
  const facts: CollectedRefundFacts = { orderId: order.id, lines: collected, reason: reasonSource };
  if (!reasonSource) return { ...ask(...unresolved, "reason"), facts };
  if (unresolved.size) return { ...ask(...unresolved), facts };

  const requestedKopecks = lines.reduce((sum, line) => sum + line.amountKopecks, 0);
  if (!Number.isSafeInteger(requestedKopecks) || requestedKopecks <= 0) {
    return manualReview("invalid_requested_amount");
  }
  const draft: RefundDraft = {
    orderId: order.id,
    lines,
    requestedKopecks,
    evidence: { action, order: orderEvidence, reason: reasonSource },
  };
  return { type: "draft" as const, draft };
}
