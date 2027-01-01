import { z } from "zod";
import * as db from "./db";
import { invokeLLM } from "./_core/llm";
import { protectedProcedure, router } from "./_core/trpc";
import { requireOwnedAppeal, requireOwnedSession } from "./access-control";
import { createBroadcastMessage } from "./broadcast";
import {
  COURTS, courtOf, hearingSteps, isAppellateJudge, isCriminalArea, JUDGE_POOL, nextInstance, nextStep,
  parseAdmissionVote, parseAppealVote, sideLabel, sideOfRole, STF_REFUSAL_VOTES, tallyAppeal, type AdmissionVote, type AppealSide, type AppealVote,
} from "./ai/appellate";
import { LEGAL_CITATION_RULE, publicFacts } from "./ai/case-facts";
import { CASE_RECORD, formatHistoryForAI, HISTORY_RULES } from "./ai/history-format";
import { withMemory } from "./ai/memory";
import { isRepeatedSpeech, leastRecentSpeaker, NO_REPEAT_NOTE } from "./ai/loop-guard";
import { ANTI_META_INSTRUCTION, PORTUGUESE_ONLY_INSTRUCTION, sanitizeAIResponse } from "./ai/speech-sanitizer";

const VOTE_LABEL: Record<AppealVote, string> = { manter: "mantida", reformar: "reformada", anular: "anulada" };

/** Última fala após a qual a palavra já foi oferecida ao usuário, por sessão. */
const offered = new Map<number, number>();
const judging = new Set<number>();

const hasDecision = (session: any) => Boolean(session.verdict || session.decisionDetails);

/** O que foi decidido na instância de baixo, em tamanho que cabe no prompt. */
function decisionText(session: any): string {
  let text = String(session?.verdict || "");
  try {
    const d = JSON.parse(session?.decisionDetails || "null");
    if (d) text = [d.veredicto && `Resultado: ${d.veredicto}.`, d.dispositivo, d.sentencaFundamentada].filter(Boolean).join("\n");
  } catch {
    text ||= String(session.decisionDetails);
  }
  return text.length > 3500 ? `${text.slice(0, 3500)}…` : text || "Sem registro.";
}

/** Resultado de cada instância por onde o caso já passou, da primeira à última. */
async function previousDecisions(parent: any): Promise<string> {
  const lines: string[] = [];
  for (let s = parent; s; s = s.parentSessionId ? await db.getSessionById(s.parentSessionId) : null) {
    lines.unshift(`- ${courtOf(s.instancia)?.nome ?? "1ª instância"}: ${decisionText(s).slice(0, 600)}`);
  }
  return lines.length > 1 ? `\n\n=== O CAMINHO DO CASO ATÉ AQUI ===\n${lines.join("\n")}` : "";
}

async function loadHearing(session: any) {
  const [trial, people, messages, appeal, parent] = await Promise.all([
    db.getTrialById(session.trialId),
    db.getSessionParticipants(session.id),
    db.getSessionMessages(session.id),
    db.getAppealById(session.appealId),
    db.getSessionById(session.parentSessionId),
  ]);
  const court = courtOf(session.instancia);
  if (!trial || !appeal || !court) throw new Error("Recurso não encontrado");
  // No STF vota-se primeiro se o recurso é aceito; só então se debate o mérito.
  const admission = session.instancia === "supremo" && !appeal.admissibilidade;
  const steps = hearingSteps(people as any, appeal.recorrente === "acusacao" ? "acusacao" : "defesa");
  const real = messages.filter((m: any) => m.role !== "sistema" && m.content);
  return {
    session, trial, people, messages, real, appeal, parent, court,
    user: people.find((p: any) => p.isUser),
    admission,
    path: await previousDecisions(parent),
    steps: admission ? steps.filter(s => !s.debate) : steps,
    spoke: new Set<string>(real.map((m: any) => String(m.senderName))),
  };
}
type Hearing = Awaited<ReturnType<typeof loadHearing>>;

