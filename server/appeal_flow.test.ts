import { beforeEach, describe, expect, it, vi } from "vitest";

const ai = vi.hoisted(() => ({ votes: [] as string[], prompts: [] as string[], n: 0, broken: false }));
vi.mock("./_core/llm", () => ({
  invokeLLM: vi.fn(async (req: any) => {
    const prompt = req.messages.at(-1).content;
    ai.prompts.push(prompt);
    const judging = req.response_format?.json_schema?.name === "julgamento_recurso";
    const content = judging
      ? ai.broken ? "{}" : JSON.stringify({
          votos: ai.votes.map(voto => ({ nome: "?", voto, fundamentacao: "Motivo do voto." })),
          ementa: "Ementa.", novaDecisao: "A pena cai para dois anos.",
        })
      : `Assunto${++ai.n} totalmente${ai.n} diferente${ai.n} falado${ai.n}`;
    return { choices: [{ message: { content } }] };
  }),
}));

import { parseAppealVote, tallyAppeal } from "./ai/appellate";
import * as db from "./db";
import { appRouter } from "./routers";

const caller = appRouter.createCaller({ user: { id: 1, openId: "t", name: "Teste", role: "user" }, req: {}, res: {} } as any);

async function firstInstance(userRole: string, { decided = true, area = "furto" } = {}) {
  const trialId = await db.createTrial({
    title: "Caso", area, description: "d", facts: { publicNarrative: "fato público", objectiveTruth: "SEGREDO", knownFacts: [] },
    legalBasis: "l", jurisprudence: "j", admiteJuri: false, difficulty: "medio",
  } as any);
  const id = await db.createSession({ userId: 1, trialId, userRole, status: "em_andamento", instancia: "primeira" } as any);
  await db.createParticipant({ sessionId: id, role: userRole, name: "Pessoa Usuária", description: "", isUser: true } as any);
  for (const [role, name] of [["juiz", "Helena Prado"], ["promotor", "Bruno Salles"], ["advogado_defesa", "Lia Torres"], ["testemunha", "Carla Nunes"]]) {
    if (role !== userRole) await db.createParticipant({ sessionId: id, role, name, description: "", isUser: false } as any);
  }
  if (decided) await db.updateSessionDecision(id, JSON.stringify({ veredicto: "culpado", dispositivo: "Pena de quatro anos." }), "sentenciado");
  return id;
}
const go = (sessionId: number) => caller.message.continuar({ sessionId }) as Promise<any>;

beforeEach(() => Object.assign(ai, { votes: ["reformar", "reformar", "manter", "manter", "manter"], prompts: [], broken: false }));

describe("recurso", () => {
  it("só depois da sentença, e nunca contra o STF", async () => {
    await expect(caller.appeal.create({ sessionId: await firstInstance("juiz", { decided: false }) })).rejects.toThrow("depois da sentença");
    await expect(caller.appeal.create({ sessionId: await firstInstance("juiz", { area: "stf_constitucional" }) })).rejects.toThrow("última instância");
  });

  it("advogado recorre ao TJ, perde parte, vai ao STJ e para ali", async () => {
    const origin = await firstInstance("advogado_defesa");
    const { sessionId: tj } = await caller.appeal.create({ sessionId: origin });
    expect((await caller.appeal.create({ sessionId: origin })).sessionId).toBe(tj);
    expect(await db.getSessionById(tj)).toMatchObject({ instancia: "segunda", userRole: "advogado_defesa", parentSessionId: origin });
    expect((await db.getSessionById(origin))?.status).toBe("em_recurso");
    const cast = await db.getSessionParticipants(tj);
    expect(cast.filter(p => p.role === "desembargador")).toHaveLength(3);
    expect(cast.find(p => p.name === "Bruno Salles")?.role).toBe("procurador_justica");
    expect(cast.some(p => p.role === "testemunha")).toBe(false);

    await go(tj); // relatório
    expect(ai.prompts.at(-1)).toContain("Pena de quatro anos.");
    expect(ai.prompts.at(-1)).not.toContain("SEGREDO");
    expect((await go(tj)).notice).toContain("É a sua vez");
    await caller.message.send({ sessionId: tj, content: "A pena ficou alta demais." }); // responde a acusação
    await go(tj);
    await go(tj);
    expect(await go(tj)).toMatchObject({ decisao: "reformar" });
    const done = await db.getSessionById(tj);
    expect(done?.status).toBe("sentenciado");
    expect(JSON.parse(done!.decisionDetails!).dispositivo).toContain("dois anos");
    expect((await go(tj)).notice).toContain("já foi julgado");
    await expect(caller.message.send({ sessionId: tj, content: "Oi" })).rejects.toThrow("já foi julgado");

    const { sessionId: stj } = await caller.appeal.create({ sessionId: tj });
    expect(await db.getSessionById(stj)).toMatchObject({ instancia: "superior" });
    expect((await db.getSessionParticipants(stj)).filter(p => p.role === "ministro_stj")).toHaveLength(5);
    await go(stj);
    await caller.appeal.judge({ appealId: Number((await db.getSessionById(stj))!.appealId) });
    await expect(caller.appeal.create({ sessionId: stj })).rejects.toThrow("última instância");
  });

  it("juiz vira relator: o voto dele decide", async () => {
    const { sessionId: id, appealId } = await caller.appeal.create({ sessionId: await firstInstance("juiz"), recorrente: "acusacao" });
    ai.votes = ["reformar", "manter"];
    expect((await go(id)).notice).toContain("Você é o relator");
    for (let i = 0; i < 4; i++) await go(id);
    expect((await go(id)).notice).toContain("Falta o seu voto");
    await expect(caller.appeal.judge({ appealId })).rejects.toThrow("Falta o seu voto");
    expect(await caller.message.send({ sessionId: id, content: "Voto por reformar a decisão." })).toMatchObject({ decisao: "reformar" });
    expect(await caller.appeal.getJudges({ appealId })).toHaveLength(3);
  });

  it("resposta incompleta da IA não deixa voto pela metade", async () => {
    const { sessionId: id, appealId } = await caller.appeal.create({ sessionId: await firstInstance("promotor") });
    await go(id);
    ai.broken = true;
    await expect(caller.appeal.judge({ appealId })).rejects.toThrow("tentar de novo");
    expect(await caller.appeal.getJudges({ appealId })).toHaveLength(0);
    ai.broken = false;
    await caller.appeal.judge({ appealId });
    expect(await caller.appeal.getJudges({ appealId })).toHaveLength(3);
  });
});

it("entende o voto escrito e trata empate", () => {
  expect(parseAppealVote("Voto por manter a decisão.")).toBe("manter");
  expect(parseAppealVote("Voto para dar parcial provimento ao recurso")).toBe("reformar");
  expect(parseAppealVote("Voto por negar provimento")).toBe("manter");
  expect(parseAppealVote("Voto contra a reforma")).toBe("manter");
  expect(parseAppealVote("Voto pela anulação do processo")).toBe("anular");
  expect(parseAppealVote("A defesa quer reformar a decisão")).toBeNull();
  expect(tallyAppeal(["manter", "reformar"]).decisao).toBe("manter");
  expect(tallyAppeal(["manter", "reformar", "anular"]).decisao).toBe("reformar");
});
