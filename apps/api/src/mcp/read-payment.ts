import { z } from "zod";
import { getPayment } from "./yookassa.ts";

const id = z.uuid().safeParse(process.argv[2]);
const token = process.env.YOOKASSA_MCP_TOKEN?.trim();

if (!id.success || !token) {
  console.error("Укажите YOOKASSA_MCP_TOKEN в окружении и передайте UUID платежа.");
  process.exitCode = 1;
} else {
  try {
    const payment = await getPayment(token, id.data);
    console.info(JSON.stringify(payment, null, 2));
  } catch {
    console.error("Не удалось прочитать платёж через MCP ЮKassa.");
    process.exitCode = 1;
  }
}