function caseContext(h: Hearing): string {
  return `=== CASO ===
${h.trial.title}
${h.trial.description}
Fatos: ${publicFacts(h.trial.facts)}
Base legal: ${h.trial.legalBasis}

=== DECISÃO RECORRIDA ===
${decisionText(h.parent)}${h.path}

=== RECURSO (${h.court.recurso}) ===
Quem recorreu: ${sideLabel(h.appeal.recorrente as AppealSide, h.trial.area)}
Razões: ${h.appeal.razoes || "serão apresentadas oralmente na sessão."}

=== PRESENTES ===
${h.people.map((p: any) => `- ${p.name}: ${p.description || p.role}${p.isUser ? " (USUÁRIO)" : ""}`).join("\n")}

=== O QUE JÁ FOI DITO NESTA SESSÃO ===
${formatHistoryForAI(withMemory(h.session, h.messages), 20)}`;
}

async function speak(h: Hearing, person: any, task: string) {
  const prompt = `Sessão de julgamento de recurso no ${h.court.nome}. Você é ${person.name}, ${person.description || person.role}.${person.personality ? ` Personalidade: ${person.personality}` : ""}

${caseContext(h)}

${HISTORY_RULES}

=== REGRAS DESTA INSTÂNCIA ===
- ${h.court.foco}${h.admission ? "\n- Fase atual: o tribunal ainda vai decidir se ACEITA o recurso. Trate de qual direito da Constituição está em jogo e se o tema importa para outros casos." : ""}
- Não há testemunhas, peritos nem interrogatório aqui. Não invente prova nova.
- ${LEGAL_CITATION_RULE}
- Nunca fale por ${h.user?.name || "outra pessoa"}.

=== SUA TAREFA AGORA ===
${task}

Escreva só a sua fala, em primeira pessoa.`;
  const generate = async (note = "") => {
    const response = await invokeLLM({
      messages: [
        { role: "system", content: `Você participa de um julgamento em um tribunal brasileiro. ${ANTI_META_INSTRUCTION} ${PORTUGUESE_ONLY_INSTRUCTION}` },
        { role: "user", content: prompt + note },
      ],
    });
    const raw = response.choices[0]?.message?.content;
    if (typeof raw !== "string") throw new Error("Resposta inválida da IA");
    return sanitizeAIResponse(raw, h.session.userRole, h.user?.name || "Usuário");
  };
  let content = await generate();
  if (isRepeatedSpeech(content, h.real as any, person.name)) {
    const first = content;
    content = await generate(NO_REPEAT_NOTE).catch(() => first);
  }
  await createBroadcastMessage({ sessionId: h.session.id, role: person.role, senderName: person.name, content, isAI: true });
  return { role: person.role as string, content };
}

const waitForUser = (session: any, notice: string) => ({
  role: session.userRole as string,
  content: null,
  waitingForUser: true,
  voluntaryUserOpportunity: true,
  notice,
});

const CLOSED_NOTICE = "Este recurso já foi julgado. Veja o resultado em ☰ → Decisão Final.";

const parseVote = (h: Hearing, text: string): AppealVote | AdmissionVote | null =>
  h.admission ? parseAdmissionVote(text) : parseAppealVote(text);

function userVote(h: Hearing): { vote: AppealVote | AdmissionVote; text: string } | null {
  if (!h.user || !isAppellateJudge(h.user.role)) return null;
  for (const m of [...h.real].reverse()) {
    const vote = m.isAI ? null : parseVote(h, m.content);
    if (vote) return { vote, text: m.content };
  }
  return null;
}

