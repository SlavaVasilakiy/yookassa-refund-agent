import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import { createAliceAgent } from "../agent/alice.ts";
import { liveIntake } from "./live-intake.ts";
import { openRefundQueue, SubmissionConflict } from "./queue.ts";

const request = z.strictObject({
  customerMessages: z.array(z.strictObject({
    id: z.string().trim().min(1),
    text: z.string().min(1).max(8_000),
  })).min(1).max(40).refine(messages => new Set(messages.map(({ id }) => id)).size === messages.length),
});

const [filename, rawAccountId, ...flags] = process.argv.slice(2);
const accountId = rawAccountId?.trim();
const submitOption = z.tuple([z.literal("--submit"), z.uuid()]).safeParse(flags);
const sourceKey = submitOption.data?.[1];
const { YANDEX_API_KEY: key, YANDEX_FOLDER_ID: folder, YOOKASSA_MCP_TOKEN: token } = process.env;

if (!filename || !accountId || !key?.trim() || !folder?.trim() || !token?.trim() ||
    (flags.length > 0 && !submitOption.success)) {
  console.error("Укажите файл переписки, ID проверенного аккаунта и при необходимости --submit с UUID обращения.");
  console.error("Для подготовки заявки нужны настройки провайдера модели и MCP ЮKassa.");
  process.exitCode = 1;
} else {
  try {
    const input = resolve(process.env.INIT_CWD ?? process.cwd(), filename);
    const { customerMessages } = request.parse(JSON.parse(await readFile(input, "utf8")));
    const submission = sourceKey ? {
      accountId,
      key: sourceKey,
      sourceHash: createHash("sha256").update(JSON.stringify(customerMessages)).digest("hex"),
    } : null;
    const queue = submission ? openRefundQueue() : null;

    try {
      const existing = queue && submission ? queue.findSubmission(submission) : null;
      if (existing) {
        console.info(JSON.stringify(existing, null, 2));
      } else {
        const intake = liveIntake({ agent: createAliceAgent(key.trim(), folder.trim()), mcpToken: token.trim() });
        try {
          const { result } = await intake.process(accountId, customerMessages, null);
          const output = queue && submission && result.type === "refund_request"
            ? queue.enqueue(submission, result)
            : result;
          console.info(JSON.stringify(output, null, 2));
        } finally {
          intake.close();
        }
      }
    } finally {
      queue?.close();
    }
  } catch (error) {
    if (error instanceof SubmissionConflict) {
      console.error("Этот UUID уже связан с сохранённой версией обращения.");
    } else {
      console.error("Не удалось обработать обращение. Проверьте JSON с перепиской и доступ к локальным данным.");
    }
    process.exitCode = 1;
  }
}
