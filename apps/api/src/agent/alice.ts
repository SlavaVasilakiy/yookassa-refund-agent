import { z } from "zod";
import { refundExtraction } from "./contract.ts";
import type { RefundAgent } from "./contract.ts";
import { refundPrompt } from "./refund-prompt.ts";

const endpoint = "https://ai.api.cloud.yandex.net/v1/chat/completions";
const schema = z.toJSONSchema(refundExtraction, { target: "draft-7" });

const completion = z.object({
  choices: z.array(z.object({
    finish_reason: z.literal("stop"),
    message: z.object({
      content: z.string(),
      refusal: z.string().nullish(),
    }),
  })).min(1),
});

export function createAliceAgent(apiKey: string, folderId: string): RefundAgent {
  return {
    async extract({ order, customerMessages, agentReplies, refundOffer, activeRefund }) {
      const orderContext = order ? {
        id: order.id,
        lines: order.lines.map(({ id, title, quantity }) => ({ id, title, quantity })),
      } : null;

      const response = await fetch(endpoint, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
        headers: {
          Authorization: `Api-Key ${apiKey}`,
          "OpenAI-Project": folderId,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: `gpt://${folderId}/aliceai-llm-flash`,
          store: false,
          temperature: 0,
          max_tokens: 1500,
          response_format: {
            type: "json_schema",
            json_schema: { name: "refund_intake", strict: true, schema },
          },
          messages: [
            { role: "system", content: refundPrompt },
            { role: "user", content: JSON.stringify({
              latestMessage: customerMessages.at(-1) ?? null,
              previousMessages: customerMessages.slice(0, -1),
              agentReplies,
              refundOffer,
              activeRefund,
              order: orderContext,
            }) },
          ],
        }),
      });
      if (!response.ok) throw new Error(`Alice API HTTP ${response.status}`);

      const parsed = completion.safeParse(await response.json());
      if (!parsed.success || parsed.data.choices[0].message.refusal) {
        throw new Error("Alice returned an incomplete extraction");
      }
      return JSON.parse(parsed.data.choices[0].message.content) as unknown;
    },
  };
}