/** Botão Continuar: cada toque avança uma etapa, até o resultado. */
export async function continueAppeal(session: any) {
  if (hasDecision(session)) return waitForUser(session, CLOSED_NOTICE);
  const h = await loadHearing(session);
  const lastId = Number(h.real.at(-1)?.id ?? 0);
  const passed = offered.get(session.id) === lastId;
  const step = nextStep(h.steps, h.spoke, passed);
  if (step?.person.isUser) {
    offered.set(session.id, lastId);
    return waitForUser(session, `${step.invite} Se não quiser falar, toque em Continuar de novo.`);
  }
  if (step) return speak(h, step.person, step.task);
  if (h.user && isAppellateJudge(h.user.role) && !userVote(h) && !passed) {
    offered.set(session.id, lastId);
    return waitForUser(session, "Falta o seu voto: use os botões acima do campo de mensagem. Se não quiser votar, toque em Continuar de novo.");
  }
  return judgeAppeal(h);
}

/** O usuário falou: alguém responde, ou o resultado sai se só faltava o voto dele. */
export async function replyToUser(session: any, text: string) {
  const h = await loadHearing(session);
  const others = h.people.filter((p: any) => !p.isUser);
  const pending = h.steps.find(s => !s.person.isUser && !h.spoke.has(s.person.name));
  const voted = h.user && isAppellateJudge(h.user.role) && parseVote(h, text);
  if (voted && !pending) return judgeAppeal(h);

  const said = new Set(text.toLowerCase().split(/[\s,.!?;:"()]+/));
  const named = others.find((p: any) =>
    String(p.name).toLowerCase().split(/\s+/).some(part => part.length > 3 && said.has(part)));
  const judges = others.filter((p: any) => isAppellateJudge(p.role));
  const person: any = named ?? pending?.person ?? leastRecentSpeaker(judges as any, h.messages as any) ?? others[0];
  if (!person) throw new Error("Nenhum participante de IA encontrado nesta sessão.");
  const task = `Responda primeiro ao que ${h.user?.name || "o usuário"} acabou de dizer: "${text}"${!named && pending ? `\nDepois, em poucas palavras: ${pending.task}` : ""}`;
  return speak(h, person, task);
}

/** Uma chamada de IA para todos os votos. Resposta incompleta vira erro, sem salvar nada. */
async function collectVotes<V extends string>(h: Hearing, options: readonly V[], rules: string, extra: string) {
  const { court } = h;
  const judges = h.people.filter((p: any) => !p.isUser && isAppellateJudge(p.role));
  const own = userVote(h);
  const words = judges.length > 5 ? "de 30 a 50 palavras" : "de 40 a 90 palavras";
  const response = await invokeLLM({
    messages: [
      { role: "system", content: `Você redige o julgamento de recursos em tribunais brasileiros. ${PORTUGUESE_ONLY_INSTRUCTION} Responda estritamente em JSON.` },
      {
        role: "user",
        content: `Colha os votos do ${court.nome} neste recurso.

${caseContext(h)}

=== JULGADORES QUE VOTAM AGORA ===
${judges.map((p: any) => `- ${p.name} (${p.description}). ${p.personality || ""}`).join("\n")}
${own ? `\n${h.user?.name} já votou: ${own.vote}. Conte esse voto, mas não o repita na lista.` : ""}

=== REGRAS ===
- ${court.foco}
- Cada julgador decide sozinho, conforme a própria personalidade e o que foi dito na sessão. Podem divergir.
${rules}
- "nome": exatamente como na lista, um voto por julgador.
- "fundamentacao": ${words}, em linguagem clara. Diga o argumento concreto daquele julgador, sem repetir o dos colegas.
- ${LEGAL_CITATION_RULE}`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "julgamento_recurso",
        strict: true,
        schema: {
          type: "object",
          properties: {
            votos: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  nome: { type: "string" },
                  voto: { type: "string", enum: [...options] },
                  fundamentacao: { type: "string" },
                },
                required: ["nome", "voto", "fundamentacao"],
                additionalProperties: false,
              },
            },
            ementa: { type: "string" },
            [extra]: { type: "string" },
          },
          required: ["votos", "ementa", extra],
          additionalProperties: false,
        },
      },
    },
    maxTokens: judges.length > 5 ? 4000 : 3000,
  });

  let result: any = null;
  try {
    result = JSON.parse(String(response.choices[0]?.message?.content ?? ""));
  } catch {
    // Tratado abaixo.
  }
  const list: any[] = Array.isArray(result?.votos) ? result.votos : [];
  const votes = judges.map((p: any, i: number) => {
    const found = list.find(v => v?.nome === p.name) ?? list[i];
    return { nome: p.name as string, cargo: String(p.description || court.nome), voto: found?.voto as V, fundamentacao: String(found?.fundamentacao || "") };
  });
  if (!votes.length || votes.some(v => !options.includes(v.voto) || !v.fundamentacao)) {
    throw new Error("A IA não devolveu todos os votos. Toque em Continuar para tentar de novo.");
  }
  if (own && h.user) votes.push({ nome: h.user.name, cargo: String(h.user.description || court.nome), voto: own.vote as V, fundamentacao: own.text });
  return {
    votes,
    ementa: String(result.ementa || ""),
    extra: String(result[extra] || ""),
    text: votes.map(v => `**${v.nome}** (${v.cargo.split(" — ")[0]}): **${v.voto.toUpperCase()}**\n${v.fundamentacao}`).join("\n\n"),
  };
}

