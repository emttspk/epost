/** Whole-rupee amounts in words, English and Urdu, in the lakh/crore system used in Pakistan. Preview only (EPOST-MO-002). */
const EN_ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const EN_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const UR = ("صفر ایک دو تین چار پانچ چھ سات آٹھ نو دس گیارہ بارہ تیرہ چودہ پندرہ سولہ سترہ اٹھارہ انیس بیس اکیس بائیس تئیس چوبیس پچیس چھبیس ستائیس اٹھائیس انتیس " +
  "تیس اکتیس بتیس تینتیس چونتیس پینتیس چھتیس سینتیس اڑتیس انتالیس چالیس اکتالیس بیالیس تینتالیس چوالیس پینتالیس چھیالیس سینتالیس اڑتالیس انچاس " +
  "پچاس اکیاون باون ترپن چون پچپن چھپن ستاون اٹھاون انسٹھ ساٹھ اکسٹھ باسٹھ تریسٹھ چونسٹھ پینسٹھ چھیاسٹھ سڑسٹھ اڑسٹھ انہتر " +
  "ستر اکہتر بہتر تہتر چوہتر پچہتر چھہتر ستتر اٹھہتر اناسی اسی اکیاسی بیاسی تراسی چوراسی پچاسی چھیاسی ستاسی اٹھاسی نواسی " +
  "نوے اکانوے بانوے ترانوے چورانوے پچانوے چھیانوے ستانوے اٹھانوے ننانوے").split(" ");

const english99 = (n: number) => (n < 20 ? EN_ONES[n] : [EN_TENS[Math.floor(n / 10)], EN_ONES[n % 10]].filter(Boolean).join("-"));

function spell(n: number, under100: (n: number) => string, hundred: string, scales: ReadonlyArray<readonly [number, string]>): string {
  const parts: string[] = [];
  for (const [size, name] of scales) {
    const count = Math.floor(n / size);
    if (count) parts.push(spell(count, under100, hundred, scales), name);
    n %= size;
  }
  if (n >= 100) parts.push(under100(Math.floor(n / 100)), hundred);
  if (n % 100) parts.push(under100(n % 100));
  return parts.join(" ");
}

function checked(n: number): number {
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error("MO_WORDS_AMOUNT_INVALID");
  return n;
}

export function englishWords(amount: number): string {
  const words = spell(checked(amount), english99, "hundred", [[10_000_000, "crore"], [100_000, "lakh"], [1_000, "thousand"]]);
  return words[0].toUpperCase() + words.slice(1);
}

export function urduWords(amount: number): string {
  return spell(checked(amount), (n) => UR[n], "سو", [[10_000_000, "کروڑ"], [100_000, "لاکھ"], [1_000, "ہزار"]]);
}
