const rubles = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 2 });

export function formatRubles(kopecks: number) {
  return rubles.format(kopecks / 100);
}

export function parseRubles(value: string) {
  const match = /^(\d+)(?:[,.](\d{1,2}))?$/.exec(value.trim().replace(/\s+/g, ""));
  if (!match) return null;
  const kopecks = Number(match[1]) * 100 + Number(match[2]?.padEnd(2, "0") ?? 0);
  return Number.isSafeInteger(kopecks) ? kopecks : null;
}
