import { z } from "zod";
import { configuredReceiptReader } from "../yookassa/rest-config.ts";
import { openOrderRegistry } from "./registry.ts";

const parameters = z.tuple([
  z.string().trim().min(1).max(128),
  z.string().trim().regex(/^[\p{L}\p{N}][\p{L}\p{N}_-]{0,63}$/u),
  z.uuid(),
]).safeParse(process.argv.slice(2));

if (!parameters.success) {
  console.error("Укажите ID аккаунта, номер заказа и UUID платежа.");
  process.exitCode = 1;
} else {
  const [accountId, orderId, paymentId] = parameters.data;
  try {
    const receipts = configuredReceiptReader();
    await receipts.verifyPaymentLink(orderId, paymentId);
    const registry = openOrderRegistry();
    try {
      registry.register(accountId, { id: orderId, paymentId });
    } finally {
      registry.close();
    }
    console.info("Связь заказа с платежом проверена и сохранена.");
  } catch {
    console.error("Не удалось связать заказ. Проверьте настройки REST, номер заказа в metadata.order_id и существующую связь.");
    process.exitCode = 1;
  }
}
