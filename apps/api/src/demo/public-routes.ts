import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { caseSummaries, type DemoCase } from "./cases.ts";
import type { PublicRuns } from "./public-runs.ts";

export interface PublicDemoRoutes {
  cases: DemoCase[];
  runs: PublicRuns;
}

const selection = z.strictObject({ caseId: z.string().min(1).max(32) });
const runId = z.strictObject({ id: z.uuid() });
const step = z.strictObject({ position: z.int().positive() });

export function registerPublicDemo(app: FastifyInstance, { cases, runs }: PublicDemoRoutes) {
  app.register(async (demo) => {
    demo.addHook("onRequest", async (_request, reply) => {
      reply.header("Cache-Control", "no-store");
    });

    demo.get("/cases", async () => ({ items: caseSummaries(cases) }));

    demo.post("/runs", { bodyLimit: 1024 }, async (request, reply) => {
      const input = selection.safeParse(request.body);
      if (!input.success) return reply.code(400).send({ error: "invalid_demo_case" });
      const result = runs.open(input.data.caseId);
      if ("error" in result) {
        return reply.code(result.error === "public_demo_limit" ? 429 : 400).send(result);
      }
      return reply.code(201).send(result);
    });

    demo.post("/runs/:id/step", { bodyLimit: 1024 }, async (request, reply) => {
      const params = runId.safeParse(request.params);
      const input = step.safeParse(request.body);
      const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? "")?.[1];
      if (!params.success || !token) return reply.code(404).send({ error: "demo_run_not_found" });
      if (!input.success) return reply.code(400).send({ error: "invalid_demo_step" });

      const result = await runs.step(params.data.id, token, input.data.position);
      if ("error" in result) return reply.code(result.error === "demo_run_not_found" ? 404 : 409).send(result);
      return result;
    });
  }, { prefix: "/api/demo" });
}
