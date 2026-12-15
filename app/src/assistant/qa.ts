import { norm } from "./patterns";

/** narrative/qa.json entry (PRD F9). */
export interface QaItem {
  questions: string[];
  answer: { en: string; vi?: string } | string;
  focus?: string;
  highlight?: string[];
}

const STOP = new Set(("a an the is are was were be been do does did of to in on at for with my me i you your it its this that " +
  "what how much many will would can could should please tell about there here and or if so am we our").split(" "));

const words = (t: string) => norm(t).split(" ").filter((w) => w && !STOP.has(w)).map((w) => w.replace(/s$/, ""));

export const answerText = (q: QaItem) => (typeof q.answer === "string" ? q.answer : q.answer.en);

/**
 * Best prepared answer for a question: Jaccard overlap of content words,
 * against every phrasing of every entry. Returns null below `min`.
 */
export function matchQa(text: string, items: QaItem[], min = 0.6): { item: QaItem; score: number } | null {
  const q = new Set(words(text));
  if (!q.size) return null;
  let best: { item: QaItem; score: number } | null = null;
  for (const item of items) {
    for (const phr of item.questions) {
      const p = new Set(words(phr));
      if (!p.size) continue;
      let inter = 0;
      for (const w of q) if (p.has(w)) inter++;
      const score = inter / (q.size + p.size - inter);
      if (!best || score > best.score) best = { item, score };
    }
  }
  return best && best.score >= min ? best : null;
}
