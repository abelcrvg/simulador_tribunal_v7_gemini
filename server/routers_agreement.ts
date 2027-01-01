import { z } from "zod";
import * as db from "./db";
import { protectedProcedure, router } from "./_core/trpc";
import { requireOwnedSession } from "./access-control";
import { createBroadcastMessage } from "./broadcast";
import { isCriminalArea, sideOfRole } from "./ai/appellate";
import { CASE_RECORD, formatHistoryForAI } from "./ai/history-format";
import { withMemory } from "./ai/memory";
import { sanitizeAIResponse } from "./ai/speech-sanitizer";
import { askJSON, caseBrief, lawyerOf, settleSurprise } from "./ai/surprise";

const MAX_ROUNDS = 3;
const NO_DEAL = ["homicidio", "feminicidio", "latrocinio", "roubo", "estupro", "sequestro", "extorsao", "trafico_drogas"];
const busy = new Set<number>();

/** Motivo para não caber acordo agora, ou null se couber. */
export function dealBlock(session: any, area?: string | null): string | null {
  if (session.verdict || session.decisionDetails) return "Este julgamento já terminou.";
  if (area === "stf_constitucional" || session.instancia !== "primeira") return "O acordo só é possível na 1ª instância, antes da sentença.";
  if (NO_DEAL.includes(area ?? "")) return "A lei não permite acordo neste tipo de crime, por ser violento ou ter pena mínima alta.";
  if (session.userRole !== "juiz" && !sideOfRole(session.userRole)) return "Só as partes e o juiz podem tratar de acordo.";
  if ((session.acordo?.rodadas ?? 0) >= MAX_ROUNDS && !["contraproposta", "aguardando_juiz"].includes(session.acordo?.status)) {
    return "As partes já tentaram acordo três vezes. Agora o caso segue até a sentença.";
  }
  return null;
}

async function load(sessionId: number, userId: number) {
  const session = await requireOwnedSession(sessionId, userId);
  const trial = await db.getTrialById(session.trialId);
  if (!trial) throw new Error("Caso não encontrado");
  const people = await db.getSessionParticipants(sessionId);
  const messages = await db.getSessionMessages(sessionId);
  return { session, trial, people, messages, user: people.find((p: any) => p.isUser) };
}

const rules = (area: string) => isCriminalArea(area)
  ? "Acordo criminal (art. 28-A do CPP): o réu confessa e cumpre condições como reparar o dano, prestar serviços ou pagar multa, sem prisão. Não cabe em crime com violência ou pena mínima de 4 anos ou mais. Em crimes contra a honra, pode haver retratação e pedido de desculpas."
  : "Acordo cível: as partes podem combinar valor, prazo, parcelas e obrigações. Use valores em reais compatíveis com o caso.";

