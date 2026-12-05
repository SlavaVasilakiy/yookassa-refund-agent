import { refundExtraction } from "../agent/contract.ts";
import type { Evidence, RefundContext, RefundDraft } from "../refunds/contracts.ts";
import { hasId } from "./order-id.ts";
import { quantity as readQuantity } from "./quantity.ts";

const prompts = {
  intent: "Уточните, пожалуйста, что нужно сделать с покупкой?",
  order: "Подскажите номер заказа, по которому обращаетесь.",
  product: "Какой товар вы хотите вернуть?",
  quantity: "Сколько единиц хотите вернуть?",
  reason: "По какой причине вы хотите вернуть товар?",
};

type Missing = keyof typeof prompts;

function ask(...missing: Missing[]) {
  return { type: "clarify" as const, missing, question: missing.map(field => prompts[field]).join(" ") };
}

function manualReview(reason: string) {
  return { type: "manual_review" as const, reason };
}

export function checkDraft(raw: unknown, context: RefundContext) {
  const parsed = refundExtraction.safeParse(raw);
  if (!parsed.success) return manualReview("invalid_agent_extraction");
  const { intent, action, order: orderEvidence, reason, items } = parsed.data;
  if (intent === "none") return { type: "no_action" as const };
  if (intent === "ambiguous") return ask("intent");

  const { order, customerMessages } = context;
  const messages = new Map(customerMessages.map(message => [message.id, message.text]));
  function verified(evidence: Evidence | null): evidence is Evidence {
    return Boolean(evidence?.quote.trim() && messages.get(evidence.messageId)?.includes(evidence.quote));
  }

  const supportingQuotes = [orderEvidence, reason, ...items.flatMap(({ item, quantitySource }) => [item, quantitySource])];
  if (!verified(action) || supportingQuotes.some(evidence => evidence && !verified(evidence))) {
    return manualReview("unverified_quote");
  }
  if (intent === "exchange") return manualReview("exchange_request");
  if (!order) {
    if (orderEvidence) return manualReview("order_not_verified");
    return ask("order");
  }
  if (orderEvidence && !hasId(orderEvidence.quote.toLowerCase(), order.id.toLowerCase())) {
    return manualReview("different_order_reference");
  }
  if (intent === "refund_status") return { type: "refund_status" as const, action };

  const lines: RefundDraft["lines"] = [];
  const selected = new Set<string>();
  const unresolved = new Set<Missing>();
  if (items.length === 0) unresolved.add("product");

  for (const selection of items) {
    const line = order.lines.find(({ id }) => id === selection.lineId);
    if (!line || !verified(selection.item)) {
      unresolved.add("product");
      continue;
    }
    if (selected.has(line.id)) return manualReview("duplicate_order_line");
    selected.add(line.id);

    const { quantitySource } = selection;
    const quantity = selection.quantity ?? (line.quantity === 1 && !quantitySource ? 1 : null);
    if (quantity === null ||
        (quantitySource ? readQuantity(quantitySource.quote) !== quantity : quantity !== 1 || line.quantity !== 1)) {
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
    lines.push({ lineId: line.id, title: line.title, quantity, amountKopecks, item: selection.item, quantitySource });
  }

  if (!verified(reason)) {
    if (unresolved.size) return ask(...unresolved, "reason");
    return ask("reason");
  }
  if (unresolved.size) return ask(...unresolved);

  const requestedKopecks = lines.reduce((sum, line) => sum + line.amountKopecks, 0);
  if (!Number.isSafeInteger(requestedKopecks) || requestedKopecks <= 0) {
    return manualReview("invalid_requested_amount");
  }
  const draft: RefundDraft = {
    orderId: order.id,
    lines,
    requestedKopecks,
    evidence: { action, order: orderEvidence, reason },
  };
  return { type: "draft" as const, draft };
}
