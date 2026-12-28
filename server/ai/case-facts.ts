/** Fatos que podem ir para os prompts: só a versão pública, nunca a verdade oculta. */
export function publicFacts(facts: unknown): string {
  if (typeof facts === "string") return facts;
  return String((facts as { publicNarrative?: unknown } | null | undefined)?.publicNarrative ?? "");
}

/** Datas da cronologia salva, uma por linha. */
export function timelineDates(timeline: unknown): string {
  try {
    const events = JSON.parse(String(timeline || "{}")).events;
    if (!Array.isArray(events)) return "";
    return events
      .filter(event => event?.date && event?.event)
      .map(event => `- ${event.date}: ${event.event}`)
      .join("\n");
  } catch {
    return "";
  }
}

export const LEGAL_CITATION_RULE =
  "Cite no máximo 5 artigos de lei, só os que você tem certeza de que tratam do assunto. NÃO invente número de ação, súmula ou precedente: se não tiver certeza, descreva o entendimento sem número.";

export const todayBR = () => new Date().toLocaleDateString("pt-BR");
