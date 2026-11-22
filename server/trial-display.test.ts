import { describe, expect, it } from "vitest";
import { displayText, publicNarrative } from "../client/src/lib/trial";

describe("helpers de exibição do caso", () => {
  it("aceita fatos como texto simples", () => {
    expect(publicNarrative({ facts: "Narrativa pública." })).toBe("Narrativa pública.");
  });

  it("exibe apenas a narrativa pública quando facts é objeto", () => {
    const trial = {
      facts: {
        publicNarrative: "Versão conhecida pelas partes.",
        objectiveTruth: "Segredo que não deve vazar.",
        knownFacts: [{ role: "reu", facts: "Parcial" }],
      },
    };

    expect(publicNarrative(trial)).toBe("Versão conhecida pelas partes.");
    expect(publicNarrative(trial)).not.toContain("Segredo");
  });

  it("não quebra com fatos ausentes ou inválidos", () => {
    expect(publicNarrative(null)).toBe("");
    expect(publicNarrative({})).toBe("");
    expect(publicNarrative({ facts: 123 })).toBe("");
  });

  it("transforma apenas valores primitivos em texto", () => {
    expect(displayText("Descrição")).toBe("Descrição");
    expect(displayText(42)).toBe("42");
    expect(displayText({ perigoso: true })).toBe("");
    expect(displayText(undefined)).toBe("");
  });
});
