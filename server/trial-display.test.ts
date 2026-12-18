import { describe, expect, it } from "vitest";
import { displayText, messageScrollKey, publicNarrative, shouldAutoScrollMessages } from "../client/src/lib/trial";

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

  it("não rola de novo quando o polling devolve as mesmas mensagens", () => {
    const first = messageScrollKey([{ id: 1 }, { id: 2 }]);
    const polledAgain = messageScrollKey([{ id: 1 }, { id: 2 }]);
    const withNewMessage = messageScrollKey([{ id: 1 }, { id: 2 }, { id: 3 }]);

    expect(polledAgain).toBe(first);
    expect(shouldAutoScrollMessages(first, polledAgain, true)).toBe(false);
    expect(shouldAutoScrollMessages(first, withNewMessage, true)).toBe(true);
    expect(shouldAutoScrollMessages(first, withNewMessage, false)).toBe(false);
    expect(shouldAutoScrollMessages(null, first, false)).toBe(true);
  });

  it("transforma apenas valores primitivos em texto", () => {
    expect(displayText("Descrição")).toBe("Descrição");
    expect(displayText(42)).toBe("42");
    expect(displayText({ perigoso: true })).toBe("");
    expect(displayText(undefined)).toBe("");
  });
});
