import { describe, expect, it } from "vitest";
import {
  buildSTFVotingDirective,
  collectSTFVotes,
  createSTFVoteFromSpeech,
  inferPosition,
  mergeSTFVotes,
  stfDecisionKind,
  stfPresidencyOf,
  stfProclamationRequested,
  stfResultLabels,
  stfStageOf,
  stfVotingRequested,
  tallySTFVotes,
} from "./stf";

describe("votos estruturados do STF", () => {
  it("extrai cargo, posição e tese da fala do ministro", () => {
    const vote = createSTFVoteFromSpeech({
      speech: "[VOTO] Voto pela procedência da ação. [TESE] A reserva de jurisdição exige autorização judicial prévia.",
      participant: {
        name: "Ministro Aureliano Bastos",
        description: "[PRESIDENTE] Presidente do STF.",
        isUser: false,
      },
      messageId: 42,
    });

    expect(vote).not.toBeNull();
    expect(vote?.position).toBe("procedente");
    expect(vote?.office).toBe("presidente");
    expect(vote?.tese).toContain("reserva de jurisdição");
    expect(vote?.origin).toBe("voto");
    expect(vote?.messageId).toBe(42);
  });

  it("reconhece pedido de vista e divergência", () => {
    const vista = createSTFVoteFromSpeech({
      speech: "Peço vista dos autos para melhor apreciação.",
      participant: { name: "Ministra Clara Villela", description: "[VOGAL] Vogal." },
    });
    expect(vista?.vista).toBe(true);

    const divergencia = createSTFVoteFromSpeech({
      speech: "[DIVERGÊNCIA] Voto pela improcedência, com modulação.",
      participant: { name: "Ministro Otávio Ribeiro", description: "[VOGAL] Vogal." },
    });
    expect(divergencia?.divergencia).toBe(true);
    expect(divergencia?.origin).toBe("divergencia");
  });

  it("não registra voto quando a fala não manifesta posição", () => {
    const vote = createSTFVoteFromSpeech({
      speech: "Cumprimento o Relator pela leitura do relatório.",
      participant: { name: "Ministro Sérgio Portela", description: "[VOGAL] Vogal." },
    });
    expect(vote).toBeNull();
  });

  it("prefere o voto estruturado ao inferido e não duplica ministros", () => {
    const structured = createSTFVoteFromSpeech({
      speech: "[VOTO] Procedente. [TESE] Tese fixada pelo Plenário.",
      participant: { name: "Ministro Aureliano Bastos", description: "[PRESIDENTE] Presidente." },
    })!;

    const votes = collectSTFVotes(
      [{ role: "ministro", senderName: "Ministro Aureliano Bastos", content: "[VOTO] Procedente." }],
      [{ name: "Ministro Aureliano Bastos", role: "ministro" }],
      [structured],
    );

    expect(votes).toHaveLength(1);
    expect(votes[0].office).toBe("presidente");
    expect(votes[0].tese).toContain("Tese fixada");
  });

  it("mescla votos inferidos de ministros ainda não registrados", () => {
    const merged = mergeSTFVotes(
      [{ ministerName: "A", isUser: false, position: "procedente", origin: "voto", excerpt: "" }],
      [{ ministerName: "B", isUser: false, position: "improcedente", origin: "inferido", excerpt: "" }],
    );
    expect(merged.map(v => v.ministerName)).toEqual(["A", "B"]);
  });

  it("resolve 'acompanho/divirjo o relator' pela posição do relator", () => {
    expect(inferPosition("Acompanho integralmente o Relator.", "procedente")).toBe("procedente");
    expect(inferPosition("Divirjo do Relator.", "procedente")).toBe("improcedente");
    expect(inferPosition("Acompanho o Relator.", "improcedente")).toBe("improcedente");
    expect(inferPosition("Divirjo do Relator.", "parcial")).toBe("parcial");
  });

  it("não conta pedido de vista como voto e bloqueia a proclamação", () => {
    const votes = [
      createSTFVoteFromSpeech({
        speech: "[VOTO] Voto pela procedência da ADI.",
        participant: { name: "Ministro Relator", description: "[RELATOR] Relator.", isUser: true },
      })!,
      createSTFVoteFromSpeech({
        speech: "[VISTA] Peço vista dos autos para melhor exame.",
        participant: { name: "Ministra Clara Villela", description: "[VOGAL] Vogal." },
      })!,
    ];

    const tally = tallySTFVotes(votes);
    expect(tally.total).toBe(1);
    expect(tally.procedente).toBe(1);
    expect(tally.vistas).toBe(1);
    expect(tally.vistaPendente).toBe(true);
    expect(tally.podeProclamar).toBe(false);

    const semVista = tallySTFVotes(votes.filter(v => !v.vista));
    expect(semVista.podeProclamar).toBe(false); // 1 voto < maioria de 6
  });

  it("permite proclamar quando há maioria e nenhuma vista pendente", () => {
    const votes = Array.from({ length: 6 }, (_, i) =>
      createSTFVoteFromSpeech({
        speech: "[VOTO] Voto pela procedência da ADI.",
        participant: { name: `Ministro ${i + 1}`, description: "[VOGAL] Vogal." },
      })!,
    );
    const tally = tallySTFVotes(votes);
    expect(tally.total).toBe(6);
    expect(tally.majorityReached).toBe(true);
    expect(tally.winningPosition).toBe("procedente");
    expect(tally.podeProclamar).toBe(true);
  });

  it("usa rótulos corretos por tipo de ação", () => {
    expect(stfDecisionKind({ title: "ADI 9999", area: "stf_constitucional" })).toBe("controle");
    expect(stfDecisionKind({ title: "RE 123 — Repercussão Geral" })).toBe("repercussao");
    expect(stfDecisionKind({ title: "HC 456" })).toBe("habeas");

    expect(stfResultLabels("controle").procedente).toBe("Procedentes");
    expect(stfResultLabels("repercussao").procedente).toBe("Provimentos");
    expect(stfResultLabels("habeas").procedente).toBe("Concessões da ordem");
  });

  it("injeta placar em tempo real e obrigação de voto no prompt da IA", () => {
    const votes = [
      createSTFVoteFromSpeech({
        speech: "[VOTO] Voto pela procedência da ADI.",
        participant: { name: "Ministro Relator", description: "[RELATOR] Relator.", isUser: true },
      })!,
    ];
    const tally = tallySTFVotes(votes);
    const directive = buildSTFVotingDirective({
      votes,
      tally,
      relatorName: "Ministro Relator",
      labels: stfResultLabels("controle"),
      stage: "votacao",
    });

    expect(directive).toContain("Votos computados: 1/11");
    expect(directive).toContain("Ministro Relator (você): procedente");
    expect(directive).toContain("você DEVE votar nesta fala");
    expect(directive).toContain("[VISTA] Peço vista dos autos");
    expect(directive).toContain("Maioria necessária: 6");
  });

  it("segue o rito: relatório, sustentações, debate e só depois votação", () => {
    const presidency = { presidentName: "Ministro Aureliano Bastos" };

    expect(stfStageOf([{ role: "ministro", content: "Declaro aberta a sessão." }], presidency)).toBe("relatorio");

    expect(stfStageOf([
      { role: "ministro", content: "Passo ao relatório." },
      { role: "promotor", content: "Sustentação do PGR." },
    ], presidency)).toBe("sustentacoes");

    expect(stfStageOf([
      { role: "ministro", content: "Passo ao relatório." },
      { role: "promotor", content: "Sustentação do PGR." },
      { role: "assistente_acusacao", content: "Sustentação da AGU." },
      { role: "advogado_defesa", content: "Sustentação da tribuna." },
      { role: "ministro", content: "Pergunto ao PGR sobre a tese." },
      { role: "ministro", content: "Concedo o aparte." },
    ], presidency)).toBe("debate");

    expect(stfStageOf([
      {
        role: "ministro",
        senderName: "Ministro Aureliano Bastos",
        isAI: true,
        content: "Debate encerrado. Passo à votação.",
      },
    ], presidency)).toBe("votacao");

    expect(stfStageOf([
      { role: "ministro", content: "[VOTO] Voto pela procedência." },
    ], presidency)).toBe("votacao");
  });

  it("pedido do Relator NÃO abre a votação — somente a Presidência abre", () => {
    const presidency = { presidentName: "Ministro Aureliano Bastos" };
    const pedido = [{
      role: "ministro",
      senderName: "Ministro Relator",
      isAI: false,
      content: "[PEDIDO DE VOTAÇÃO]: Senhor Presidente, encerrado o debate, solicito que se proceda à votação.",
    }];

    expect(stfVotingRequested(pedido)).toBe(true);
    expect(stfStageOf(pedido, presidency)).toBe("relatorio");

    // Mesmo que o Relator escreva a frase declarativa, ela não vale.
    expect(stfStageOf([{
      role: "ministro",
      senderName: "Ministro Relator",
      isAI: false,
      content: "Passo à votação.",
    }], presidency)).toBe("relatorio");

    expect(stfStageOf([{
      role: "ministro",
      senderName: "Ministro Aureliano Bastos",
      isAI: true,
      content: "Encerrada a instrução. Passo à votação.",
    }], presidency)).toBe("votacao");
  });

  it("identifica que o usuário é Relator, não Presidente", () => {
    const presidency = stfPresidencyOf([
      { name: "Ministro Relator", role: "ministro", isUser: true, description: "[RELATOR] Relator." },
      { name: "Ministro Aureliano Bastos", role: "ministro", isUser: false, description: "[PRESIDENTE] Presidente." },
      { name: "Ministra Heloísa Camargo", role: "ministro", isUser: false, description: "[VICE-PRESIDENTE] Vice." },
    ]);

    expect(presidency.presidentName).toBe("Ministro Aureliano Bastos");
    expect(presidency.vicePresidentName).toBe("Ministra Heloísa Camargo");
    expect(presidency.userIsPresident).toBe(false);
    expect(stfProclamationRequested([
      { content: "[PEDIDO DE PROCLAMAÇÃO]: solicito a proclamação do acórdão." },
    ])).toBe(true);
  });

  it("não obriga a IA a votar durante o debate", () => {
    const votes = [
      createSTFVoteFromSpeech({
        speech: "[VOTO] Voto pela procedência da ADI.",
        participant: { name: "Ministro Relator", description: "[RELATOR] Relator.", isUser: true },
      })!,
    ];
    const debateDirective = buildSTFVotingDirective({
      votes,
      tally: tallySTFVotes(votes),
      relatorName: "Ministro Relator",
      labels: stfResultLabels("controle"),
      stage: "debate",
    });

    expect(debateDirective).toContain("A votação AINDA NÃO FOI ABERTA");
    expect(debateDirective).toContain("NÃO vote ainda");
    expect(debateDirective).toContain('"Passo à votação."');
    expect(debateDirective).not.toContain("você DEVE votar nesta fala");
  });
});