export const agreementRouter = router({
  info: protectedProcedure
    .input(z.object({ sessionId: z.number() }))
    .query(async ({ ctx, input }) => {
      const session = await requireOwnedSession(input.sessionId, ctx.user.id);
      const trial = await db.getTrialById(session.trialId);
      return { block: dealBlock(session, trial?.area), acordo: session.acordo ?? null, criminal: isCriminalArea(trial?.area) };
    }),

  act: protectedProcedure
    .input(z.object({
      sessionId: z.number(),
      action: z.enum(["propor", "aceitar", "recusar", "conciliar", "homologar"]),
      termos: z.string().trim().max(1500).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { session, trial, people, messages, user } = await load(input.sessionId, ctx.user.id);
      const block = dealBlock(session, trial.area);
      if (block) throw new Error(block);
      if (busy.has(session.id)) throw new Error("A negociação já está em andamento. Aguarde.");
      busy.add(session.id);
      try {
        const isJudge = session.userRole === "juiz";
        const deal = session.acordo ?? {};
        const rodadas = Number(deal.rodadas ?? 0);
        const brief = caseBrief(trial, people, formatHistoryForAI(withMemory(session, messages), 14));
        const clean = (text: unknown) => sanitizeAIResponse(String(text), session.userRole, user?.name || "Usuário");
        const say = (person: any, text: unknown) => createBroadcastMessage({
          sessionId: session.id, role: person.role, senderName: person.name, content: clean(text), isAI: true,
        });
        const userSays = (content: string) => createBroadcastMessage({
          sessionId: session.id, role: session.userRole, senderName: user?.name || "Você", content, isAI: false,
        });
        const record = (content: string) => createBroadcastMessage({
          sessionId: session.id, role: "sistema", senderName: CASE_RECORD, content, isAI: true,
        });
        const save = (data: Record<string, unknown>) => db.updateSession(session.id, { acordo: data });

        const close = async (termos: string, rodadas: number) => {
          await save({ status: "homologado", termos, rodadas });
          await db.updateSessionDecision(session.id, JSON.stringify({
            veredicto: "acordo homologado",
            dispositivo: termos,
            sentencaFundamentada: `As partes chegaram a um acordo, aprovado pelo juiz, e o processo termina sem sentença de mérito.\n\nTermos: ${termos}`,
            recursosCabiveis: [],
          }), "concluido");
          await record(`🤝 **ACORDO APROVADO**\n\n${termos}\n\nO processo está encerrado.`);
          return { status: "homologado" as const };
        };
        const judgeRules = async (termos: string, aprova: boolean, fala: unknown, rodadas: number) => {
          const judge = people.find((p: any) => !p.isUser && p.role === "juiz");
          if (judge) await say(judge, fala);
          if (aprova) return close(termos, rodadas);
          await save({ status: "recusado", rodadas });
          await record("O juiz não aprovou o acordo. O julgamento continua.");
          return { status: "recusado" as const };
        };

        if (isJudge) {
          if (input.action === "conciliar") {
            const acusacao = lawyerOf(people, "acusacao");
            const defesa = lawyerOf(people, "defesa");
            if (!acusacao || !defesa) throw new Error("Faltam as partes para negociar.");
            const result = await askJSON("conciliacao", `${brief}

=== TAREFA ===
O juiz propôs conciliação. ${acusacao.name} e ${defesa.name} negociam pensando no risco de cada um perder.
${rules(trial.area)}
- "acordo": true só se os dois teriam motivo real para aceitar.
- "termos": o que ficou combinado, até 60 palavras (vazio se não houver acordo).
- "falaAcusacao" e "falaDefesa": a posição de cada um, até 50 palavras cada.`, {
              acordo: { type: "boolean" }, termos: { type: "string" }, falaAcusacao: { type: "string" }, falaDefesa: { type: "string" },
            });
            const agreed = result.acordo === true && String(result.termos).trim().length > 0;
            await userSays("Proponho às partes uma tentativa de acordo.");
            await say(acusacao, result.falaAcusacao);
            await say(defesa, result.falaDefesa);
            await save(agreed
              ? { status: "aguardando_juiz", termos: String(result.termos), rodadas: rodadas + 1 }
              : { status: "recusado", rodadas: rodadas + 1 });
            await record(agreed ? `As partes combinaram: ${result.termos}\n\nFalta a aprovação do juiz.` : "Não houve acordo. O julgamento continua.");
            return { status: agreed ? "aguardando_juiz" as const : "recusado" as const };
          }
          if (deal.status !== "aguardando_juiz") throw new Error("Não há acordo esperando a sua aprovação.");
          if (input.action === "homologar") {
            await userSays("Aprovo o acordo celebrado entre as partes.");
            return close(String(deal.termos), rodadas);
          }
          if (input.action !== "recusar") throw new Error("Ação não permitida para o juiz.");
          await userSays("Não aprovo o acordo. O julgamento prossegue.");
          await save({ status: "recusado", rodadas });
          return { status: "recusado" as const };
        }

        if (input.action === "aceitar" || input.action === "recusar") {
          if (deal.status !== "contraproposta") throw new Error("Não há contraproposta para responder.");
          if (input.action === "aceitar") {
            await userSays(`Aceito a contraproposta: ${deal.termos}`);
            return judgeRules(String(deal.termos), deal.juizAprova === true, deal.falaJuiz, rodadas);
          }
          await userSays("Não aceito a contraproposta.");
          await save({ status: "recusado", rodadas });
          return { status: "recusado" as const };
        }
        if (input.action !== "propor") throw new Error("Só o juiz pode fazer isso.");
        if (rodadas >= MAX_ROUNDS) throw new Error("As partes já tentaram acordo três vezes. Responda à contraproposta.");
        const termos = input.termos ?? "";
        if (termos.length < 10) throw new Error("Escreva os termos do acordo: o que cada lado faz, quanto e até quando.");

        const other = lawyerOf(people, sideOfRole(session.userRole) === "defesa" ? "acusacao" : "defesa");
        if (!other) throw new Error("A outra parte não está presente para negociar.");
        const result = await askJSON("resposta_acordo", `${brief}

=== PROPOSTA DE ACORDO DE ${user?.name} (${session.userRole}) ===
${termos}

=== TAREFA ===
${other.name} responde, e o juiz avalia. ${rules(trial.area)}
Negocie de verdade: aceite se for melhor do que o risco da sentença, faça contraproposta se estiver perto, recuse se for ruim ou absurda. Tentativa ${rodadas + 1} de ${MAX_ROUNDS}.
- "resposta": "aceitar", "contraproposta" ou "recusar".
- "termosFinais": os termos que valeriam (os da proposta, ou os da contraproposta), até 60 palavras.
- "fala": resposta de ${other.name}, até 60 palavras.
- "juizAprova": true se esses termos são legais e equilibrados.
- "falaJuiz": o juiz aprova ou nega esses termos, com o motivo, até 50 palavras.`, {
          resposta: { type: "string", enum: ["aceitar", "contraproposta", "recusar"] }, termosFinais: { type: "string" },
          fala: { type: "string" }, juizAprova: { type: "boolean" }, falaJuiz: { type: "string" },
        });
        // Só grava depois de a IA responder: se ela falhar, nada fica pela metade.
        await userSays(`Proponho um acordo: ${termos}`);
        await say(other, result.fala);
        // Aceitar é aceitar o que foi proposto, não uma versão reescrita pela IA.
        if (result.resposta === "aceitar") return judgeRules(termos, result.juizAprova === true, result.falaJuiz, rodadas + 1);
        if (result.resposta === "contraproposta" && String(result.termosFinais).trim()) {
          await save({
            status: "contraproposta", termos: String(result.termosFinais), rodadas: rodadas + 1,
            juizAprova: result.juizAprova === true, falaJuiz: String(result.falaJuiz),
          });
          return { status: "contraproposta" as const };
        }
        await save({ status: "recusado", rodadas: rodadas + 1 });
        return { status: "recusado" as const };
      } finally {
        busy.delete(session.id);
      }
    }),

  /** Juiz usuário decide sobre a prova ou testemunha surpresa. */
  decideSurprise: protectedProcedure
    .input(z.object({ sessionId: z.number(), admitir: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const { session, user } = await load(input.sessionId, ctx.user.id);
      if (session.userRole !== "juiz") throw new Error("Só o juiz decide sobre o fato novo.");
      if (session.decisionDetails || session.verdict) throw new Error("Este julgamento já terminou.");
      if (session.surpresa?.status !== "pendente") throw new Error("Não há fato novo aguardando decisão.");
      await createBroadcastMessage({
        sessionId: session.id, role: "juiz", senderName: user?.name || "Juiz", isAI: false,
        content: input.admitir ? "Aceito o fato novo no processo. As partes podem se manifestar sobre ele." : "Recuso o fato novo. Ele não será considerado.",
      });
      await settleSurprise(session, input.admitir);
      return { success: true };
    }),
});
