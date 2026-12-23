/**
 * Reads 4 digits however the voice platform writes them down: "4861", "48 61",
 * "४८६१", "four eight six one", "chaar aath chhe ek", "double four six one".
 */

/** First code point of each script's digits: Devanagari, Gurmukhi, Gujarati, Tamil. */
const SCRIPT_ZEROS = [0x0966, 0x0a66, 0x0ae6, 0x0be6];

const WORDS: Record<string, string> = Object.fromEntries(
  [
    "zero oh shunya sunya शून्य जीरो ज़ीरो",
    "one ek एक वन",
    "two do दो टू",
    "three teen tin तीन थ्री",
    "four char chaar चार फोर",
    "five panch paanch पांच पाँच फाइव",
    "six che chhe cheh chhah chah छह छः छे छ सिक्स",
    "seven saat sat सात सेवन",
    "eight aath ath आठ एट",
    "nine nau नौ नाइन",
  ].flatMap((line, digit) => line.split(" ").map((w) => [w.normalize("NFC"), String(digit)])),
);
const REPEAT: Record<string, number> = { double: 2, triple: 3, डबल: 2, ट्रिपल: 3 };

const toAsciiDigits = (s: string) =>
  s.replace(/\p{Nd}/gu, (ch) => {
    const code = ch.codePointAt(0)!;
    const zero = SCRIPT_ZEROS.find((z) => code >= z && code <= z + 9);
    return zero === undefined ? ch : String(code - zero);
  });

/** The digits in what was heard. Words count only when the written digits are not already four. */
export function readDigits(heard: string): string {
  const text = toAsciiDigits(heard.normalize("NFC"));
  const written = text.replace(/\D/g, "");
  if (written.length === 4) return written;

  let out = "";
  let repeat = 1;
  for (const token of text.toLowerCase().split(/[^\p{L}\p{M}\p{N}ः]+/u)) {
    if (token in REPEAT) {
      repeat = REPEAT[token];
      continue;
    }
    const digits = /^\d+$/.test(token) ? token : Object.hasOwn(WORDS, token) ? WORDS[token] : "";
    if (!digits) continue;
    out += digits.length === 1 ? digits.repeat(repeat) : digits;
    repeat = 1;
  }
  return out;
}

/** True when a wrong answer looks misheard: one digit off, or the right digits in another order. */
export function looksMisheard(heard: string, real: string): boolean {
  if (heard.length !== 4 || real.length !== 4 || heard === real) return false;
  const right = [...heard].filter((d, i) => d === real[i]).length;
  return right === 3 || [...heard].sort().join("") === [...real].sort().join("");
}
