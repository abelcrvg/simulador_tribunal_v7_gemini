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
          ementa: "Ementa.", questao: "Houve ampla defesa?", novaDecisao: "A pena cai para dois anos.",
        })
      : `Assunto${++ai.n} totalmente${ai.n} diferente${ai.n} falado${ai.n}`;
    return { choices: [{ message: { content } }] };
  }),
}));

import { parseAdmissionVote, parseAppealVote, tallyAppeal } from "./ai/appellate";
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
  });

  /** Sobe direto ao STF a partir de um STJ já decidido. */
  async function supreme(userRole: string) {
    const stj = await firstInstance(userRole);
    await db.updateSessionDecision(stj, JSON.stringify({ veredicto: "decisão mantida", dispositivo: "STJ manteve a pena." }), "sentenciado");
    (await db.getSessionById(stj))!.instancia = "superior";
    const first = await firstInstance(userRole);
    (await db.getSessionById(stj))!.parentSessionId = first;
    return caller.appeal.create({ sessionId: stj });
  }

  it("STF recusa com 8 votos, mas mostra o argumento de cada ministro", async () => {
    const { sessionId: id, appealId } = await supreme("advogado_defesa");
    expect((await db.getSessionParticipants(id)).filter(p => p.role === "ministro_stf")).toHaveLength(11);
    await go(id);
    expect(ai.prompts.at(-1)).toContain("STJ manteve a pena.");
    expect(ai.prompts.at(-1)).toContain("Pena de quatro anos.");
    await caller.message.send({ sessionId: id, content: "A prova foi obtida sem ordem judicial." });
    ai.votes = [...Array(8).fill("recusar"), ...Array(3).fill("aceitar")];
    const result = await go(id);
    expect(result.admissao).toBe("recusado");
    expect(result.content.match(/Motivo do voto\./g)).toHaveLength(11);
    const done = await db.getSessionById(id);
    expect(done?.status).toBe("sentenciado");
    expect(JSON.parse(done!.decisionDetails!).sentencaFundamentada).toContain("Motivo do voto.");
    expect((await caller.appeal.getJudges({ appealId })).filter(j => j.voto === "recusar")).toHaveLength(8);
    await expect(caller.appeal.create({ sessionId: id })).rejects.toThrow("última instância");
  });

  it("com 7 recusas o STF aceita, debate e decide; o ministro usuário vota duas vezes", async () => {
    const { sessionId: id } = await supreme("juiz");
    for (let i = 0; i < 3; i++) await go(id);
    expect((await go(id)).notice).toContain("Falta o seu voto");
    ai.votes = [...Array(7).fill("recusar"), ...Array(3).fill("aceitar")];
    const first: any = await caller.message.send({ sessionId: id, content: "Voto por aceitar o recurso." });
    expect(first.admissao).toBe("aceito");
    expect((await db.getSessionById(id))?.decisionDetails).toBeFalsy();
    await go(id);
    await go(id);
    expect((await go(id)).notice).toContain("Falta o seu voto");
    ai.votes = [...Array(5).fill("manter"), ...Array(5).fill("reformar")];
    const last: any = await caller.message.send({ sessionId: id, content: "Voto por reformar a decisão." });
    expect(last.decisao).toBe("reformar");
    expect(last.content).toContain("definitiva");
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
  expect(parseAdmissionVote("Voto por aceitar o recurso.")).toBe("aceitar");
  expect(parseAdmissionVote("Voto por não aceitar")).toBe("recusar");
  expect(parseAppealVote("Voto por recusar o recurso.")).toBeNull();
  expect(tallyAppeal(["manter", "reformar"]).decisao).toBe("manter");
  expect(tallyAppeal(["manter", "reformar", "anular"]).decisao).toBe("reformar");
});