/** Salva o resultado, encerra a sessão e publica todos os votos na conversa. */
async function closeAppeal(h: Hearing, data: {
  titulo: string; dispositivo: string; ementa: string; text: string; votes: any[]; appeal: Record<string, unknown>;
}) {
  const { session, appeal } = h;
  const proxima = nextInstance(session.instancia);
  await db.replaceAppellateJudges(appeal.id, data.votes);
  await db.updateAppeal(appeal.id, { status: "julgado", ementa: data.ementa, judgedAt: new Date(), ...data.appeal });
  await db.updateSessionDecision(session.id, JSON.stringify({
    veredicto: data.titulo,
    dispositivo: data.dispositivo,
    sentencaFundamentada: `${data.ementa}\n\n${data.text.replace(/\*\*/g, "")}`,
    recursosCabiveis: proxima ? [`${COURTS[proxima].recurso} ao ${COURTS[proxima].nome}`] : [],
  }), "sentenciado");
  if (h.parent) await db.updateSessionStatus(h.parent.id, "concluido");
  const content = `⚖️ **${data.titulo.toUpperCase()}**\n\n${data.dispositivo}\n\n${data.text}`;
  await createBroadcastMessage({ sessionId: session.id, role: "sistema", content, isAI: true });
  return content;
}

/** STF, primeira votação: o recurso é aceito? Os argumentos aparecem nos dois casos. */
async function decideAdmission(h: Hearing) {
  const { votes, ementa, extra, text } = await collectVotes(h, ["aceitar", "recusar"] as const, `- Vote-se agora APENAS se o recurso é aceito, não quem tem razão.
- "aceitar": há uma questão da Constituição e ela importa para além deste caso. "recusar": falta um desses requisitos, ou o recurso só quer rever provas.
- O recurso só é recusado com ${STF_REFUSAL_VOTES} votos para "recusar".
- "ementa": resumo da análise em até 60 palavras.
- "questao": a questão constitucional discutida, em uma frase.`, "questao");
  const recusar = votes.filter(v => v.voto === "recusar").length;
  const placar = `aceitar ${votes.length - recusar}, recusar ${recusar}`;

  if (recusar >= STF_REFUSAL_VOTES) {
    const content = await closeAppeal(h, {
      titulo: "recurso recusado pelo STF",
      dispositivo: `O STF analisou e não aceitou o recurso (${placar}). Continua valendo a decisão do STJ, e não cabe mais recurso.`,
      ementa, text, votes, appeal: { admissibilidade: "recusado", decisao: "manter" },
    });
    return { role: "sistema", content, admissao: "recusado" as const };
  }

  await db.updateAppeal(h.appeal.id, { admissibilidade: "aceito" });
  const content = `🏛️ **RECURSO ACEITO PELO STF** (${placar})\n\n${extra ? `**Questão em julgamento:** ${extra}\n\n` : ""}${text}\n\n---\n\nAgora o Plenário debate e vota se a decisão do STJ é mantida, reformada ou anulada. Para recusar seriam necessários ${STF_REFUSAL_VOTES} votos.`;
  await createBroadcastMessage({ sessionId: h.session.id, role: "sistema", content, isAI: true });
  return { role: "sistema", content, admissao: "aceito" as const };
}

