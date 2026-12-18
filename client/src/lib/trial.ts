/**
 * Helpers de exibição para casos gerados pela IA.
 *
 * O `trial.generate` devolve `facts` como objeto (com `publicNarrative` e,
 * internamente, `objectiveTruth`). Passar esse objeto direto para o React/
 * Streamdown quebra a renderização — e, como o efeito de persistência do
 * rascunho roda depois do commit, o caso gerado parece "desaparecer".
 */

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function displayText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

/** Texto público dos fatos. Nunca devolve a verdade objetiva/oculta. */
export function publicNarrative(trial: unknown): string {
  const record = asRecord(trial);
  if (!record) return "";

  const facts = record.facts;
  if (typeof facts === "string") return facts;

  const factsRecord = asRecord(facts);
  if (!factsRecord) return "";

  const narrative = factsRecord.publicNarrative;
  return typeof narrative === "string" ? narrative : "";
}

/**
 * Identifica a última mensagem sem depender da identidade do array.
 * O polling devolve um array novo a cada poucos segundos mesmo sem mensagem
 * nova; usar só essa referência fazia a audiência rolar sozinha.
 */
export function messageScrollKey(messages: unknown): string {
  if (!Array.isArray(messages) || messages.length === 0) return "";
  const last = asRecord(messages[messages.length - 1]);
  return `${messages.length}:${displayText(last?.id)}`;
}

export function shouldAutoScrollMessages(
  previousKey: string | null,
  nextKey: string,
  stickToBottom: boolean,
): boolean {
  if (!nextKey || previousKey === nextKey) return false;
  return previousKey === null || stickToBottom;
}
