import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import { createAliceAgent } from "../agent/alice.ts";
import { reviewPayment } from "../mcp/yookassa.ts";
import { openOrderRegistry } from "../orders/registry.ts";
import { configuredReceiptReader } from "../yookassa/rest-config.ts";
import { prepareRefund } from "./prepare.ts";

const request = z.strictObject({
  customerMessages: z.array(z.strictObject({
    id: z.string().trim().min(1),
    text: z.string().min(1).max(8_000),
  })).min(1).max(40).refine(messages => new Set(messages.map(({ id }) => id)).size === messages.length),
});

const [filename, accountId] = process.argv.slice(2);
const { YANDEX_API_KEY: key, YANDEX_FOLDER_ID: folder, YOOKASSA_MCP_TOKEN: token } = process.env;

if (!filename || !accountId?.trim() || !key?.trim() || !folder?.trim() || !token?.trim()) {
  console.error("Укажите путь к переписке, ID проверенного аккаунта и настройте ключи Alice Flash и ЮKassa.");
  process.exitCode = 1;
} else {
  try {
    const input = resolve(process.env.INIT_CWD ?? process.cwd(), filename);
    const { customerMessages } = request.parse(JSON.parse(await readFile(input, "utf8")));
    const agent = createAliceAgent(key.trim(), folder.trim());
    const registry = openOrderRegistry();
    try {
      const result = await prepareRefund(
        { order: null, customerMessages },
        agent,
        id => reviewPayment(token.trim(), id),
        async (reference, withItems) => {
          const link = registry.resolve(accountId.trim(), reference);
          if (!link) return null;

          const lines = withItems ? await configuredReceiptReader().readLines(link.paymentId) : [];
          return { ...link, lines };
        },
      );
      console.info(JSON.stringify(result, null, 2));
    } finally {
      registry.close();
    }
  } catch {
    console.error("Не удалось обработать обращение. Проверьте JSON с перепиской и доступ к локальному реестру.");
    process.exitCode = 1;
  }
}
