import { describe, expect, it } from "vitest";
import {
  buildUnifiedHearingPrompt,
  parseUnifiedHearingResponse,
  UNIFIED_HEARING_RESPONSE_FORMAT,
} from "./unified-hearing";

const validJson = {
  action: "pergunta",
  speakerRole: "promotor",
  speakerName: "Dra. Ana Ribeiro",
  targetRole: "testemunha",
  content: "O promotor questiona a testemunha sobre o horário dos fatos.",
  speech: "Testemunha, a senhora confirma que o fato ocorreu às 20h?",
};

describe("Geração unificada Diretor + fala", () => {
  it("monta um prompt com o contexto do Diretor e a lista de participantes de IA", () => {
    const prompt = buildUnifiedHearingPrompt({
      directorPrompt: "Você é o DIRETOR DE AUDIÊNCIA de um simulador. CASO: homicídio.",
      participants: [
        { name: "Dra. Ana Ribeiro", role: "promotor" },
        { name: "Dr. Juiz Teste", role: "juiz", isUser: true },
      ],
      userRole: "juiz",
      userName: "Dr. Juiz Teste",
    });

    expect(prompt).toContain("DIRETOR DE AUDIÊNCIA de um simulador");
    expect(prompt).toContain("- Dra. Ana Ribeiro | role: promotor");
    expect(prompt).not.toContain("- Dr. Juiz Teste | role: juiz");
    expect(prompt).toContain("NUNCA escreva fala, pensamento ou resposta por ele");
    expect(prompt).toContain('"speech"');
  });

  it("declara um schema estrito com todos os campos obrigatórios", () => {
    const schema = UNIFIED_HEARING_RESPONSE_FORMAT.json_schema.schema as any;
    expect(schema.required).toEqual([
      "action",
      "speakerRole",
      "speakerName",
      "targetRole",
      "content",
      "speech",
    ]);
    expect(schema.additionalProperties).toBe(false);
  });

  it("aceita JSON puro, com markdown ou com texto ao redor", () => {
    for (const raw of [
      JSON.stringify(validJson),
      "```json\n" + JSON.stringify(validJson) + "\n```",
      "Aqui está a resposta:\n" + JSON.stringify(validJson) + "\nEspero ter ajudado.",
    ]) {
      const result = parseUnifiedHearingResponse(raw);
      expect(result).not.toBeNull();
      expect(result?.decision.action).toBe("pergunta");
      expect(result?.decision.speakerRole).toBe("promotor");
      expect(result?.decision.targetRole).toBe("testemunha");
      expect(result?.speech).toBe(validJson.speech);
      expect(result?.speakerName).toBe("Dra. Ana Ribeiro");
    }
  });

  it("aceita o formato de conteúdo em arrays de texto (providers OpenAI-compatible)", () => {
    const result = parseUnifiedHearingResponse([
      { type: "text", text: JSON.stringify(validJson) },
    ]);
    expect(result?.speech).toBe(validJson.speech);
  });

  it("rejeita resposta sem fala — cai no fluxo de duas chamadas", () => {
    const result = parseUnifiedHearingResponse(
      JSON.stringify({ ...validJson, speech: undefined }),
    );
    expect(result).toBeNull();
  });

  it("rejeita fala curta demais ou que contém o próprio JSON", () => {
    expect(parseUnifiedHearingResponse(JSON.stringify({ ...validJson, speech: "Oi" }))).toBeNull();
    expect(
      parseUnifiedHearingResponse(
        JSON.stringify({ ...validJson, speech: '{"action":"fala","speech":"teste longo o suficiente"}' }),
      ),
    ).toBeNull();
  });

  it("rejeita texto que não é JSON e decisão padrão de fallback", () => {
    expect(parseUnifiedHearingResponse("Senhor Presidente, registro minha manifestação.")).toBeNull();
    expect(
      parseUnifiedHearingResponse(
        JSON.stringify({
          action: "fala",
          speakerRole: null,
          targetRole: null,
          content: "Prosseguir com o julgamento.",
          speech: "Texto longo o suficiente para ser considerado uma fala válida.",
        }),
      ),
    ).toBeNull();
  });

  it("rejeita silêncio — ele continua no fluxo clássico de duas chamadas", () => {
    const result = parseUnifiedHearingResponse(
      JSON.stringify({
        action: "silencio",
        speakerRole: null,
        targetRole: null,
        content: "Nenhum novo acontecimento relevante neste momento.",
        speech: "",
      }),
    );
    expect(result).toBeNull();
  });
});
