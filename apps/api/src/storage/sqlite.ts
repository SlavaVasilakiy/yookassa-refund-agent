import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

export function openLocalDatabase(filename: string, path?: string) {
  const target = path ?? fileURLToPath(new URL(`../../../../.local/${filename}`, import.meta.url));
  if (target !== ":memory:") mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  return new DatabaseSync(target, { timeout: 5000 });
}