async function decideMerits(h: Hearing) {
  const { votes, ementa, extra, text } = await collectVotes(h, ["manter", "reformar", "anular"] as const, `- "manter": a decisão estava certa. "reformar": muda o resultado. "anular": houve falha grave e o processo deve voltar.
- "ementa": resumo do julgamento em até 60 palavras, conforme a maioria. Empate mantém a decisão.
- "novaDecisao": o que passa a valer se a maioria reformar, em uma ou duas frases.`, "novaDecisao");
  const { decisao, placar } = tallyAppeal(votes.map(v => v.voto));
  const efeito =
    decisao === "manter" ? "Continua valendo o que havia sido decidido."
      : decisao === "reformar" ? extra
        : "O processo volta à 1ª instância para novo julgamento.";
  const fim = nextInstance(h.session.instancia) ? "" : " A decisão é definitiva.";
  const content = await closeAppeal(h, {
    titulo: `decisão ${VOTE_LABEL[decisao]}`,
    dispositivo: `Decisão ${VOTE_LABEL[decisao]} (manter ${placar.manter}, reformar ${placar.reformar}, anular ${placar.anular}). ${efeito}${fim}`,
    ementa, text, votes, appeal: { decisao },
  });
  return { role: "sistema", content, decisao };
}

async function judgeAppeal(h: Hearing) {
  const id = Number(h.session.id);
  if (judging.has(id)) throw new Error("Os votos já estão sendo colhidos. Aguarde.");
  judging.add(id);
  try {
    return await (h.admission ? decideAdmission(h) : decideMerits(h));
  } finally {
    judging.delete(id);
  }
}

