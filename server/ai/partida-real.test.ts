import { describe, expect, it } from "vitest";
import { publicFacts, timelineDates } from "./case-facts";
import { collectSTFVotes, createSTFVoteFromSpeech, inferPosition } from "./stf";
import { asksForClarification, asksForPlaintiff, mentionsAGU, requestPart } from "./turn-taking";

// Defeitos encontrados no histórico de uma sessão real do STF (28/12/2026).
const minister = { name: "Thiago Almeida", role: "ministro", description: "[VOGAL] Vogal." };
const question =
  "A questão é central para a apreciação constitucional da Lei. A norma deve manter equilíbrio. Peço ao Promotor que detalhe como a norma afere a proporcionalidade.";

describe("votos do STF", () => {
  it("pergunta com a palavra constitucional não vira voto", () => {
    expect(createSTFVoteFromSpeech({ speech: question, participant: minister })).toBeNull();
    expect(collectSTFVotes([{ id: 1, role: "ministro", senderName: minister.name, content: question }], [minister])).toEqual([]);
  });

  it("descarta voto inferido errado já gravado em sessão antiga", () => {
    const stored = [{
      ministerName: minister.name, isUser: false, position: "improcedente" as const,
      origin: "inferido" as const, excerpt: "", messageId: 1, status: "votado" as const,
    }];
    expect(collectSTFVotes([{ id: 1, role: "ministro", senderName: minister.name, content: question }], [minister], stored)).toEqual([]);
  });

  it("o dispositivo vence as palavras da fundamentação", () => {
    expect(inferPosition("[VOTO] Voto pela IMPROCEDÊNCIA. A lei não é inconstitucional.")).toBe("improcedente");
    expect(inferPosition("[VOTO] Voto pela PROCEDÊNCIA PARCIAL da ação.")).toBe("parcial");
    expect(inferPosition("A lei preserva a validez. Julgo procedente o pedido.")).toBe("procedente");
  });

  it("continua aceitando voto dito sem marcador", () => {
    const vote = createSTFVoteFromSpeech({ speech: "Voto pela procedência da ação.", participant: minister });
    expect(vote).toMatchObject({ position: "procedente", status: "votado" });
  });
});

describe("quem responde", () => {
  it("separa o pedido do vocativo", () => {
    const part = requestPart("Senhor Bruno, a lei cria um fundo. Poderia o promotor esclarecer se é tributo?");
    expect(part).toContain("promotor");
    expect(part).not.toContain("Bruno");
    expect(requestPart("Peço ao promotor que elabore a justificativa. Estou à disposição.")).toContain("promotor");
    expect(requestPart("Senhor Promotor, gostaria que apresentasse os fundamentos.")).toContain("Promotor");
    expect(requestPart("Acompanho o raciocínio.")).toBe("");
  });

  it("reconhece quem propôs a ação e pedidos de explicação", () => {
    expect(asksForPlaintiff("Gostaria de ouvir aquele que colocou em pauta tudo isso.")).toBe(true);
    expect(asksForClarification("Poderia detalhar com palavras mais simples?")).toBe(true);
    expect(asksForClarification("Achei correto até o momento.")).toBe(false);
  });

  it("aguardar não é AGU", () => {
    expect(mentionsAGU("Aguardarei a sua manifestação.")).toBe(false);
    expect(mentionsAGU("Solicito à Advocacia‑Geral da União")).toBe(true);
  });
});

it("fatos em objeto viram texto, sem a verdade oculta", () => {
  expect(publicFacts({ publicNarrative: "Versão pública", objectiveTruth: "segredo" })).toBe("Versão pública");
  expect(timelineDates('{"events":[{"date":"15/04/2023","event":"Lei publicada"}]}')).toBe("- 15/04/2023: Lei publicada");
  expect(timelineDates("{quebrado")).toBe("");
});
