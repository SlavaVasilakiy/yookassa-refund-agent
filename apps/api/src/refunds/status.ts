import type { RefundRecord } from "./contracts.ts";

const money = new Intl.NumberFormat("ru-RU", {
  style: "currency", currency: "RUB", minimumFractionDigits: 0, maximumFractionDigits: 2,
});

const statusLabels = [
  ["succeeded", "Выполнено"],
  ["pending", "В обработке"],
  ["canceled", "Отменено"],
] as const satisfies ReadonlyArray<readonly [RefundRecord["status"], string]>;

export function describeRefundStatus(orderId: string, refunds: readonly RefundRecord[]) {
  if (!refunds.length) return `По заказу ${orderId} в ЮKassa пока нет возвратов.`;

  const totals = new Map<RefundRecord["status"], number>();
  for (const { status, amountKopecks } of refunds) {
    totals.set(status, (totals.get(status) ?? 0) + amountKopecks);
  }
  const summary = statusLabels.flatMap(([status, label]) => {
    const amount = totals.get(status);
    if (amount === undefined) return [];
    return Number.isSafeInteger(amount) ? [`${label}: ${money.format(amount / 100)}.`] : [`${label}.`];
  });
  if (totals.has("succeeded") || totals.has("pending")) summary.push("Точная дата зачисления не указана.");
  return [`Возвраты по заказу ${orderId} в ЮKassa.`, ...summary].join(" ");
}
