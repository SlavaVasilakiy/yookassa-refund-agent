import { z } from "zod";
import { createApp } from "./app.ts";
import { createConversations } from "./chat/conversations.ts";
import { createHandoffs } from "./refunds/handoffs.ts";
import { liveIntake } from "./refunds/live-intake.ts";
import { createRefundQueue } from "./refunds/queue.ts";
import { openLocalDatabase } from "./storage/sqlite.ts";

const port = z.coerce.number().int().min(1).max(65535).parse(process.env.PORT ?? 3001);
const secret = z.string().min(32).optional();
const managerToken = secret.parse(process.env.MANAGER_API_TOKEN?.trim() || undefined);
const storeToken = secret.parse(process.env.STORE_API_TOKEN?.trim() || undefined);
if (storeToken && storeToken === managerToken) throw new Error("Store and manager tokens must differ");

const db = managerToken || storeToken ? openLocalDatabase("refunds.sqlite") : undefined;
const queue = db ? createRefundQueue(db) : undefined;
const conversations = db ? createConversations(db) : undefined;
const handoffs = db ? createHandoffs(db) : undefined;
const credentials = z.object({ key: z.string().min(1), folder: z.string().min(1), mcpToken: z.string().min(1) });
const intake = storeToken ? liveIntake(credentials.parse({
  key: process.env.YANDEX_API_KEY?.trim(),
  folder: process.env.YANDEX_FOLDER_ID?.trim(),
  mcpToken: process.env.YOOKASSA_MCP_TOKEN?.trim(),
})) : undefined;

const app = createApp(
  managerToken && queue ? { token: managerToken, queue, handoffs } : undefined,
  storeToken && conversations && queue && intake && handoffs ? {
    storeToken, conversations, intake, queue, handoffs,
  } : undefined,
);
app.addHook("onClose", async () => {
  intake?.close();
  db?.close();
});

const address = await app.listen({ host: "127.0.0.1", port });
console.info(`API listening on ${address}`);
