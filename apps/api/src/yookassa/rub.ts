import { z } from "zod";

export const rubles = z.object({
  value: z.string().regex(/^\d+\.\d{2}$/)
    .transform(value => Number(value.replace(".", "")))
    .pipe(z.int().nonnegative()),
  currency: z.literal("RUB"),
});
