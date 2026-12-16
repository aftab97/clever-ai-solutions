// Splits markdown into small chunks for retrieval. No model involved: this step is free.
// Strategy: split by headings, then pack paragraphs up to ~targetTokens, carrying the section
// heading into each chunk so a chunk read alone still says what it's about.

export interface Chunk {
  content: string;
  tokenEstimate: number;
}

/** Rough token estimate (≈4 characters per token for English). */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

export function chunkMarkdown(markdown: string, title: string, targetTokens = 250): Chunk[] {
  const sections: { heading: string; body: string[] }[] = [];
  let current = { heading: title, body: [] as string[] };
  for (const block of markdown.replace(/\r\n/g, "\n").split(/\n{2,}/)) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    const heading = trimmed.match(/^#{1,6}\s+(.+)$/);
    if (heading && !trimmed.includes("\n")) {
      if (current.body.length) sections.push(current);
      current = { heading: `${title} › ${heading[1]!.trim()}`, body: [] };
    } else {
      current.body.push(trimmed);
    }
  }
  if (current.body.length) sections.push(current);

  const chunks: Chunk[] = [];
  for (const section of sections) {
    let buffer: string[] = [];
    const flush = () => {
      if (!buffer.length) return;
      const content = `${section.heading}\n\n${buffer.join("\n\n")}`;
      chunks.push({ content, tokenEstimate: estimateTokens(content) });
      buffer = [];
    };
    for (const para of section.body) {
      // Very long paragraphs are split on sentence boundaries.
      const pieces = estimateTokens(para) > targetTokens ? splitSentences(para, targetTokens) : [para];
      for (const piece of pieces) {
        if (estimateTokens([...buffer, piece].join("\n\n")) > targetTokens) flush();
        buffer.push(piece);
      }
    }
    flush();
  }
  return chunks;
}

function splitSentences(text: string, targetTokens: number): string[] {
  const sentences = text.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) ?? [text];
  const out: string[] = [];
  let buf = "";
  for (const s of sentences) {
    if (buf && estimateTokens(buf + s) > targetTokens) {
      out.push(buf.trim());
      buf = "";
    }
    buf += s;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}
