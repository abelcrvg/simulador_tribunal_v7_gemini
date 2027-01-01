import { beforeEach, describe, expect, it, vi } from "vitest";

const ai = vi.hoisted(() => ({ byName: {} as Record<string, any>, text: "", prompts: [] as string[] }));
vi.mock("./_core/llm", () => ({
  invokeLLM: vi.fn(async (req: any) => {
    ai.prompts.push(req.messages.at(-1).content);
    const name = req.response_format?.json_schema?.name;
    return { choices: [{ message: { content: name ? JSON.stringify(ai.byName[name] ?? {}) : ai.text } }] };
  }),
}));

import { buildCareer, winnerOf } from "./ai/career";
import { fullHistory, refreshMemory, withMemory } from "./ai/memory";
import { formatHistoryForAI } from "./ai/history-format";
import { surpriseDue } from "./ai/surprise";
import * as db from "./db";
import { appRouter } from "./routers";

const as = (id: number) => appRouter.createCaller({ user: { id, openId: `t${id}`, name: "Teste", role: "user" }, req: {}, res: {} } as any);
const caller = as(1);

async function hearing(userRole: string, area = "furto", userId = 1) {
  const trialId = await db.createTrial({
    title: "Caso do Relógio", area, description: "d", facts: { publicNarrative: "fato público", objectiveTruth: "SEGREDO", knownFacts: [] },
    legalBasis: "l", jurisprudence: "j", admiteJuri: false, difficulty: "medio",
  } as any);
  const id = await db.createSession({ userId, trialId, userRole, status: "em_andamento", instancia: "primeira" } as any);
  await db.createParticipant({ sessionId: id, role: userRole, name: "Pessoa Usuária", description: "", isUser: true } as any);
  for (const [role, name] of [["juiz", "Helena Prado"], ["promotor", "Bruno Salles"], ["advogado_defesa", "Lia Torres"], ["testemunha", "Carla Nunes"]]) {
    if (role !== userRole) await db.createParticipant({ sessionId: id, role, name, description: "", isUser: false } as any);
  }
  return { id, trialId };
}
const fill = async (sessionId: number, n: number, from = 0) => {
  for (let i = from; i < from + n; i++) await db.createMessage({ sessionId, role: "promotor", senderName: "Bruno Salles", isAI: true, content: `Fala numero${i} com assunto${i} proprio${i}` } as any);
};
/** O fato novo depende do número da sessão: cria até uma que o receba. */
async function surprising(role: string) {
  for (;;) {
    const h = await hearing(role);
    if (h.id % 3) return h;
  }
}

beforeEach(() => {
  ai.prompts = [];
  ai.text = "Resumo fiel da audiência, com nomes e respostas importantes registradas pelo escrivão do tribunal até este momento.";
  ai.byName = {
    surpresa_audiencia: { titulo: "Vídeo da loja", descricao: "Mostra a saída.", falaPedido: "Peço a juntada do vídeo.", falaContraria: "Somos contra." },
    decisao_surpresa: { admitir: true, fala: "Aceito o vídeo." },
    resposta_acordo: { resposta: "aceitar", termosFinais: "TERMOS TROCADOS", fala: "Aceitamos.", juizAprova: true, falaJuiz: "Aprovo." },
    conciliacao: { acordo: true, termos: "Pagar R$ 500.", falaAcusacao: "Concordo.", falaDefesa: "Também." },
  };
});

describe("memória", () => {
  it("resume falas antigas, mantém as 10 recentes e os registros dos autos", async () => {
    const { id } = await hearing("advogado_defesa");
    await db.createMessage({ sessionId: id, role: "sistema", senderName: "Registro dos autos", content: "PROVA ACEITA", isAI: true } as any);
    await fill(id, 24);
    await refreshMemory(id);
    expect(ai.prompts).toHaveLength(0);
    await fill(id, 1, 24);
    await refreshMemory(id);
    const session = await db.getSessionById(id);
    const text = formatHistoryForAI(withMemory(session, await db.getSessionMessages(id)));
    expect(text).toContain("Resumo fiel");
    expect(text).toContain("PROVA ACEITA");
    expect(text).not.toContain("numero14 ");
    expect(text).toContain("numero15 ");
    expect(text).toContain("numero24 ");
    expect(fullHistory(session, await db.getSessionMessages(id))).toContain("numero0 ");
    await fill(id, 15, 25); // 25 falas fora do resumo
    await refreshMemory(id);
    expect(ai.prompts.at(-1)).toContain("Resumo fiel");
    expect(ai.prompts.at(-1)).not.toContain("numero14 ");
  });
});

