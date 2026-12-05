import { z } from "zod";
import { createApp } from "./app.ts";
import { openRefundQueue } from "./refunds/queue.ts";

const port = z.coerce.number().int().min(1).max(65535).parse(process.env.PORT ?? 3001);
const rawToken = process.env.MANAGER_API_TOKEN?.trim();
const manager = rawToken ? {
  token: z.string().min(32).parse(rawToken),
  queue: openRefundQueue(),
} : undefined;
const app = createApp(manager);
if (manager) app.addHook("onClose", async () => { manager.queue.close(); });
const address = await app.listen({ host: "127.0.0.1", port });

console.info(`API listening on ${address}`);
