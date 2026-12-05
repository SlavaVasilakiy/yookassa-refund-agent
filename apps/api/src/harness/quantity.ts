function quantity(text: string): number | null | "ambiguous" {
  const ones: Record<string, number> = {
    нулю: 0,
    нуля: 0,
    ноль: 0,
    нуль: 0,
    один: 1,
    одна: 1,
    одно: 1,
    одну: 1,
    одному: 1,
    одним: 1,
    одной: 1,
    одних: 1,
    оба: 2,
    обе: 2,
    два: 2,
    две: 2,
    двух: 2,
    двум: 2,
    двумя: 2,
    три: 3,
    трех: 3,
    трем: 3,
    тремя: 3,
    четыре: 4,
    четырех: 4,
    четырем: 4,
    четырьмя: 4,
    пять: 5,
    пяти: 5,
    шесть: 6,
    шести: 6,
    семь: 7,
    семи: 7,
    восемь: 8,
    восьми: 8,
    девять: 9,
    девяти: 9,
    десять: 10,
    десяти: 10,
    одиннадцать: 11,
    двенадцать: 12,
    тринадцать: 13,
    четырнадцать: 14,
    пятнадцать: 15,
    шестнадцать: 16,
    семнадцать: 17,
    восемнадцать: 18,
    девятнадцать: 19,
    пятью: 5,
    шестью: 6,
    семью: 7,
    восемью: 8,
    девятью: 9,
    десятью: 10,
    одиннадцати: 11,
    двенадцати: 12,
    тринадцати: 13,
    четырнадцати: 14,
    пятнадцати: 15,
    шестнадцати: 16,
    семнадцати: 17,
    восемнадцати: 18,
    девятнадцати: 19,
    одиннадцатью: 11,
    двенадцатью: 12,
    тринадцатью: 13,
    четырнадцатью: 14,
    пятнадцатью: 15,
    шестнадцатью: 16,
    семнадцатью: 17,
    восемнадцатью: 18,
    девятнадцатью: 19,
    сто: 100,
    ста: 100,
  };
  const tens: Record<string, number> = {
    двадцать: 20,
    двадцати: 20,
    тридцать: 30,
    тридцати: 30,
    сорок: 40,
    сорока: 40,
    пятьдесят: 50,
    пятидесяти: 50,
    шестьдесят: 60,
    шестидесяти: 60,
    семьдесят: 70,
    семидесяти: 70,
    восемьдесят: 80,
    восьмидесяти: 80,
    двадцатью: 20,
    тридцатью: 30,
    пятьюдесятью: 50,
    шестьюдесятью: 60,
    семьюдесятью: 70,
    восемьюдесятью: 80,
    девяносто: 90,
    девяноста: 90,
  };
  const words = text.toLocaleLowerCase("ru-RU").replaceAll("ё", "е").match(/[а-яa-z0-9_-]+/gu) ?? [];
  const nums: number[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (
      /^(?:несколько|много|немного|пара|пару|пары|десяток|десятка|дюжина|дюжину|полдюжины)$/u.test(
        w,
      )
    )
      return "ambiguous";
    if (tens[w] !== undefined) {
      const next = ones[words[i + 1]];
      if (next !== undefined && next >= 1 && next <= 9) {
        nums.push(tens[w] + next);
        i++;
      } else nums.push(tens[w]);
    } else if (ones[w] !== undefined) nums.push(ones[w]);
    else if (
      /^(?:одн|двух|тре[хм]|четыр|пят|шест|сем|восем|восьм|девят|десят|одиннадцат|двенадцат|тринадцат|четырнадцат|пятнадцат|шестнадцат|семнадцат|восемнадцат|девятнадцат|двадцат|тридцат|сорок|пятидесят|шестидесят|семидесят|восьмидесят|девяност|сот|дюжин)[а-я]*$/u.test(
        w,
      )
    )
      return "ambiguous";
    else if (/^\d+$/u.test(w)) {
      const n = Number(w);
      if (!Number.isSafeInteger(n) || n === 0 || n > 100) return "ambiguous";
      nums.push(n);
    }
  }
  if (nums.some((n) => n === 0 || n > 100)) return "ambiguous";
  const unique = [...new Set(nums)];
  return unique.length === 0
    ? null
    : unique.length === 1
      ? unique[0]
      : "ambiguous";
}

export function refundQuantity(quote: string): number | null {
  const [selected, total, ...extra] = quote.split(/\s+из\s+/iu);
  const count = quantity(selected);
  if (typeof count !== "number" || extra.length) return null;
  if (total === undefined) return count;

  const groupSize = quantity(total);
  return typeof groupSize === "number" && count <= groupSize ? count : null;
}
