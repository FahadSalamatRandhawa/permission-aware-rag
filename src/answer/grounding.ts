import { REFUSAL } from "./prompt.js";

export type Grounding =
  /** The answer cites at least one chunk that was in the context. */
  | "cited"
  /** Nothing was retrieved, so the model was not called. */
  | "no_context"
  /** The model returned the refusal sentence. */
  | "model_refused"
  /** The model answered without citing anything it was given; replaced by the refusal. */
  | "uncited_answer";

export interface GroundedAnswer {
  answer: string;
  /** Chunk ids cited in the answer, each guaranteed to be one the model was given. */
  citedChunkIds: string[];
  grounding: Grounding;
}

const CITATION = /\[([a-z]+-\d{3}#\d+)\]/g;
const normalize = (s: string): string =>
  s.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();

/**
 * Enforces the grounding rules on the model's output instead of trusting the
 * prompt alone:
 * - an answer containing the refusal sentence becomes exactly the refusal;
 * - citations of ids that were not in the context are stripped;
 * - an answer left with no valid citation is replaced by the refusal.
 */
export function enforceGrounding(modelText: string, contextChunkIds: readonly string[]): GroundedAnswer {
  if (normalize(modelText).includes(normalize(REFUSAL))) {
    return { answer: REFUSAL, citedChunkIds: [], grounding: "model_refused" };
  }
  const allowed = new Set(contextChunkIds);
  const cited: string[] = [];
  const answer = modelText
    .replace(CITATION, (whole, id: string) => {
      if (!allowed.has(id)) return "";
      if (!cited.includes(id)) cited.push(id);
      return whole;
    })
    .replace(/ +([.,;:])/g, "$1")
    .trim();

  if (cited.length === 0) return { answer: REFUSAL, citedChunkIds: [], grounding: "uncited_answer" };
  return { answer, citedChunkIds: cited, grounding: "cited" };
}
