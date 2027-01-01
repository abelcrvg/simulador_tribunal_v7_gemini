import * as db from "../db";
import { invokeLLM } from "../_core/llm";
import { createBroadcastMessage } from "../broadcast";
import { sideOfRole } from "./appellate";
import { publicFacts } from "./case-facts";
import { CASE_RECORD, formatHistoryForAI } from "./history-format";
import { withMemory } from "./memory";
import { PORTUGUESE_ONLY_INSTRUCTION, sanitizeAIResponse } from "./speech-sanitizer";

/** Dois em cada três julgamentos ganham um fato novo, no meio da instrução. */
export function surpriseDue(session: any, speeches: number): boolean {
  const id = Number(session.id);
  return !session.surpresa && id % 3 !== 0 && speeches >= 8 + (id % 4) && speeches <= 16;
}

export async function askJSON(name: string, prompt: string, properties: Record<string, unknown>, maxTokens = 1500): Promise<any> {
  const response = await invokeLLM({
    messages: [
      { role: "system", content: `Você escreve cenas de audiências judiciais brasileiras. ${PORTUGUESE_ONLY_INSTRUCTION} Responda estritamente em JSON.` },
      { role: "user", content: prompt },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name, strict: true,
        schema: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
      },
    },
    maxTokens,
  });
  const data = JSON.parse(String(response.choices[0]?.message?.content ?? ""));
  if (!data || Object.keys(properties).some(key => data[key] === undefined)) throw new Error("A IA devolveu uma resposta incompleta. Tente de novo.");
  return data;
}

export function caseBrief(trial: any, people: any[], history: string): string {
  return `=== CASO ===
${trial.title}
${trial.description}
Fatos: ${publicFacts(trial.facts)}
Base legal: ${trial.legalBasis}

=== PRESENTES ===
${people.map(p => `- ${p.name} (${p.role})${p.isUser ? " — USUÁRIO, nunca fale por essa pessoa" : ""}`).join("\n")}

=== AUDIÊNCIA ATÉ AQUI ===
${history}`;
}

/** Advogado ou promotor de IA que fala por um lado. */
export function lawyerOf(people: any[], side: "defesa" | "acusacao"): any {
  const own = people.filter(p => !p.isUser && sideOfRole(p.role) === side && !["reu", "vitima"].includes(p.role));
  return own.find(p => ["promotor", "advogado_defesa"].includes(p.role)) ?? own[0] ?? null;
}

