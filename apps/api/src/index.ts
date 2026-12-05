import { z } from "zod";
import { createApp } from "./app.ts";

const port = z.coerce.number().int().min(1).max(65535).parse(process.env.PORT ?? 3001);
const app = createApp();
const address = await app.listen({ host: "127.0.0.1", port });

console.info(`API listening on ${address}`);
