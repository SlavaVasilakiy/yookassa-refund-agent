import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { RefundQueue } from "./queue.ts";

export interface ManagerRoutes {
  token: string;
  queue: RefundQueue;
}

const filters = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});
const requestId = z.strictObject({ id: z.uuid() });
const hash = (value: string) => createHash("sha256").update(value).digest();

export function registerManagerRoutes(app: FastifyInstance, { queue, token }: ManagerRoutes) {
  const expectedAuthorization = hash(`Bearer ${token}`);

  app.register(async (manager) => {
    manager.addHook("onRequest", async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      const authorization = request.headers.authorization;
      if (!authorization || !timingSafeEqual(hash(authorization), expectedAuthorization)) {
        return reply.header("WWW-Authenticate", 'Bearer realm="refunds"')
          .code(401).send({ error: "manager_access_required" });
      }
    });

    manager.get("/refund-requests", async (request, reply) => {
      const query = filters.safeParse(request.query);
      if (!query.success) return reply.code(400).send({ error: "invalid_pagination" });

      const { limit, offset } = query.data;
      const rows = queue.list(limit + 1, offset);
      return {
        items: rows.slice(0, limit),
        nextOffset: rows.length > limit ? offset + limit : null,
      };
    });

    manager.get("/refund-requests/:id", async (request, reply) => {
      const params = requestId.safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "invalid_request_id" });

      const item = queue.get(params.data.id);
      if (!item) return reply.code(404).send({ error: "refund_request_not_found" });
      return item;
    });
  }, { prefix: "/api/manager" });

  app.addHook("onClose", async () => { queue.close(); });
}
