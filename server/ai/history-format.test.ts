import { describe, expect, it } from "vitest";
import {
  DEBATE_MEMORY_RULE,
  formatHistoryForAI,
  formatMessageForAI,
  HISTORY_RULES,
} from "./history-format";
import { buildHearingDirectorPrompt } from "./hearing-director";

describe("formatação do histórico com origem explícita", () => {
  const messages = [
    { role: "sistema", content: "Instrução técnica que não é fala." },
    {
      role: "ministro",
      senderName: "Ministro Relator",
      isAI: false,
      content: "Sustento a procedência da ação.",
    },
    {
      role: "ministro",
      senderName: "Ministro Aureliano Bastos",
      isAI: true,
      content: "Divirjo do Relator.",
    },
    { role: "ministro", senderName: "", content: "" },
  ];

  it("distingue fala real do usuário de fala de personagem IA com a mesma role", () => {
    const history = formatHistoryForAI(messages);

    expect(history).toContain(
      "**Ministro Relator (USUÁRIO — fala real, ministro)**: Sustento a procedência da ação.",
    );
    expect(history).toContain(
      "**Ministro Aureliano Bastos (IA — personagem ministro)**: Divirjo do Relator.",
    );
    expect(history).not.toContain("Instrução técnica");
    expect(history).not.toContain("**ministro**:");
  });

  it("limita o histórico sem perder a origem", () => {
    const history = formatHistoryForAI(messages, 1);

    expect(history).toContain("Ministro Aureliano Bastos (IA — personagem ministro)");
    expect(history).not.toContain("Ministro Relator (USUÁRIO");
  });

  it("rotula uma mensagem avulsa", () => {
    expect(formatMessageForAI(messages[1])).toBe(
      "**Ministro Relator (USUÁRIO — fala real, ministro)**: Sustento a procedência da ação.",
    );
  });

  it("proíbe atribuição inventada sem engessar a fala", () => {
    expect(HISTORY_RULES).toContain(
      'Só atribua ao usuário o que aparece em fala marcada como "(USUÁRIO — fala real)"',
    );
    expect(HISTORY_RULES).toContain("Evite repetir a mesma tese ou pergunta");
    expect(DEBATE_MEMORY_RULE).toContain("CONTINUIDADE DO DEBATE");
    expect(HISTORY_RULES).not.toContain("ETIQUETAS DE ORIGEM");
    expect(HISTORY_RULES).not.toContain("não consta dos autos");
  });

  it("entrega rótulos e regras ao Diretor de Audiência", () => {
    const prompt = buildHearingDirectorPrompt({
      trial: { title: "ADI", area: "stf_constitucional" },
      participants: [],
      messages,
      evidences: [],
      userRole: "ministro",
      userName: "Ministro Relator",
    });

    expect(prompt).toContain("USUÁRIO — fala real");
    expect(prompt).toContain("IA — personagem ministro");
    expect(prompt).toContain("QUEM DISSE O QUÊ");
    expect(prompt).toContain("CONTINUIDADE DO DEBATE");
    expect(prompt).toContain("RITO PROCESSUAL X LIBERDADE CÊNICA");
  });
});
