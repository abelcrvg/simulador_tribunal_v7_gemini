import { z } from "zod";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { invokeLLM } from "./_core/llm";
import * as db from "./db";

type CampaignCase = { title?: string; description?: string; connection?: string; consequences?: string };

function parseStoryline(raw: unknown): { mainStory?: string; cases?: CampaignCase[] } {
  try {
    return JSON.parse(String(raw || "{}"));
  } catch {
    return {};
  }
}

/** Caso em andamento da campanha, com o resultado se já houver sentença. */
async function currentCaseState(progress: any) {
  const session = progress?.currentSessionId != null
    ? await db.getSessionById(progress.currentSessionId)
    : null;
  if (!session) return { sessionId: null, finished: false, verdict: null };

  let verdict: string | null = session.verdict || null;
  if (session.decisionDetails) {
    try {
      verdict = JSON.parse(session.decisionDetails).veredicto || verdict;
    } catch {
      // Mantém o texto da sentença.
    }
  }
  return { sessionId: Number(session.id), finished: Boolean(verdict || session.decisionDetails), verdict };
}

/**
 * Router para funcionalidades de Modo Campanha
 */
export const campaignRouter = router({
  // Listar todas as campanhas públicas
  list: publicProcedure.query(async () => {
    // O banco semeado traz cópias idênticas da mesma campanha; mostra a original.
    const byKey = new Map<string, any>();
    for (const campaign of await db.getAllCampaigns()) {
      const key = `${campaign.title}|${campaign.description}`;
      const kept = byKey.get(key);
      if (!kept || Number(campaign.id) < Number(kept.id)) byKey.set(key, campaign);
    }
    return Array.from(byKey.values());
  }),

  // Obter detalhes de uma campanha
  getById: publicProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ input }) => {
      return await db.getCampaignById(input.id);
    }),

  // Criar uma nova campanha (gerada por IA)
  create: protectedProcedure
    .input(
      z.object({
        title: z.string(),
        description: z.string(),
        difficulty: z.enum(["facil", "medio", "dificil", "expert"]),
        totalCases: z.number().min(3).max(10),
      })
    )
    .mutation(async ({ input, ctx }) => {
      // Gerar storyline da campanha com IA
      const storylinePrompt = `Crie uma narrativa jurídica conectada para uma campanha de ${input.totalCases} casos.

Título: ${input.title}
Descrição: ${input.description}
Dificuldade: ${input.difficulty}

A narrativa deve:
1. Ter uma história central que conecta todos os casos
2. Cada caso deve ter consequências que afetam os próximos
3. Incluir personagens recorrentes
4. Ter um arco narrativo com início, meio e fim
5. Ser realista e baseada em leis brasileiras

Retorne um JSON com a estrutura:
{
  "mainStory": "História principal da campanha",
  "cases": [
    {
      "caseNumber": 1,
      "title": "Título do caso",
      "description": "Descrição breve",
      "connection": "Como se conecta com casos anteriores",
      "consequences": "Possíveis consequências para casos futuros"
    }
  ]
}`;

      const response = await invokeLLM({
        messages: [
          {
            role: "system",
            content:
              "Você é um especialista em direito brasileiro criando campanhas educacionais de casos jurídicos conectados.",
          },
          { role: "user", content: storylinePrompt },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "campaign_storyline",
            strict: true,
            schema: {
              type: "object",
              properties: {
                mainStory: { type: "string" },
                cases: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      caseNumber: { type: "integer" },
                      title: { type: "string" },
                      description: { type: "string" },
                      connection: { type: "string" },
                      consequences: { type: "string" },
                    },
                    required: ["caseNumber", "title", "description", "connection", "consequences"],
                    additionalProperties: false,
                  },
                },
              },
              required: ["mainStory", "cases"],
              additionalProperties: false,
            },
          },
        },
      });

      const content = response.choices[0]?.message?.content;
      const storyline = JSON.parse(typeof content === 'string' ? content : "{}");

      const campaignId = await db.createCampaign({
        title: input.title,
        description: input.description,
        difficulty: input.difficulty,
        totalCases: input.totalCases,
        storyline: JSON.stringify(storyline),
        isPublic: true,
        createdBy: ctx.user.id,
      });

      return { campaignId, storyline };
    }),

  // Iniciar uma campanha
  start: protectedProcedure
    .input(z.object({ campaignId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      // Verificar se já existe progresso
      const existing = await db.getCampaignProgress(ctx.user.id, input.campaignId);
      if (existing) {
        return { progressId: existing.id, currentCase: existing.currentCase };
      }

      // Criar novo progresso
      const progressId = await db.createCampaignProgress({
        userId: ctx.user.id,
        campaignId: input.campaignId,
        currentCase: 1,
        completedCases: 0,
        decisions: JSON.stringify([]),
        status: "em_andamento",
      });

      return { progressId, currentCase: 1 };
    }),

  // Obter progresso do usuário em uma campanha
  getProgress: protectedProcedure
    .input(z.object({ campaignId: z.number() }))
    .query(async ({ input, ctx }) => {
      const progress = await db.getCampaignProgress(ctx.user.id, input.campaignId);
      if (!progress) return null;
      return {
        id: Number(progress.id),
        status: String(progress.status),
        currentCase: Number(progress.currentCase),
        completedCases: Number(progress.completedCases),
        currentCaseState: await currentCaseState(progress),
      };
    }),

  // Gerar o caso atual a partir da história da campanha e abrir o julgamento
  playCase: protectedProcedure
    .input(z.object({ campaignId: z.number(), userRole: z.enum(["juiz", "promotor", "advogado_defesa"]) }))
    .mutation(async ({ input, ctx }): Promise<{ sessionId: number }> => {
      const campaign = await db.getCampaignById(input.campaignId);
      const progress = await db.getCampaignProgress(ctx.user.id, input.campaignId);
      if (!campaign || !progress) throw new Error("Inicie a campanha antes de jogar um caso.");
      if (progress.status === "concluido") throw new Error("Esta campanha já foi concluída.");

      // Nunca gera de novo um caso já aberto: retoma a mesma sessão.
      const state = await currentCaseState(progress);
      if (state.sessionId !== null) return { sessionId: state.sessionId };

      const storyline = parseStoryline(campaign.storyline);
      const current = storyline.cases?.[progress.currentCase - 1];
      if (!current) throw new Error("Este caso não existe na história da campanha.");

      const previous = JSON.parse(progress.decisions || "[]") as Array<{ caseNumber: number; verdict: string }>;
      const context = [
        "CASO DE CAMPANHA: o caso DEVE seguir esta história e manter os personagens recorrentes.",
        `História central: ${storyline.mainStory || campaign.description}`,
        `Caso ${progress.currentCase} de ${campaign.totalCases}: ${current.title}`,
        `Enredo do caso: ${current.description}`,
        current.connection ? `Ligação com os anteriores: ${current.connection}` : "",
        ...previous.map(d => `Resultado do caso ${d.caseNumber} (respeite as consequências): ${String(d.verdict).slice(0, 600)}`),
      ].filter(Boolean).join("\n");

      const { generateTrialWithAI, appRouter } = await import("./routers");
      const difficulty = campaign.difficulty === "expert" ? "dificil" : campaign.difficulty;
      const trial = await generateTrialWithAI("penal", difficulty, ctx.user.id, context);
      const { sessionId } = await appRouter.createCaller(ctx).session.create({
        trialId: trial.trialId,
        userRole: input.userRole,
      });
      await db.updateCampaignProgress(progress.id, { currentSessionId: sessionId } as any);
      return { sessionId };
    }),

  // Registrar a sentença do caso atual e liberar o próximo
  finishCase: protectedProcedure
    .input(z.object({ campaignId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const campaign = await db.getCampaignById(input.campaignId);
      const progress = await db.getCampaignProgress(ctx.user.id, input.campaignId);
      if (!campaign || !progress) throw new Error("Progresso não encontrado");
      const state = await currentCaseState(progress);
      if (!state.finished) throw new Error("Conclua o julgamento, com sentença, antes de avançar.");

      const decisions = JSON.parse(progress.decisions || "[]");
      decisions.push({ caseNumber: progress.currentCase, verdict: state.verdict || "sentenciado", keyChoices: [] });
      const completed = progress.currentCase >= campaign.totalCases;
      const currentCase = completed ? progress.currentCase : progress.currentCase + 1;
      await db.updateCampaignProgress(progress.id, {
        currentCase,
        completedCases: progress.completedCases + 1,
        decisions: JSON.stringify(decisions),
        currentSessionId: null,
        ...(completed ? { status: "concluido", completedAt: new Date() } : {}),
      } as any);
      return { currentCase, completed };
    }),

  // Avançar para o próximo caso
  advanceCase: protectedProcedure
    .input(
      z.object({
        progressId: z.number(),
        decision: z.object({
          caseNumber: z.number(),
          verdict: z.string(),
          keyChoices: z.array(z.string()),
        }),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const progress = await db.getCampaignProgressById(input.progressId);
      if (!progress || progress.userId !== ctx.user.id) throw new Error("Progresso não encontrado");

      const decisions = JSON.parse(progress.decisions || "[]");
      decisions.push(input.decision);

      const newCurrentCase = progress.currentCase + 1;
      const newCompletedCases = progress.completedCases + 1;

      await db.updateCampaignProgress(input.progressId, {
        currentCase: newCurrentCase,
        completedCases: newCompletedCases,
        decisions: JSON.stringify(decisions),
      });

      return { currentCase: newCurrentCase, completedCases: newCompletedCases };
    }),

  // Completar campanha
  complete: protectedProcedure
    .input(z.object({ progressId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const progress = await db.getCampaignProgressById(input.progressId);
      if (!progress || progress.userId !== ctx.user.id) throw new Error("Progresso não encontrado");

      await db.updateCampaignProgress(input.progressId, {
        status: "concluido",
        completedAt: new Date(),
      });

      return { success: true };
    }),

  // Listar campanhas do usuário
  myProgress: protectedProcedure.query(async ({ ctx }) => {
    return await db.getUserCampaigns(ctx.user.id);
  }),
});
