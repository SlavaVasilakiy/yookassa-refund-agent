import { z } from "zod";
import { createReceiptReader } from "./receipts.ts";

export function configuredReceiptReader() {
  const shopId = z.string().regex(/^\d+$/).parse(process.env.YOOKASSA_SHOP_ID?.trim());
  const secret = z.string().min(1).parse(process.env.YOOKASSA_REST_SECRET?.trim());
  return createReceiptReader(shopId, secret);
}
