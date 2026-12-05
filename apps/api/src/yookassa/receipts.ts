import { z } from "zod";
import type { OrderLine } from "../refunds/contracts.ts";
import { trackCall } from "../usage.ts";
import { readRefundPages } from "./refund-history.ts";
import { rubles } from "./rub.ts";

const idSchema = z.uuid();
const receiptPage = z.object({
  type: z.literal("list"),
  next_cursor: z.string().min(1).optional(),
  items: z.array(z.object({
    id: z.string().min(1),
    type: z.enum(["payment", "refund"]),
    payment_id: z.string().optional(),
    status: z.enum(["pending", "succeeded", "canceled"]),
    items: z.array(z.unknown()).optional(),
  })),
});

const lines = z.array(z.object({
  description: z.string().trim().min(1),
  amount: rubles,
  quantity: z.union([
    z.int().positive(),
    z.string().regex(/^\d+(?:\.0+)?$/).transform(Number).pipe(z.int().positive()),
  ]),
})).min(1);

const paymentLink = z.object({
  id: idSchema,
  recipient: z.object({ account_id: z.string() }),
  metadata: z.object({ order_id: z.string().min(1) }),
});

const paymentDetails = paymentLink.extend({
  status: z.enum(["pending", "waiting_for_capture", "succeeded", "canceled"]),
  paid: z.boolean(),
  refundable: z.boolean(),
  amount: rubles,
  refunded_amount: rubles.optional(),
});

export function createReceiptReader(shopId: string, secret: string) {
  const authorization = `Basic ${Buffer.from(`${shopId}:${secret}`).toString("base64")}`;

  function get(path: "receipts" | "refunds" | `payments/${string}`, query?: URLSearchParams) {
    const url = new URL(`https://api.yookassa.ru/v3/${path}`);
    if (query) url.search = query.toString();
    const resource = path === "receipts" || path === "refunds" ? path : "payments";
    return trackCall(`rest:${resource}`, async () => {
      const response = await fetch(url, {
        redirect: "error",
        headers: { Authorization: authorization },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`YooKassa REST HTTP ${response.status}`);
      return await response.json() as unknown;
    });
  }

  async function readLines(paymentId: string): Promise<OrderLine[]> {
    const id = idSchema.parse(paymentId);
    let purchase: { id: string; items: unknown } | undefined;
    const cursors = new Set<string>();
    let cursor: string | undefined;

    do {
      const query = new URLSearchParams({ payment_id: id, limit: "100" });
      if (cursor) query.set("cursor", cursor);
      const page = receiptPage.parse(await get("receipts", query));
      for (const receipt of page.items) {
        if (receipt.type !== "payment" || receipt.status === "canceled") continue;
        if (receipt.payment_id !== id || receipt.status !== "succeeded" || purchase) {
          throw new Error("Unverified purchase receipt");
        }
        purchase = { id: receipt.id, items: receipt.items };
      }
      cursor = page.next_cursor;
      if (cursor && (cursors.has(cursor) || cursors.size >= 9)) {
        throw new Error("Incomplete receipt history");
      }
      if (cursor) cursors.add(cursor);
    } while (cursor);

    if (!purchase) throw new Error("Purchase receipt unavailable");
    const receiptId = purchase.id;
    return lines.parse(purchase.items).map((item, index) => ({
      id: `${receiptId}:${index + 1}`,
      title: item.description,
      quantity: item.quantity,
      unitPriceKopecks: item.amount.value,
    }));
  }

  async function linkedPayment(orderId: string, paymentId: string) {
    const id = idSchema.parse(paymentId);
    const raw = await get(`payments/${id}`);
    const payment = paymentLink.parse(raw);
    if (payment.id !== id || payment.recipient.account_id !== shopId ||
        payment.metadata.order_id.toUpperCase() !== orderId.toUpperCase()) {
      throw new Error("Payment does not match the order");
    }
    return raw;
  }

  async function verifyPaymentLink(orderId: string, paymentId: string) {
    await linkedPayment(orderId, paymentId);
  }

  async function readPayment(orderId: string, paymentId: string) {
    const payment = paymentDetails.parse(await linkedPayment(orderId, paymentId));
    return {
      id: payment.id,
      status: payment.status,
      paid: payment.paid,
      refundable: payment.refundable,
      amountKopecks: payment.amount.value,
      refundedKopecks: payment.refunded_amount?.value ?? null,
    };
  }

  async function readRefundHistory(orderId: string, paymentId: string) {
    const id = idSchema.parse(paymentId);
    await linkedPayment(orderId, id);
    return readRefundPages(id, cursor => {
      const query = new URLSearchParams({ payment_id: id, limit: "100" });
      if (cursor) query.set("cursor", cursor);
      return get("refunds", query);
    });
  }

  return { readLines, verifyPaymentLink, readPayment, readRefundHistory };
}
