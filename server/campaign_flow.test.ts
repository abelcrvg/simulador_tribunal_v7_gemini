import { beforeEach, describe, expect, it, vi } from "vitest";

const prompts: string[] = [];
vi.mock("./_core/llm", () => ({
  invokeLLM: vi.fn(async (req: any) => {
    const text = req.messages.map((m: any) => m.content).join("\n");
    if (!text.includes("CASO DE CAMPANHA")) throw new Error("IA indisponível");
    prompts.push(text);
    return { choices: [{ message: { content: JSON.stringify({
      title: "Caso", area: "penal", description: "d",
      facts: { publicNarrative: "n", objectiveTruth: "v", knownFacts: [] },
      legalBasis: "l", jurisprudence: "j", admiteJuri: false,
    }) } }] };
  }),
}));

import { appRouter } from "./routers";
import * as db from "./db";

describe("Campanha - fluxo completo", () => {
  beforeEach(() => { prompts.length = 0; });

  it("usa a história, retoma o caso, exige sentença e avança até concluir", async () => {
    // Usuário 0 é o do login local; o id falsy não pode quebrar o fluxo.
    const caller = appRouter.createCaller({
      user: { id: 0, openId: "local-dev-user", name: "Usuário Local", role: "user" },
      req: { protocol: "http", headers: {} }, res: {},
    } as any);
    const campaignId = await db.createCampaign({
      title: "T", description: "D", difficulty: "expert", totalCases: 2, isPublic: true, createdBy: 0,
      storyline: JSON.stringify({ mainStory: "A saga de Marcos", cases: [
        { title: "Notebook", description: "furto do notebook" },
        { title: "Estacionamento", description: "roubo no estacionamento", connection: "usa o notebook" },
      ] }),
    } as any);
    await caller.campaign.start({ campaignId });

    const first = await caller.campaign.playCase({ campaignId, userRole: "juiz" });
    expect(prompts[0]).toContain("A saga de Marcos");
    expect(prompts[0]).toContain("furto do notebook");
    expect(await caller.campaign.playCase({ campaignId, userRole: "juiz" })).toEqual(first);
    expect(prompts).toHaveLength(1);

    await expect(caller.campaign.finishCase({ campaignId })).rejects.toThrow("Conclua o julgamento");
    await db.updateSessionDecision(first.sessionId, JSON.stringify({ veredicto: "culpado" }), "sentenciado");
    expect(await caller.campaign.finishCase({ campaignId })).toEqual({ currentCase: 2, completed: false });

    const second = await caller.campaign.playCase({ campaignId, userRole: "promotor" });
    expect(second.sessionId).not.toBe(first.sessionId);
    expect(prompts[1]).toContain("roubo no estacionamento");
    expect(prompts[1]).toContain("Resultado do caso 1 (respeite as consequências): culpado");
    await db.updateSessionStatus(second.sessionId, "concluido", "Absolvido.");
    expect(await caller.campaign.finishCase({ campaignId })).toEqual({ currentCase: 2, completed: true });
    expect(await caller.campaign.getProgress({ campaignId })).toMatchObject({ status: "concluido", completedCases: 2 });
  });
});
