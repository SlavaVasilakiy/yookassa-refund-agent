import { z } from "zod";
import { createAliceAgent } from "./agent/alice.ts";
import { createApp } from "./app.ts";
import { createConversations } from "./chat/conversations.ts";
import { demoCases } from "./demo/cases.ts";
import { publicRuns } from "./demo/public-runs.ts";
import { createHandoffs } from "./refunds/handoffs.ts";
import { liveIntake } from "./refunds/live-intake.ts";
import { createRefundQueue } from "./refunds/queue.ts";
import { openLocalDatabase } from "./storage/sqlite.ts";
import { configuredReceiptReader } from "./yookassa/rest-config.ts";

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
const providerConfig = storeToken ? credentials.parse({
  key: process.env.YANDEX_API_KEY?.trim(),
  folder: process.env.YANDEX_FOLDER_ID?.trim(),
  mcpToken: process.env.YOOKASSA_MCP_TOKEN?.trim(),
}) : undefined;
const intake = providerConfig ? liveIntake({
  agent: createAliceAgent(providerConfig.key, providerConfig.folder),
  mcpToken: providerConfig.mcpToken,
}) : undefined;

const demoConfig = z.object({
  accountId: z.string().trim().min(1), orderNumber: z.string().trim().min(1), itemName: z.string().trim().min(1),
}).safeParse({
  accountId: process.env.DEMO_ACCOUNT_ID,
  orderNumber: process.env.DEMO_ORDER_NUMBER,
  itemName: process.env.DEMO_ITEM_NAME,
});
const demo = storeToken && conversations && intake && demoConfig.success
  ? { ...demoConfig.data, conversations, findOrder: intake.findOrder }
  : undefined;

async function openPublicDemo() {
  if (process.env.PUBLIC_DEMO_ENABLED !== "true" || !demo || !intake || !db) return undefined;
  try {
    const order = demo.findOrder(demo.accountId, demo.orderNumber);
    if (!order) throw new Error("Demo order is not registered");
    const payment = await configuredReceiptReader().readPayment(order.id, order.paymentId);
    if (!payment.test) throw new Error("Demo payment is outside the test shop");
    const cases = demoCases(demo.orderNumber, demo.itemName);
    return { cases, runs: publicRuns(db, cases, intake, demo.accountId, order.id) };
  } catch {
    console.error("Public demo is unavailable because the sandbox order could not be verified.");
    return undefined;
  }
}

const app = createApp(
  managerToken && queue ? { token: managerToken, queue, handoffs, demo } : undefined,
  storeToken && conversations && queue && intake && handoffs ? {
    storeToken, conversations, intake, queue, handoffs,
  } : undefined,
  await openPublicDemo(),
);
app.addHook("onClose", async () => {
  intake?.close();
  db?.close();
});

const address = await app.listen({ host: "127.0.0.1", port });
console.info(`API listening on ${address}`);
