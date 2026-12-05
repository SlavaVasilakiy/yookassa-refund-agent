import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import { createAliceAgent } from "../agent/alice.ts";
import { reviewPayment } from "../mcp/yookassa.ts";
import { prepareRefund } from "./prepare.ts";

const unique = (entries: { id: string }[]) => new Set(entries.map(entry => entry.id)).size === entries.length;
const request = z.strictObject({
  order: z.strictObject({
    id: z.string().trim().min(1),
    paymentId: z.uuid(),
    lines: z.array(z.strictObject({
      id: z.string().trim().min(1),
      title: z.string().trim().min(1),
      quantity: z.int().positive(),
      unitPriceKopecks: z.int().nonnegative(),
    })).min(1).refine(unique),
  }).nullable(),
  customerMessages: z.array(z.strictObject({
    id: z.string().trim().min(1),
    text: z.string().min(1).max(8_000),
  })).min(1).max(40).refine(unique),
});

const [filename] = process.argv.slice(2);
const { YANDEX_API_KEY: key, YANDEX_FOLDER_ID: folder, YOOKASSA_MCP_TOKEN: token } = process.env;

if (!filename || !key?.trim() || !folder?.trim() || !token?.trim()) {
  console.error("Укажите файл обращения и настройте YANDEX_API_KEY, YANDEX_FOLDER_ID, YOOKASSA_MCP_TOKEN.");
  process.exitCode = 1;
} else {
  try {
    const input = resolve(process.env.INIT_CWD ?? process.cwd(), filename);
    const context = request.parse(JSON.parse(await readFile(input, "utf8")));
    const agent = createAliceAgent(key.trim(), folder.trim());
    const result = await prepareRefund(context, agent, id => reviewPayment(token.trim(), id));
    console.info(JSON.stringify(result, null, 2));
  } catch {
    console.error("Не удалось прочитать обращение. Проверьте JSON и формат данных заказа.");
    process.exitCode = 1;
  }
}