/** Abre a audiência na instância de cima, com o usuário no papel equivalente. */
async function openHigherCourt(session: any, trial: any, instancia: keyof typeof COURTS, appealId: number, recorrente: AppealSide) {
  const court = COURTS[instancia];
  const people = await db.getSessionParticipants(session.id);
  const userName = people.find((p: any) => p.isUser)?.name || "Participante";
  const userSide = sideOfRole(session.userRole);
  const criminal = isCriminalArea(trial.area);

  const roleFor = (side: AppealSide, role?: string) =>
    side === "defesa" ? (role === "defensor_publico" ? role : "advogado_defesa")
      : ["vitima", "assistente_acusacao"].includes(role ?? "") ? "assistente_acusacao"
        : criminal ? court.mpRole : "promotor";
  const userRole: string = userSide ? roleFor(userSide, session.userRole) : court.juizRole;

  const sessionId = await db.createSession({
    userId: session.userId, trialId: session.trialId, userRole: userRole as any, status: "em_andamento",
    instancia, parentSessionId: session.id, appealId,
  });

  const taken = new Set(people.map((p: any) => String(p.name).replace(/^\S+\.\s/, "")));
  const pool = JUDGE_POOL.filter(([name]) => !taken.has(name)).sort(() => Math.random() - 0.5);
  const cast: any[] = court.cargos.map((cargo, i) => ({
    role: court.juizRole, name: `${court.titulo} ${pool[i][0]}`, personality: pool[i][1],
    description: `${cargo} — ${court.nome}`, isUser: false,
  }));
  if (!userSide) Object.assign(cast[0], { name: userName, personality: null, isUser: true });

  for (const side of ["defesa", "acusacao"] as const) {
    const isUser = userSide === side;
    const lawyers = people.filter((p: any) => !p.isUser && sideOfRole(p.role) === side && !["reu", "vitima"].includes(p.role));
    const old: any = lawyers.find((p: any) => ["promotor", "advogado_defesa", "procurador_justica"].includes(p.role)) ?? lawyers[0];
    cast.push({
      role: isUser ? userRole : roleFor(side, old?.role),
      // Nomes iguais fariam uma parte contar como se já tivesse falado.
      name: isUser ? userName : old?.name && !cast.some(p => p.name === old.name)
        ? old.name : side === "defesa" ? "Dra. Camila Serpa" : "Dr. Rafael Quintana",
      personality: isUser ? null : old?.personality,
      description: `${side === "defesa" ? "Defesa" : criminal ? "Acusação" : "Parte autora"} — ${side === recorrente ? "quem recorreu" : "quem responde ao recurso"}`,
      isUser,
    });
  }
  await db.createMultipleParticipants(cast.map(p => ({ ...p, sessionId })));

  const papel = !userSide
    ? `Você agora é **relator** e dá um dos ${court.cargos.length} votos.`
    : `Você fala por **${sideLabel(userSide, trial.area)}**, que ${userSide === recorrente ? "recorreu" : "responde ao recurso"}.`;
  const rito = instancia === "supremo"
    ? `Primeiro o Plenário ouve o relatório e as partes e vota se **aceita** o recurso. São precisos ${STF_REFUSAL_VOTES} votos para recusar. Se aceitar, debate e vota o resultado. Os argumentos de cada ministro aparecem nos dois casos.`
    : "A ordem é: relatório, quem recorreu, quem responde, comentários dos julgadores e votos.";
  await createBroadcastMessage({
    sessionId, role: "sistema", senderName: "Tribunal", isAI: true,
    content: `🏛️ **${court.ordem.toUpperCase()}: ${court.nome}**\n\nEm julgamento ${court.recurso.startsWith("recurso") ? "o" : "a"} ${court.recurso} no caso "${trial.title}". Quem recorreu: ${sideLabel(recorrente, trial.area)}.\n\n${papel}\n\n${rito} Toque em **Continuar Julgamento** para avançar.`,
  });
  return sessionId;
}

/** Decisão anulada: o mesmo caso recomeça na 1ª instância, com outro juiz. */
async function openRetrial(annulled: any, appeal: any) {
  let origin = annulled;
  while (origin.instancia !== "primeira") origin = await db.getSessionById(origin.parentSessionId);
  const trial = await db.getTrialById(annulled.trialId);
  const people = await db.getSessionParticipants(origin.id);
  const sessionId = await db.createSession({
    userId: annulled.userId, trialId: annulled.trialId, userRole: origin.userRole, status: "em_andamento",
    instancia: "primeira", parentSessionId: annulled.id,
  });
  const taken = people.map((p: any) => String(p.name));
  const [name, personality] = JUDGE_POOL.filter(([n]) => !taken.includes(n)).sort(() => Math.random() - 0.5)[0];
  await db.createMultipleParticipants(people.map((p: any) => ({
    sessionId, role: p.role, name: p.name, description: p.description, personality: p.personality, isUser: p.isUser,
    ...(p.role === "juiz" && !p.isUser ? { name, personality, description: "Juiz designado para o novo julgamento" } : {}),
  })));
  await createBroadcastMessage({
    sessionId, role: "sistema", senderName: CASE_RECORD, isAI: true,
    content: `🔁 **NOVO JULGAMENTO: ${trial?.title}**\n\nA primeira decisão foi anulada pelo ${courtOf(annulled.instancia)?.nome} e não vale mais. Motivo: ${appeal.ementa}\n\n${origin.userRole === "juiz" ? "Você é o novo juiz do caso" : `O caso tem outro juiz: ${name}`}. A audiência recomeça do zero, sem repetir o erro que causou a anulação.`,
  });
  return sessionId;
}