describe("fato novo", () => {
  it("juiz de IA decide no toque seguinte e a prova entra no caso", async () => {
    const { id, trialId } = await surprising("advogado_defesa");
    await fill(id, 11);
    expect((await caller.message.continuar({ sessionId: id }) as any).notice).toContain("fato novo");
    expect(await db.getTrialEvidences(trialId)).toHaveLength(0);
    expect(ai.prompts.join()).not.toContain("SEGREDO");
    await caller.message.continuar({ sessionId: id });
    expect((await db.getTrialEvidences(trialId)).map(e => e.title)).toEqual(["Vídeo da loja"]);
    const session = await db.getSessionById(id);
    expect(session!.surpresa.status).toBe("admitida");
    expect(surpriseDue(session, 11)).toBe(false);
  });

  it("juiz usuário decide; recusada, não vira prova", async () => {
    const { id, trialId } = await surprising("juiz");
    await fill(id, 11);
    await caller.message.continuar({ sessionId: id });
    expect((await caller.message.continuar({ sessionId: id }) as any).notice).toContain("Decida");
    await expect(as(2).agreement.decideSurprise({ sessionId: id, admitir: true })).rejects.toThrow("Acesso negado");
    await caller.agreement.decideSurprise({ sessionId: id, admitir: false });
    expect(await db.getTrialEvidences(trialId)).toHaveLength(0);
    await expect(caller.agreement.decideSurprise({ sessionId: id, admitir: true })).rejects.toThrow("Não há fato novo");
  });
});

describe("acordo", () => {
  it("aceito, vale o que o usuário propôs; encerra e não admite recurso", async () => {
    const { id } = await hearing("advogado_defesa");
    await caller.agreement.act({ sessionId: id, action: "propor", termos: "Devolver o relógio em 5 dias." });
    const session = await db.getSessionById(id);
    expect(session!.status).toBe("concluido");
    expect(JSON.parse(session!.decisionDetails!).dispositivo).toBe("Devolver o relógio em 5 dias.");
    await expect(caller.appeal.create({ sessionId: id })).rejects.toThrow("acordo");
  });

  it("contraproposta pode ser aceita; juiz pode negar; três tentativas no máximo", async () => {
    const { id } = await hearing("promotor");
    ai.byName.resposta_acordo = { resposta: "contraproposta", termosFinais: "Serviço por 6 meses.", fala: "Proponho menos.", juizAprova: false, falaJuiz: "Ilegal, nego." };
    const propose = () => caller.agreement.act({ sessionId: id, action: "propor", termos: "Serviço por 12 meses." });
    expect((await propose()).status).toBe("contraproposta");
    expect((await caller.agreement.act({ sessionId: id, action: "aceitar" })).status).toBe("recusado");
    expect((await db.getSessionById(id))!.decisionDetails).toBeFalsy();
    await propose();
    await propose();
    await caller.agreement.act({ sessionId: id, action: "recusar" });
    await expect(propose()).rejects.toThrow("três vezes");
  });

  it("juiz concilia e aprova; crime violento não admite", async () => {
    const { id } = await hearing("juiz", "civil");
    expect((await caller.agreement.act({ sessionId: id, action: "conciliar" })).status).toBe("aguardando_juiz");
    await caller.agreement.act({ sessionId: id, action: "homologar" });
    expect(JSON.parse((await db.getSessionById(id))!.decisionDetails!).dispositivo).toBe("Pagar R$ 500.");
    const { id: murder } = await hearing("juiz", "homicidio");
    await expect(caller.agreement.act({ sessionId: murder, action: "conciliar" })).rejects.toThrow("não permite");
  });

  it("falha da IA não deixa nada pela metade", async () => {
    const { id } = await hearing("advogado_defesa");
    ai.byName.resposta_acordo = {};
    await expect(caller.agreement.act({ sessionId: id, action: "propor", termos: "Devolver o relógio." })).rejects.toThrow();
    expect(await db.getSessionMessages(id)).toHaveLength(0);
  });
});

