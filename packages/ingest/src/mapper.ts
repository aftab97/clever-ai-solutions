// Maps a page to the data-checklist item it covers (e.g. "Fees and deposits").
// v1 is keyword scoring against each item's label and hint. It plugs into the pipeline's `map` stage;
// an LLM classifier can replace it later without changing the pipeline.
import type { ChecklistItem } from "@cas/shared";

const STOPWORDS = new Set(
  "about after also and any are each for from how including into its more not one or our the their them they this what when where which who with your each".split(" "),
);

const words = (text: string) => (text.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !STOPWORDS.has(w));

export interface MapResult {
  topic: string | null;
  label?: string;
  score: number;
  runnerUp?: string;
}

export function mapToChecklist(title: string, content: string, items: ChecklistItem[]): MapResult {
  const candidates = items.filter((i) => i.kind === "knowledge");
  const titleWords = new Set(words(title));
  const bodyCounts = new Map<string, number>();
  for (const w of words(content.slice(0, 6000))) bodyCounts.set(w, (bodyCounts.get(w) ?? 0) + 1);

  const scored = candidates
    .map((item) => {
      const keywords = [...new Set(words(`${item.label} ${item.key.replace(/_/g, " ")} ${item.hint}`))];
      let score = 0;
      for (const k of keywords) {
        if (titleWords.has(k)) score += 3;
        score += Math.min(bodyCounts.get(k) ?? 0, 4) * 0.5;
      }
      return { item, score: score / Math.sqrt(keywords.length || 1) };
    })
    .sort((a, b) => b.score - a.score);

  const best = scored[0];
  if (!best || best.score < 1) return { topic: null, score: best?.score ?? 0 };
  return { topic: best.item.key, label: best.item.label, score: Math.round(best.score * 100) / 100, runnerUp: scored[1]?.item.key };
}
