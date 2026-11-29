/**
 * Markdown-aware chunking. Bump CHUNKER_VERSION whenever the output changes,
 * so ingestion knows stored chunks are stale.
 *
 * - Every heading starts a new chunk, so a chunk never mixes two sections.
 * - Blocks (paragraphs, lists, tables) are packed whole up to `maxChars`.
 * - Only a single block longer than `maxChars` is split, at line and then
 *   word boundaries.
 * - Each chunk is prefixed with "<title> / <section>" so a chunk read on its
 *   own (by the model, or by the embedder) still says where it came from.
 *
 * No overlap between chunks: sections are short and self-contained here, and
 * overlap would duplicate canaries across chunks for no retrieval gain.
 */
export const CHUNKER_VERSION = 1;

export interface ChunkOptions {
  maxChars: number;
}

export const DEFAULT_CHUNK_OPTIONS: ChunkOptions = { maxChars: 900 };

interface Section {
  heading: string | null;
  blocks: string[];
}

const HEADING = /^(#{1,6})\s+(.*)$/;

function toSections(body: string): Section[] {
  const sections: Section[] = [{ heading: null, blocks: [] }];
  let block: string[] = [];
  const current = (): Section => sections[sections.length - 1] ?? { heading: null, blocks: [] };
  const flushBlock = (): void => {
    if (block.length > 0) current().blocks.push(block.join("\n"));
    block = [];
  };

  for (const line of body.replace(/\r\n/g, "\n").split("\n")) {
    const h = HEADING.exec(line);
    if (h) {
      flushBlock();
      sections.push({ heading: (h[2] ?? "").trim(), blocks: [] });
    } else if (line.trim() === "") {
      flushBlock();
    } else {
      block.push(line);
    }
  }
  flushBlock();
  return sections.filter((s) => s.blocks.length > 0);
}

/** Splits text longer than max at line breaks, then at spaces, then anywhere. */
function splitLong(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const parts: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const window = rest.slice(0, max + 1);
    let cut = window.lastIndexOf("\n");
    if (cut <= 0) cut = window.lastIndexOf(" ");
    if (cut <= 0) cut = max;
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

export function chunkMarkdown(title: string, body: string, opts: ChunkOptions = DEFAULT_CHUNK_OPTIONS): string[] {
  const chunks: string[] = [];
  for (const section of toSections(body)) {
    const label = section.heading && section.heading !== title ? `${title} / ${section.heading}` : title;
    const budget = Math.max(opts.maxChars - label.length - 2, 100);
    let buffer = "";
    const flush = (): void => {
      if (buffer) chunks.push(`${label}\n\n${buffer}`);
      buffer = "";
    };
    for (const block of section.blocks.flatMap((b) => splitLong(b, budget))) {
      if (buffer && buffer.length + 2 + block.length > budget) flush();
      buffer = buffer ? `${buffer}\n\n${block}` : block;
    }
    flush();
  }
  return chunks;
}
