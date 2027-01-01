/** Impede que a audiência fique girando em torno da mesma fala. */

type Speech = { role?: string; content?: string | null; senderName?: string | null; isAI?: boolean | null };

function words(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(word => word.length > 3);
}

function pairs(list: string[]): Set<string> {
  return new Set(list.slice(1).map((word, i) => `${list[i]} ${word}`));
}

function overlap(a: Set<string>, b: Set<string>): number {
  const shared = Array.from(a).filter(item => b.has(item)).length;
  return shared / Math.max(1, a.size + b.size - shared);
}

/** 0 = nada em comum, 1 = mesma fala. Combina vocabulário e sequência. */
export function speechSimilarity(a: string, b: string): number {
  const wa = words(a);
  const wb = words(b);
  if (!wa.length || !wb.length) return a.trim() === b.trim() ? 1 : 0;
  return Math.max(overlap(new Set(wa), new Set(wb)), overlap(pairs(wa), pairs(wb)) * 1.5);
}

/** Fala igual ou quase igual a uma das últimas falas de IA. */
export function isRepeatedSpeech(text: string, messages: Speech[], speakerName?: string): boolean {
  return messages
    .filter(m => m.isAI && m.role !== "sistema" && m.content)
    .slice(-12)
    .some(m => {
      const limit = speakerName && m.senderName === speakerName ? 0.35 : 0.45;
      return speechSimilarity(text, String(m.content)) >= limit;
    });
}

export const NO_REPEAT_NOTE = `

=== ATENÇÃO: VOCÊ ESTÁ REPETINDO ===
Sua tentativa anterior repetiu o que já foi dito. Não refaça a mesma pergunta nem a mesma tese, nem com outras palavras.
Traga UM elemento novo: responda ao que ficou sem resposta, aponte uma prova ainda não comentada, conceda um ponto ou encerre o assunto e proponha o próximo passo. Fale em até 60 palavras.`;

/** Quem está há mais tempo sem falar; quem nunca falou vem primeiro. */
export function leastRecentSpeaker<T extends { name?: string | null }>(
  candidates: T[],
  messages: Speech[],
): T | undefined {
  const lastIndex = (p: T) => messages.map(m => m.senderName).lastIndexOf(p.name ?? "");
  return [...candidates].sort((a, b) => lastIndex(a) - lastIndex(b))[0];
}

/** Situação da audiência para o Diretor: o que já andou e o que falta. */
export function buildProgressDirective(params: {
  messages: Speech[];
  participants: Array<{ name?: string | null; role?: string | null; isUser?: boolean | null }>;
  isSTF: boolean;
  userPassed: boolean;
  nextSpeaker?: string | null;
}): string {
  const real = params.messages.filter(m => m.role !== "sistema" && m.content);
  const spoke = new Set(real.map(m => m.senderName));
  const silent = params.participants.filter(p => !p.isUser && !spoke.has(p.name ?? "")).map(p => `${p.name} (${p.role})`);
  const recent = real.slice(-6).map(m => m.senderName);
  const stuck = recent.length === 6 && new Set(recent).size <= 2;
  const userIsJudge = params.participants.some(p => p.isUser && p.role === "juiz");

  const step = params.isSTF
    ? real.length >= 16
      ? "O debate já foi longo. Se a votação ainda não foi aberta, faça o Presidente anunciar: \"Passo à votação.\""
      : "Siga o rito do Plenário descrito abaixo."
    : real.length < 6
      ? "ABERTURA: acusação e defesa apresentam suas versões."
      : real.length < 18
        ? "INSTRUÇÃO: ouça réu, vítima, testemunhas e peritos, e comente as provas. Cada um fala de um ponto ainda não tratado."
        : real.length < 28
          ? "DEBATES FINAIS: acusação e defesa fazem suas alegações finais, uma vez cada."
          : userIsJudge
            ? "CONCLUSÃO: as partes declaram que não têm mais nada a acrescentar e pedem a sentença ao juiz."
            : "CONCLUSÃO: o juiz anuncia que vai encerrar a instrução e proferir a sentença.";

  return `

============================================================
ANDAMENTO DA AUDIÊNCIA (tem prioridade sobre as regras acima)
============================================================
- Etapa: ${step}
- A próxima fala PRECISA trazer algo novo. É proibido repetir pergunta ou tese que já está no histórico, mesmo com outras palavras.
- Pergunta já respondida está encerrada. Pergunta feita duas vezes sem resposta deve ser abandonada.${silent.length ? `\n- Ainda não falaram: ${silent.join(", ")}.` : ""}${stuck ? "\n- As últimas falas ficaram entre as mesmas pessoas: dê a palavra a OUTRO participante." : ""}${params.userPassed ? "\n- O usuário já teve a palavra e preferiu não falar. NÃO use \"passar_palavra\" para ele: siga com um participante de IA." : ""}${params.nextSpeaker ? `\n- Quem fala agora, obrigatoriamente: ${params.nextSpeaker}.` : ""}`;
}
