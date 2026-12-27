const digits: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9
};
const units: Record<string, number> = {
  十: 10,
  百: 100,
  千: 1_000,
  万: 10_000,
  亿: 100_000_000
};

export function parseChapterNumber(value: string): number | null {
  if (!value) return null;
  if (/^\d+$/u.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  if ([...value].every((character) => character in digits)) {
    const joined = [...value].map((character) => digits[character]).join("");
    const parsed = Number(joined);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  let total = 0;
  let section = 0;
  let number = 0;
  for (const character of value) {
    if (character in digits) {
      number = digits[character]!;
      continue;
    }
    const unit = units[character];
    if (!unit) return null;
    if (unit === 10_000 || unit === 100_000_000) {
      section = (section + number) * unit;
      total += section;
      section = 0;
      number = 0;
    } else {
      section += (number || 1) * unit;
      number = 0;
    }
  }
  const parsed = total + section + number;
  return Number.isSafeInteger(parsed) ? parsed : null;
}
