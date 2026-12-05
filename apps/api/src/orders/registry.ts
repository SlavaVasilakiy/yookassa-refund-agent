import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { hasId } from "../harness/order-id.ts";

export interface OrderLink {
  id: string;
  paymentId: string;
}

export function openOrderRegistry(path = fileURLToPath(new URL("../../../../.local/orders.sqlite", import.meta.url))) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS order_links (
      order_key TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      payment_id TEXT NOT NULL UNIQUE
    ) STRICT;
    CREATE INDEX IF NOT EXISTS order_links_account ON order_links(account_id);
  `);

  const registerLink = db.prepare(`
    INSERT INTO order_links (order_key, order_id, account_id, payment_id)
    VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING
  `);
  const verifiedLink = db.prepare(`
    SELECT 1 FROM order_links WHERE order_key = ? AND account_id = ? AND payment_id = ?
  `);
  const accountOrders = db.prepare(`
    SELECT order_id AS id, payment_id AS paymentId FROM order_links WHERE account_id = ?
  `);

  return {
    register(accountId: string, link: OrderLink) {
      const key = link.id.toUpperCase();
      registerLink.run(key, link.id, accountId, link.paymentId);
      if (!verifiedLink.get(key, accountId, link.paymentId)) {
        throw new Error("Order or payment already has a different link");
      }
    },
    resolve(accountId: string, quote: string): OrderLink | null {
      const orders = accountOrders.all(accountId) as unknown as OrderLink[];
      const matches = orders.filter(({ id }) => hasId(quote.toUpperCase(), id.toUpperCase()));
      return matches.length === 1 ? { ...matches[0] } : null;
    },
    close() {
      db.close();
    },
  };
}