export const appealRouter = router({
  retrial: protectedProcedure
    .input(z.object({ sessionId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const session = await requireOwnedSession(input.sessionId, ctx.user.id);
      const appeal = session.appealId ? await db.getAppealById(Number(session.appealId)) : null;
      if (!hasDecision(session) || appeal?.decisao !== "anular") throw new Error("O novo julgamento só existe quando a decisão é anulada.");
      const [child] = await db.getChildSessions(session.id);
      return { sessionId: child ? Number(child.id) : await openRetrial(session, appeal) };
    }),

  /** Recorre da decisão e abre a instância de cima. Repetir devolve a mesma sessão. */
  create: protectedProcedure
    .input(z.object({
      sessionId: z.number(),
      recorrente: z.enum(["defesa", "acusacao"]).optional(),
      razoes: z.string().max(5000).default(""),
    }))
    .mutation(async ({ input, ctx }) => {
      const session = await requireOwnedSession(input.sessionId, ctx.user.id);
      const trial = await db.getTrialById(session.trialId);
      if (!trial) throw new Error("Caso não encontrado");
      if (trial.area === "stf_constitucional" || session.userRole === "ministro" || session.instancia === "terceira") {
        throw new Error("Não cabe recurso: o STF já é a última instância.");
      }
      const instancia = nextInstance(session.instancia);
      if (!instancia) throw new Error("Esta já é a última instância do simulador para este caso.");
      if (session.acordo?.status === "homologado") throw new Error("O caso terminou em acordo, que não admite recurso.");
      if (!hasDecision(session)) throw new Error("Só é possível recorrer depois da sentença.");

      const children = await db.getChildSessions(session.id);
      if (children.length) return { success: true, appealId: Number(children[0].appealId), sessionId: Number(children[0].id) };

      const recorrente = sideOfRole(session.userRole) && !input.recorrente
        ? sideOfRole(session.userRole)! : input.recorrente ?? "defesa";
      const appealId = await db.createAppeal({
        sessionId: session.id, tipo: COURTS[instancia].tipo, recorrente, razoes: input.razoes.trim(), status: "pendente",
      });
      const sessionId = await openHigherCourt(session, trial, instancia, appealId, recorrente);
      await db.updateSessionStatus(session.id, "em_recurso");
      return { success: true, appealId, sessionId };
    }),

  get: protectedProcedure
    .input(z.object({ sessionId: z.number() }))
    .query(async ({ ctx, input }) => {
      await requireOwnedSession(input.sessionId, ctx.user.id);
      return await db.getAppealBySessionId(input.sessionId);
    }),

  getById: protectedProcedure
    .input(z.object({ appealId: z.number() }))
    .query(async ({ ctx, input }) => requireOwnedAppeal(input.appealId, ctx.user.id)),

  getJudges: protectedProcedure
    .input(z.object({ appealId: z.number() }))
    .query(async ({ ctx, input }) => {
      await requireOwnedAppeal(input.appealId, ctx.user.id);
      return await db.getAppellateJudges(input.appealId);
    }),

  /** Colhe os votos agora, sem esperar o fim dos debates. */
  judge: protectedProcedure
    .input(z.object({ appealId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const appeal = await requireOwnedAppeal(input.appealId, ctx.user.id);
      const session = (await db.getChildSessions(Number(appeal.sessionId))).find((s: any) => Number(s.appealId) === Number(appeal.id));
      if (!session) throw new Error("A audiência deste recurso ainda não foi aberta.");
      if (hasDecision(session)) throw new Error("Recurso já foi julgado");
      const h = await loadHearing(session);
      if (!h.real.length) throw new Error("Ouça pelo menos uma fala antes de pedir os votos.");
      if (h.user && isAppellateJudge(h.user.role) && !userVote(h)) throw new Error(`Falta o seu voto: ${h.admission ? "aceitar ou recusar o recurso" : "manter, reformar ou anular"}.`);
      return judgeAppeal(h);
    }),
});
