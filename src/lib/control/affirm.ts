/**
 * Independent check that the caller actually said yes, read from the call
 * transcript the voice platform passes along. It does not trust the model's
 * own claim that the customer agreed.
 */

const NEGATIVE = [
  // Not plain "na": in Hindi "kar do na" is an emphatic yes.
  /\b(no|not|nope|nahi|nahin|nai|mat|cancel|ruko|ruk jao|wait|don't|dont|not now|abhi nahi)\b/i,
  /नहीं|नही|मत|रुको|रहने दो/,
  /^\s*(na|naa|ना)\s*[.!,।]*\s*$/i, // "na" alone answers "haan ya na?"
  /नाही|नको|\bnako\b|\bnahi+\b/i, // Marathi
  /^\s*ના|નહીં|નથી/, // Gujarati
  /ਨਹੀਂ|ਨਾ\s*$/, // Punjabi
  /வேண்டாம்|இல்லை/, // Tamil
];
const AFFIRMATIVE = [
  /\b(yes|yeah|yep|yup|sure|ok|okay|confirm|confirmed|go ahead|do it|please do|correct|right)\b/i,
  /\b(haan|haa|han|ha|haanji|haan ji|ji haan|ji|bilkul|theek hai|thik hai|kar do|kardo|kar dijiye|kijiye|sahi hai)\b/i,
  /^\s*(हो|होय)(?=[\s,.!।]|$)|^\s*(ho|hoy)\b/i, // Marathi
  /^\s*હા(?=[\s,.!]|$)|કરી દો/, // Gujarati
  /ਹਾਂ|ਕਰ ਦਿਓ/, // Punjabi
  /ஆமாம்|ஆம்|சரி/, // Tamil
  /हाँ|हां|जी|बिल्कुल|ठीक है|कर दो|कर दीजिए|सही है/,
];

export type Affirmation = "yes" | "no" | "unclear";

export function classifyReply(text: string): Affirmation {
  const t = text.trim();
  if (!t) return "unclear";
  if (NEGATIVE.some((r) => r.test(t))) return "no";
  if (AFFIRMATIVE.some((r) => r.test(t))) return "yes";
  return "unclear";
}

const USER_LINE = /^\s*(user|customer|caller|human)\s*[:\-]\s*(.*)$/i;

/**
 * Finds the caller's most recent line in a "role: text" transcript.
 * Returns null when the transcript has no recognisable speaker labels,
 * in which case the check is skipped and that fact is audited.
 */
export function lastCallerUtterance(transcript: string | null | undefined): string | null {
  if (!transcript) return null;
  const lines = transcript.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = USER_LINE.exec(lines[i]);
    if (m) return m[2];
  }
  return null;
}
