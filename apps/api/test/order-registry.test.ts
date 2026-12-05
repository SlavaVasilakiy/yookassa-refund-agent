import assert from "node:assert/strict";
import { test } from "node:test";
import { openOrderRegistry } from "../src/orders/registry.ts";

test("scopes order lookup to the trusted account and preserves existing payment links", () => {
  const registry = openOrderRegistry(":memory:");
  try {
    const order = { id: "order-312", paymentId: "payment" };
    registry.register("owner", order);
    registry.register("owner", order);

    assert.deepEqual(registry.resolve("owner", "номер ORDER-312"), order);
    assert.equal(registry.resolve("another-account", "ORDER-312"), null);
    assert.equal(registry.resolve("owner", "ORDER-3120"), null);
    assert.throws(() => registry.register("another-account", order));
    assert.throws(() => registry.register("owner", { ...order, paymentId: "other-payment" }));
    assert.deepEqual(registry.resolve("owner", order.id), order);
  } finally {
    registry.close();
  }
});
