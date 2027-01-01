/**
 * Formatação única do histórico enviado aos modelos.
 *
 * No STF, dez ministros de IA e o usuário têm a mesma `role`. Formatar o
 * histórico apenas como `**ministro**: ...` fazia o modelo atribuir ao usuário
 * falas de outros ministros. Aqui a origem é explícita: nome real, se é IA ou
 * fala real do usuário e a role processual.
 */

/** Autor das mensagens de sistema que fazem parte do processo e a IA precisa ler. */
export const CASE_RECORD = "Registro dos autos";

export const isCaseRecord = (message: any) => message?.role === "sistema" && message?.senderName === CASE_RECORD;

export function formatMessageForAI(message: any, index?: number): string {
  const role = String(message?.role ?? "participante").trim() || "participante";
  const content = String(message?.content ?? "").trim();
  const senderName = String(message?.senderName ?? "").trim();
  const isAI = message?.isAI === true;
  if (isCaseRecord(message)) return `${typeof index === "number" ? `${index}. ` : ""}**${CASE_RECORD}**: ${content}`;

  const origin = isAI
    ? senderName
      ? `${senderName} (IA — personagem ${role})`
      : `IA (${role})`
    : senderName
      ? `${senderName} (USUÁRIO — fala real, ${role})`
      : `USUÁRIO (${role})`;

  const prefix = typeof index === "number" ? `${index}. ` : "";
  return `${prefix}**${origin}**: ${content}`;
}

export function formatHistoryForAI(messages: any[], limit?: number): string {
  const relevant = (Array.isArray(messages) ? messages : [])
    .filter(
      (message: any) =>
        message &&
        (message.role !== "sistema" || isCaseRecord(message)) &&
        String(message.content ?? "").trim().length > 0,
    )
    .slice(typeof limit === "number" ? -limit : undefined);

  if (relevant.length === 0) return "Nenhuma fala anterior relevante.";

  return relevant
    .map((message: any, index: number) => formatMessageForAI(message, index + 1))
    .join("\n\n");
}

/** Regra curta: só impede atribuição inventada, sem virar texto técnico na fala. */
export const ATTRIBUTION_RULE = `
=== QUEM DISSE O QUÊ ===
- Cada fala do histórico identifica quem a proferiu. Trate isso como verdade.
- Só atribua ao usuário o que aparece em fala marcada como "(USUÁRIO — fala real)".
- Não transforme fala de personagem de IA, inferência do sistema ou voto inferido em afirmação do usuário.
- Antes de escrever "você disse", "o senhor afirmou" ou equivalente, confira se é citação real. Se não for, não use a expressão: formule sua própria argumentação.
- Fatos do processo não são falas: comente o caso à vontade, mas não invente o que o usuário teria dito.
`.trim();

/** Continuidade sem coreografia: a memória serve o debate, não o engessa. */
export const DEBATE_MEMORY_RULE = `
=== CONTINUIDADE DO DEBATE ===
- Use o histórico para dar continuidade: retome ponto não respondido e construa sobre o que já foi dito.
- Evite repetir a mesma tese ou pergunta sem acrescentar algo novo; se o ponto foi esclarecido, siga em frente.
- Reaja ao momento atual com a personalidade do seu personagem. Não transforme a fala em relatório do processo nem em lista de regras.
`.trim();

/** A tela é um celular e o usuário pode não ser da área jurídica. */
export const SPEECH_STYLE_RULE = `
=== TAMANHO E CLAREZA ===
- Fale em até 100 palavras, em 1 ou 2 parágrafos curtos, sem Markdown. Votos fundamentados podem chegar a 180 palavras.
- Responda à pergunta logo na primeira frase. Se ela puder ser respondida com "sim" ou "não", comece assim e explique.
- Se pedirem palavras simples, explique como a alguém leigo, com um exemplo concreto em reais ou do dia a dia, sem artigos de lei e sem jargão.
- Faça no máximo uma pergunta, a uma única pessoa. Não peça a alguém que defenda a tese contrária à dele.
- Trate cada pessoa pelo cargo da lista e no gênero do nome dela.
- Cite artigo de lei só quando tiver certeza do que ele diz, e nunca invente precedente nem número de processo.
`.trim();

/** Regras completas injetadas junto de qualquer histórico enviado ao modelo. */
export const HISTORY_RULES = `${ATTRIBUTION_RULE}\n\n${DEBATE_MEMORY_RULE}\n\n${SPEECH_STYLE_RULE}`;
