import { z } from "zod";
import type { RefundHistory, RefundRecord } from "../refunds/contracts.ts";
import { rubles } from "./rub.ts";

const refundPage = z.object({
  next_cursor: z.string().min(1).optional(),
  items: z.array(z.object({
    id: z.string().min(1),
    payment_id: z.string(),
    status: z.enum(["pending", "succeeded", "canceled"]),
    amount: rubles,
  })),
});

export async function readRefundPages(
  paymentId: string,
  readPage: (cursor?: string) => Promise<unknown>,
): Promise<Extract<RefundHistory, { status: "available" }>> {
  const refunds: RefundRecord[] = [];
  const seenRefunds = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | undefined;

  for (let page = 0; page < 10; page += 1) {
    const data = refundPage.parse(await readPage(cursor));
    for (const refund of data.items) {
      if (refund.payment_id !== paymentId || seenRefunds.has(refund.id)) {
        throw new Error("Refund history mismatch");
      }
      seenRefunds.add(refund.id);
      refunds.push({ id: refund.id, status: refund.status, amountKopecks: refund.amount.value });
    }
    if (!data.next_cursor) return { status: "available", refunds };
    if (seenCursors.has(data.next_cursor)) throw new Error("Repeated refund cursor");
    seenCursors.add(data.next_cursor);
    cursor = data.next_cursor;
  }
  throw new Error("Incomplete refund history");
}