export async function openSurprise(session: any, trial: any, people: any[], messages: any[]) {
  const userSide = sideOfRole(session.userRole);
  const side = userSide ? (userSide === "defesa" ? "acusacao" : "defesa") : Number(session.id) % 2 ? "defesa" : "acusacao";
  const asker = lawyerOf(people, side);
  const other = lawyerOf(people, side === "defesa" ? "acusacao" : "defesa");
  const witness = people.find(p => !p.isUser && p.role === "testemunha");
  const changes = Boolean(witness) && Number(session.id) % 4 > 1;
  if (!asker) return null;

  let event: any;
  try {
    event = await askJSON("surpresa_audiencia", `${caseBrief(trial, people, formatHistoryForAI(withMemory(session, messages), 14))}

=== TAREFA ===
Crie uma reviravolta plausível: ${changes
    ? `a testemunha ${witness.name} pede para corrigir o depoimento e conta uma versão diferente em um ponto importante.`
    : "surge uma prova que ninguém conhecia (mensagem, vídeo, recibo, laudo ou outra testemunha)."}
Ela favorece o lado de ${asker.name}, mas não resolve o caso sozinha e pode ser contestada. Não contradiga provas já confirmadas.
- "titulo": até 8 palavras.
- "descricao": o que é e o que mostra, até 50 palavras.
- "falaPedido": ${asker.name} pede ao juiz que aceite, até 60 palavras.
- "falaContraria": ${other ? `${other.name} contesta` : "deixe vazio"}, até 60 palavras.`, {
      titulo: { type: "string" }, descricao: { type: "string" }, falaPedido: { type: "string" }, falaContraria: { type: "string" },
    });
  } catch (error) {
    // A audiência não pode parar por causa de um extra.
    console.warn("[surpresa] Não gerada:", error instanceof Error ? error.message : error);
    await db.updateSession(session.id, { surpresa: { status: "falhou" } });
    return null;
  }

  await db.updateSession(session.id, {
    surpresa: { status: "pendente", tipo: changes ? "testemunha" : "prova", titulo: String(event.titulo), descricao: String(event.descricao) },
  });
  await createBroadcastMessage({
    sessionId: session.id, role: "sistema", senderName: CASE_RECORD, isAI: true,
    content: `⚡ **FATO NOVO: ${event.titulo}**\n\n${event.descricao}\n\nAinda não faz parte do processo: o juiz vai decidir se aceita.`,
  });
  const say = (person: any, text: string) => createBroadcastMessage({
    sessionId: session.id, role: person.role, senderName: person.name, isAI: true,
    content: sanitizeAIResponse(text, session.userRole, people.find(p => p.isUser)?.name || "Usuário"),
  });
  await say(asker, String(event.falaPedido));
  if (other && String(event.falaContraria).trim()) await say(other, String(event.falaContraria));
  return {
    role: asker.role as string,
    content: String(event.falaPedido),
    notice: session.userRole === "juiz"
      ? "Surgiu um fato novo. Aceite ou recuse nos botões acima do campo de mensagem."
      : "Surgiu um fato novo. Reaja antes que o juiz decida, ou toque em Continuar.",
  };
}

/** Aplica a decisão. O fato aceito entra na lista de provas do caso. */
export async function settleSurprise(session: any, admitir: boolean) {
  const event = session.surpresa;
  if (event?.status !== "pendente") throw new Error("Não há fato novo aguardando decisão.");
  await db.updateSession(session.id, { surpresa: { ...event, status: admitir ? "admitida" : "negada" } });
  if (admitir) {
    await db.createEvidence({
      trialId: session.trialId, type: event.tipo === "testemunha" ? "testemunhal" : "documental",
      title: event.titulo, description: event.descricao, origem: "Apresentada durante a audiência",
    } as any);
  }
  await createBroadcastMessage({
    sessionId: session.id, role: "sistema", senderName: CASE_RECORD, isAI: true,
    content: admitir
      ? `✅ **Fato novo aceito: ${event.titulo}.** Passa a valer como prova no processo.`
      : `⛔ **Fato novo recusado: ${event.titulo}.** Não faz parte do processo e não pode ser usado na decisão.`,
  });
}

/** O juiz de IA decide depois de ouvir as reações. */
export async function judgeSurprise(session: any, trial: any, people: any[], messages: any[]) {
  const judge = people.find(p => !p.isUser && p.role === "juiz");
  if (!judge) {
    await settleSurprise(session, true);
    return { role: "sistema", content: "Fato novo aceito." };
  }
  const ruling = await askJSON("decisao_surpresa", `${caseBrief(trial, people, formatHistoryForAI(withMemory(session, messages), 14))}

=== TAREFA ===
${judge.name} decide se aceita no processo: "${session.surpresa.titulo}" — ${session.surpresa.descricao}
Considere a utilidade para o caso, a chance de a outra parte se defender e as reações acima, inclusive a do usuário.
- "admitir": true ou false.
- "fala": a decisão em primeira pessoa, com o motivo, até 60 palavras.`, {
    admitir: { type: "boolean" }, fala: { type: "string" },
  }, 800);
  const content = sanitizeAIResponse(String(ruling.fala), session.userRole, people.find(p => p.isUser)?.name || "Usuário");
  await createBroadcastMessage({ sessionId: session.id, role: judge.role, senderName: judge.name, isAI: true, content });
  await settleSurprise(session, ruling.admitir === true);
  return { role: judge.role as string, content };
}
