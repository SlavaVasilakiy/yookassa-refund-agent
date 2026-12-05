import Fastify from "fastify";
import { registerChatRoutes, type ChatRoutes } from "./chat/routes.ts";
import { registerManagerRoutes, type ManagerRoutes } from "./refunds/manager-routes.ts";

export function createApp(manager?: ManagerRoutes, chat?: ChatRoutes) {
  const app = Fastify();

  app.get("/api/health", async () => ({ status: "ok" }));
  if (manager) registerManagerRoutes(app, manager);
  if (chat) registerChatRoutes(app, chat);

  return app;
}
