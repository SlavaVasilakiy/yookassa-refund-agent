import Fastify from "fastify";
import { registerManagerRoutes, type ManagerRoutes } from "./refunds/manager-routes.ts";

export function createApp(manager?: ManagerRoutes) {
  const app = Fastify();

  app.get("/api/health", async () => ({ status: "ok" }));
  if (manager) registerManagerRoutes(app, manager);

  return app;
}
