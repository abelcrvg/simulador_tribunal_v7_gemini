import { beforeEach, describe, expect, it, vi } from "vitest";

// IA teimosa: devolve sempre a mesma decisão e a mesma fala.
const ai = vi.hoisted(() => ({ reply: {} as any, speech: "", calls: 0 }));
vi.mock("./_core/llm", () => ({
  invokeLLM: vi.fn(async (req: any) => {
    ai.calls++;
    const unified = req.response_format?.json_schema?.name === "decisao_diretor_e_fala";
    const director = req.response_format?.json_schema?.name === "decisao_diretor";
    const content = unified || director ? JSON.stringify(ai.reply) : ai.speech;
    return { choices: [{ message: { content } }] };
  }),
}));

import * as db from "./db";
import { appRouter } from "./routers";

const caller = appRouter.createCaller({
  user: { id: 1, openId: "t", name: "Teste", role: "user" }, req: {}, res: {},
} as any);

const STUCK = "Excelência, a acusação reitera que o laudo pericial comprova a autoria do crime pelo réu naquela noite.";

async function session(userRole: string, area: string, cast: Array<[string, string, string?]>) {
  const trialId = await db.createTrial({
    title: "Caso", area, description: "d", facts: { publicNarrative: "f", objectiveTruth: "v", knownFacts: [] },
    legalBasis: "l", jurisprudence: "j", admiteJuri: false, difficulty: "medio",
  } as any);
  const sessionId = await db.createSession({
    userId: 1, trialId, userRole, status: "em_andamento", instancia: area === "stf_constitucional" ? "terceira" : "primeira",
  } as any);
  await db.createParticipant({ sessionId, role: userRole, name: "Pessoa Usuária", description: userRole === "ministro" ? "[RELATOR]" : "", isUser: true } as any);
  for (const [role, name, description = ""] of cast) {
    await db.createParticipant({ sessionId, role, name, description, isUser: false } as any);
  }
  return sessionId;
}
const say = (sessionId: number, role: string, senderName: string, content: string, isAI = true) =>
  db.createMessage({ sessionId, role, senderName, content, isAI } as any);
const speeches = async (id: number) => (await db.getSessionMessages(id)).filter(m => m.role !== "sistema").map(m => m.content);

const CAST: Array<[string, string]> = [
  ["juiz", "Helena Prado"], ["promotor", "Bruno Salles"], ["testemunha", "Carla Nunes"], ["perito", "Davi Rocha"],
];

beforeEach(() => {
  ai.calls = 0;
  ai.speech = STUCK;
  ai.reply = { action: "fala", speakerRole: "promotor", speakerName: "Bruno Salles", targetRole: null, content: "fala", speech: STUCK };
});

describe("Continuar não entra em looping", () => {
  it("com IA que só repete, a audiência avança até a sentença", async () => {
    const id = await session("advogado_defesa", "penal", CAST);
    for (let i = 0; i < 18; i++) await say(id, i % 2 ? "testemunha" : "perito", i % 2 ? "Carla Nunes" : "Davi Rocha", `Ponto número ${i} sobre o assunto${i} diferente${i} tratado${i}`);
    for (let i = 0; i < 4; i++) await caller.message.continuar({ sessionId: id });
    const all = await speeches(id);
    expect(all.filter(text => text === STUCK).length).toBeLessThanOrEqual(2); // fala + sentença simulada
    expect((await db.getSessionById(id))?.status).toBe("concluido");
  });

  it("no começo, quem preside chama outro participante", async () => {
    const id = await session("advogado_defesa", "penal", CAST);
    await say(id, "promotor", "Bruno Salles", STUCK);
    await caller.message.continuar({ sessionId: id });
    expect((await speeches(id)).at(-1)).toMatch(/passo a palavra a (Carla Nunes|Davi Rocha)/);
  });

  it("se a palavra é do usuário, avisa; no toque seguinte, segue sem ele", async () => {
    const id = await session("juiz", "penal", [["promotor", "Bruno Salles"], ["advogado_defesa", "Lia Torres"]]);
    await say(id, "juiz", "Pessoa Usuária", "Está aberta a sessão.", false);
    ai.reply = { ...ai.reply, action: "passar_palavra", speakerRole: "promotor", targetRole: "usuario" };
    const first: any = await caller.message.continuar({ sessionId: id });
    expect(first).toMatchObject({ waitingForUser: true });
    expect(first.notice).toContain("sua vez");
    expect(await speeches(id)).toHaveLength(1);
    await caller.message.continuar({ sessionId: id });
    expect(await speeches(id)).toHaveLength(2);
  });

  it.each(["concluido", "sentenciado"] as const)("julgamento %s não gera outra sentença", async status => {
    const id = await session("advogado_defesa", "penal", CAST);
    await say(id, "juiz", "Helena Prado", "Sentença proferida.");
    await db.updateSessionStatus(id, status, "ok");
    expect(await caller.message.continuar({ sessionId: id })).toMatchObject({ waitingForUser: true });
    expect(ai.calls).toBe(0);
  });
});

describe("votação do STF", () => {
  it("cada ministro vota uma vez, avisa que falta o usuário e proclama", async () => {
    const ministers = Array.from({ length: 10 }, (_, i): [string, string, string] => [
      "ministro", `Ministro ${"ABCDEFGHIJ"[i].repeat(5)}`, i === 0 ? "[PRESIDENTE]" : "[VOGAL]",
    ]);
    const id = await session("ministro", "stf_constitucional", ministers);
    for (let i = 0; i < 3; i++) await say(id, "ministro", ministers[i + 1][1], `Debate ${i}`);
    await say(id, "ministro", ministers[0][1], "Encerro os debates. Passo à votação.");
    const vote = "[VOTO] Voto pela procedência da ação.";
    ai.speech = vote;
    ai.reply = { action: "fala", speakerRole: "ministro", speakerName: ministers[1][1], targetRole: null, content: "voto", speech: vote };

    for (let i = 0; i < 10; i++) await caller.message.continuar({ sessionId: id });
    const votes = await db.getSTFVotes(id);
    expect(new Set(votes.map(v => v.ministerName)).size).toBe(10);

    const waiting: any = await caller.message.continuar({ sessionId: id });
    expect(waiting.notice).toContain("Falta o seu");
    await caller.message.continuar({ sessionId: id });
    expect((await db.getSessionById(id))?.status).toBe("concluido");
  });
});