it("decisão anulada abre um só novo julgamento, com outro juiz, e o texto traz tudo", async () => {
  const { id } = await hearing("advogado_defesa");
  await db.updateSessionDecision(id, JSON.stringify({ veredicto: "culpado", dispositivo: "Pena." }), "sentenciado");
  const { sessionId: tj, appealId } = await caller.appeal.create({ sessionId: id });
  await expect(caller.appeal.retrial({ sessionId: tj })).rejects.toThrow("anulada");
  await db.updateAppeal(appealId, { decisao: "anular", ementa: "Testemunha não foi ouvida." });
  await db.updateSessionDecision(tj, JSON.stringify({ veredicto: "decisão anulada" }), "sentenciado");
  const { sessionId: novo } = await caller.appeal.retrial({ sessionId: tj });
  expect((await caller.appeal.retrial({ sessionId: tj })).sessionId).toBe(novo);
  expect(await db.getSessionById(novo)).toMatchObject({ instancia: "primeira", userRole: "advogado_defesa" });
  const people = await db.getSessionParticipants(novo);
  expect(people.find(p => p.role === "juiz")!.name).not.toBe("Helena Prado");
  expect(people.some(p => p.name === "Carla Nunes")).toBe(true);
  expect(formatHistoryForAI(await db.getSessionMessages(novo))).toContain("Testemunha não foi ouvida.");
  const { filename, text } = await caller.career.exportText({ sessionId: tj });
  expect(filename).toBe("caso-do-relogio.txt");
  for (const part of ["1ª INSTÂNCIA —", "TRIBUNAL DE JUSTIÇA", "NOVO JULGAMENTO"]) expect(text).toContain(part);
  expect(text).not.toContain("SEGREDO");
  await expect(as(2).career.exportText({ sessionId: tj })).rejects.toThrow("Acesso negado");
});

it("carreira conta vitórias, recursos e acordos", () => {
  expect(winnerOf({ verdict: "Analiso... Julgo procedente a denúncia e condeno o réu; fica absolvido de outro crime." })).toBe("acusacao");
  expect(winnerOf({ decisionDetails: '{"veredicto":"improcedente"}' })).toBe("defesa");
  const s = (id: number, userRole: string, extra: any) => ({ id, trialId: 1, userRole, instancia: "primeira", ...extra });
  const career = buildCareer([
    s(1, "advogado_defesa", { decisionDetails: '{"veredicto":"culpado"}' }),
    s(2, "advogado_defesa", { decisionDetails: "{}", instancia: "segunda", appealId: 9 }),
    s(3, "juiz", { decisionDetails: '{"veredicto":"culpado"}' }),
    s(4, "promotor", { decisionDetails: "{}", acordo: { status: "homologado" } }),
    s(5, "promotor", {}),
    s(6, "desembargador", { decisionDetails: "{}", instancia: "segunda", appealId: 10 }),
    s(7, "juiz", { decisionDetails: "{}" }),
  ], [{ id: 9, sessionId: 1, recorrente: "defesa", decisao: "reformar" }, { id: 10, sessionId: 3, decisao: "manter" }, { id: 11, sessionId: 7, decisao: "anular" }], new Map());
  expect(career.total).toEqual({ vitorias: 1, derrotas: 1, acordos: 1, julgados: 3, mantidas: 1, derrubadas: 0 });
  expect(career).toMatchObject({ xp: 10 + 40 + 35 + 20 + 20 + 20, nivel: "Em ascensão", dificuldade: "medio" });
});
