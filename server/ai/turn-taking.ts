/** Quem deve falar a seguir, a partir do que foi dito. */

const REQUEST_PATTERN =
  /\?|\b(?:peço|solicito|pergunto|questiono|indago|chamo|convoco|gostaria\s+(?:de\s+ouvir|que)|passo\s+a\s+palavra)(?=[\s,:])/i;

/**
 * Só as frases que pedem algo. "Senhor Bruno, a lei... Poderia o promotor
 * esclarecer?" é uma pergunta ao promotor, embora comece falando com Bruno.
 */
export function requestPart(text: string): string {
  return (text.match(/[^.!?\n]+[.!?]?/g) ?? [])
    .filter(sentence => REQUEST_PATTERN.test(sentence))
    .join(" ")
    .trim();
}

/** "Explique melhor", "não entendi": quem falou por último é quem responde. */
export function asksForClarification(text: string): boolean {
  return /\b(?:poderia|pode|consegue|queira)\s+(?:me\s+)?(?:detalhar|explicar|esclarecer|repetir|resumir|simplificar)|\bnão\s+(?:entendi|compreendi)|\bcomo\s+assim\b|palavras\s+(?:mais\s+)?simples|explique\s+melhor/i.test(text);
}

/** Pedido para ouvir quem propôs a ação no STF. */
export function asksForPlaintiff(text: string): boolean {
  return /\b(?:quem|aquele\s+que|aquela\s+que)\s+(?:colocou|propôs|ajuizou|entrou|moveu|trouxe|pediu)|\bautora?\s+da\s+ação|\brequerente\b|\bimpetrante\b/i.test(text);
}

/** "AGU" como palavra: "aguardo" não é a Advocacia-Geral da União. */
export function mentionsAGU(text: string): boolean {
  return /\bagu\b|advocacia[-‑\s]geral|advogad[oa][-‑\s]geral/i.test(text);
}
