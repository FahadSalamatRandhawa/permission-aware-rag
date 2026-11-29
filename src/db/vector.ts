/** pgvector's text input format, bound as a parameter and cast with ::vector. */
export function toVectorLiteral(v: readonly number[]): string {
  if (!v.every(Number.isFinite)) throw new Error("Vector contains a non-finite value");
  return `[${v.join(",")}]`;
}
