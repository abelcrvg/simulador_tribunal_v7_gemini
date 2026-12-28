/**
 * Regras do Plenário do STF usadas pelo simulador.
 *
 * O banco de participantes não tem coluna de cargo, então a função
 * institucional é gravada como uma tag no início de `description`:
 * [PRESIDENTE], [VICE-PRESIDENTE], [RELATOR] ou [VOGAL].
 * Nunca se basear apenas no nome — "Presidenta" e nomes fictícios quebrariam
 * a detecção.
 */

export type STFOffice = "presidente" | "vice-presidente" | "relator" | "vogal";

export const STF_TAGS: Record<STFOffice, string> = {
  presidente: "[PRESIDENTE]",
  "vice-presidente": "[VICE-PRESIDENTE]",
  relator: "[RELATOR]",
  vogal: "[VOGAL]",
};

export function stfOfficeOf(participant: {
  description?: string | null;
  name?: string | null;
}): STFOffice | null {
  const description = participant.description || "";
  for (const office of Object.keys(STF_TAGS) as STFOffice[]) {
    if (description.includes(STF_TAGS[office])) return office;
  }
  return null;
}

export function findSTFOffice<T extends { isUser?: boolean | null }>(
  participants: T[],
  office: STFOffice,
  includeUser = false,
): T | undefined {
  return participants.find(
    p => (includeUser || !p.isUser) && stfOfficeOf(p as any) === office,
  );
}

/** Quem preside a sessão — e se é o próprio usuário. Na configuração atual o
 * usuário é o Relator e a presidência pertence a uma IA; a função também
 * suporta a hipótese futura de o usuário assumir a presidência. */
export function stfPresidencyOf(participants: Array<{
  name?: string | null;
  isUser?: boolean | null;
  role?: string | null;
  description?: string | null;
}>) {
  const ministers = participants.filter(p => p.role === "ministro");
  const president =
    findSTFOffice(participants, "presidente", true) ||
    findSTFOffice(ministers, "presidente") ||
    ministers[0];
  const vice =
    findSTFOffice(participants, "vice-presidente", true) ||
    findSTFOffice(ministers, "vice-presidente") ||
    ministers.find(m => m !== president);

  return {
    presidentName: president?.name?.trim() || null,
    vicePresidentName: vice?.name?.trim() || null,
    userIsPresident: Boolean(president?.isUser && stfOfficeOf(president as any) === "presidente"),
  };
}

/** Nomes fictícios usados para completar as 10 cadeiras de IA quando o modelo
 * devolve menos participantes do que o solicitado. Nenhum é nome de ministro real. */
export const STF_FALLBACK_MINISTERS: Array<{
  office: STFOffice;
  name: string;
  description: string;
  personality: string;
}> = [
  { office: "presidente", name: "Ministro Aureliano Bastos", description: "[PRESIDENTE] Presidente do Supremo Tribunal Federal. Conduz a sessão, concede apartes e proclama o resultado.", personality: "Solenne, imparcial e rigoroso no regimento." },
  { office: "vice-presidente", name: "Ministra Heloísa Camargo", description: "[VICE-PRESIDENTE] Vice-Presidente do Supremo Tribunal Federal. Substitui a presidência e integra o Plenário.", personality: "Serena, precisa e atenta à coerência dos votos." },
  { office: "vogal", name: "Ministro Rafael Nogueira", description: "[VOGAL] Vogal do Plenário. Constitucionalista estrito, ênfase nas garantias fundamentais.", personality: "Técnico, fiel à literalidade da CF/88." },
  { office: "vogal", name: "Ministra Beatriz Alencar", description: "[VOGAL] Vogal do Plenário. Perfil garantista, proteção da dignidade humana.", personality: "Erudita, fluida, inclinada à interpretação evolutiva." },
  { office: "vogal", name: "Ministro Otávio Ribeiro", description: "[VOGAL] Vogal do Plenário. Consequencialista, atento à estabilidade institucional.", personality: "Pragmático, citando precedentes e impacto sistêmico." },
  { office: "vogal", name: "Ministra Clara Villela", description: "[VOGAL] Vogal do Plenário. Especialista em direito público e federalismo.", personality: "Analítica, discreta, firme na separação de poderes." },
  { office: "vogal", name: "Ministro Sérgio Portela", description: "[VOGAL] Vogal do Plenário. Ênfase na proporcionalidade e na razoabilidade.", personality: "Metódico, costuma propor modulação de efeitos." },
  { office: "vogal", name: "Ministra Luísa Andrade", description: "[VOGAL] Vogal do Plenário. Experiência em jurisdição constitucional e direitos sociais.", personality: "Empática, argumenta com princípios constitucionais." },
  { office: "vogal", name: "Ministro Henrique Salgado", description: "[VOGAL] Vogal do Plenário. Defesa da segurança jurídica e da autoridade das decisões.", personality: "Conservador no método, respeitador do stare decisis." },
  { office: "vogal", name: "Ministra Marta Coimbra", description: "[VOGAL] Vogal do Plenário. Foco em controle de constitucionalidade e súmulas vinculantes.", personality: "Precisa, objetiva, gosta de fixar teses." },
];

export const STF_MINISTERS_IA = STF_FALLBACK_MINISTERS.length; // 10
export const STF_TOTAL_SEATS = STF_MINISTERS_IA + 1; // 10 IA + usuário = 11
export const STF_MAJORITY = Math.floor(STF_TOTAL_SEATS / 2) + 1; // 6

export type STFPosition = "procedente" | "improcedente" | "parcial" | "indefinido";
export type STFVoteStatus = "votado" | "vista" | "sem_posicao";
export type STFAlignment = "acompanha" | "diverge" | "proprio";

export type STFVote = {
  ministerName: string;
  isUser: boolean;
  position: STFPosition;
  origin: "voto" | "divergencia" | "inferido";
  excerpt: string;
  office?: STFOffice | null;
  tese?: string | null;
  vista?: boolean;
  divergencia?: boolean;
  messageId?: number;
  /** vista e sem_posicao NÃO entram na contagem de votos nem na maioria. */
  status?: STFVoteStatus;
  /** Relacionamento com o voto do Relator, quando a fala disser isso. */
  alignment?: STFAlignment;
};

const PROCEDENTE_PATTERN = /\bprocedênc|\bprocedent|inconstitucional|\bacolh|\bdefer|\banul|\bderrub|\bviol(i|a|ou|ando)?\s+\S*\s+constitucional/i;
const IMPROCEDENTE_PATTERN = /\bimprocedênc|\bimprocedent|\bconstitucional(?!idade)|\brejeit|\bindefer|\bmanter|\bpreserv|\bvalidez|\bconforme\s+à\s+constitui/i;
// "Modulação de efeitos" NÃO é sinônimo de procedência parcial: um voto pode
// ser integralmente procedente e ainda propor modulação. Só marque parcial
// quando o próprio dispositivo disser isso.
const PARCIAL_PATTERN = /parcialmente\s+procedente|proced(?:ência|ente)\s+em\s+parte|julgo\s+parcial|acolho\s+em\s+parte/i;

const COMPANHA_PATTERN = /\bacompanh(?:o|e|amos|ando)\b[^.]{0,80}\b(?:relator|voto\s+condutor|voto\s+do\s+relator|tese\s+do\s+relator)\b/i;
const DIVERGE_PATTERN = /\bdivirj(?:o|e|amos|ando)\b[^.]{0,80}\brelator\b|\bdiverg(?:o|e|ência)\b[^.]{0,60}\brelator\b/i;

/** Posição dita explicitamente. Quando há posição explícita, ela SEMPRE vence
 * o "acompanho/divirjo o relator" — o texto pode dizer as duas coisas. */
function inferExplicitPosition(text: string): STFPosition {
  if (PARCIAL_PATTERN.test(text)) return "parcial";
  const pro = PROCEDENTE_PATTERN.test(text);
  const imp = IMPROCEDENTE_PATTERN.test(text);
  if (pro && !imp) return "procedente";
  if (imp && !pro) return "improcedente";
  if (pro && imp) {
    // "inconstitucional" vence "constitucional" quando ambos aparecem.
    return /inconstitucional|\bprocedent|\bacolh/i.test(text)
      ? "procedente"
      : "improcedente";
  }
  return "indefinido";
}

export function alignmentOf(text: string): STFAlignment | undefined {
  if (COMPANHA_PATTERN.test(text)) return "acompanha";
  if (DIVERGE_PATTERN.test(text)) return "diverge";
  return undefined;
}

function invertPosition(position: STFPosition): STFPosition {
  if (position === "procedente") return "improcedente";
  if (position === "improcedente") return "procedente";
  return position;
}

/** Frases em que o ministro de fato decide, e não apenas pergunta ou debate. */
const DECISION_PATTERN = new RegExp(
  [
    "\\bvoto\\s+(?:pel[ao]|por|com|contra|no\\s+sentido)(?=\\s)",
    "\\bmeu\\s+voto\\s+é(?=\\s)",
    "\\b(?:nego|dou)\\s+provimento",
    "\\bdeclaro\\s+a\\s+(?:in)?constitucionalidade",
    "\\b(?:julgo|acolho|rejeito|defiro|indefiro)\\b[^.;\\n]{0,60}\\b(?:pedido|ação|ADI|ADC|ADPF|recurso|ordem|proced|improced|parcial)",
    "\\b(?:acompanho|divirjo)\\b[^.\\n]{0,80}\\b(?:relator|voto\\s+condutor)",
  ].join("|"),
  "i",
);

function decisionSentence(text: string): string | undefined {
  return (text.match(/[^.!?\n]+[.!?]?/g) ?? [])
    .find(sentence => !sentence.endsWith("?") && DECISION_PATTERN.test(sentence));
}

function positionOfDecision(sentence: string): STFPosition {
  if (PARCIAL_PATTERN.test(sentence) || /procedência\s+parcial/i.test(sentence)) return "parcial";
  if (/improced|\brejeit|\bindefir|nego\s+provimento/i.test(sentence)) return "improcedente";
  if (/proced[eê]n|\bacolho|\bdefiro|dou\s+provimento/i.test(sentence)) return "procedente";
  if (/inconstitucional/i.test(sentence)) return "procedente";
  if (/constitucionalidade|constitucional\b/i.test(sentence)) return "improcedente";
  return "indefinido";
}

/** Infere a posição. Se a fala só disser "acompanho/divirjo o relator", usa a
 * posição já computada do relator para resolve-la. */
export function inferPosition(text: string, relatorPosition?: STFPosition): STFPosition {
  // O dispositivo vale mais que palavras soltas da fundamentação.
  const decision = decisionSentence(text);
  const decided = decision ? positionOfDecision(decision) : "indefinido";
  if (decided !== "indefinido") return decided;
  const explicit = decision ? "indefinido" : inferExplicitPosition(text);
  if (explicit !== "indefinido") return explicit;
  const alignment = alignmentOf(text);
  if (alignment === "acompanha" && relatorPosition && relatorPosition !== "indefinido") {
    return relatorPosition;
  }
  if (alignment === "diverge" && relatorPosition && relatorPosition !== "indefinido") {
    return invertPosition(relatorPosition);
  }
  return "indefinido";
}

const VISTA_PATTERN = /\bpe(?:ç|c)o\s+vista|\bvista\s+dos\s+autos\b/i;
const TESE_PATTERN = /(?:\[\s*TESE\s*\]|\btese\s*:\s*)([^\n]+)/i;

export function voteStatusOf(vote: {
  vista?: boolean;
  position: STFPosition;
}): STFVoteStatus {
  if (vote.vista) return "vista";
  return vote.position === "indefinido" ? "sem_posicao" : "votado";
}

export function createSTFVoteFromSpeech(params: {
  speech: string;
  participant: { name?: string | null; description?: string | null; isUser?: boolean | null };
  messageId?: number;
  relatorPosition?: STFPosition;
}): STFVote | null {
  const content = String(params.speech || "");
  const hasVoteMarker = /\[\s*VOTO\s*\]|^\s*voto\s*:/i.test(content);
  const hasDivergence = /\[\s*DIVERGÊNCIA\s*\]|\[\s*DIVERGENCIA\s*\]/i.test(content);
  const vista = VISTA_PATTERN.test(content);
  const position = inferPosition(content, params.relatorPosition);

  // Citar "constitucional" ou "manter" numa pergunta não é votar.
  if (!hasVoteMarker && !hasDivergence && !vista && (position === "indefinido" || !decisionSentence(content))) {
    return null;
  }

  const teseMatch = content.match(TESE_PATTERN);
  return {
    ministerName: String(params.participant.name || "").trim() || "Ministro",
    isUser: Boolean(params.participant.isUser),
    position,
    origin: hasDivergence ? "divergencia" : hasVoteMarker ? "voto" : "inferido",
    excerpt: content.slice(0, 240),
    office: stfOfficeOf(params.participant),
    tese: teseMatch ? teseMatch[1].trim().slice(0, 300) : null,
    vista,
    divergencia: hasDivergence,
    messageId: params.messageId,
    status: voteStatusOf({ vista, position }),
    alignment: alignmentOf(content) ?? "proprio",
  };
}

export function mergeSTFVotes(
  structured: STFVote[],
  inferred: STFVote[],
): STFVote[] {
  const merged = [...structured];
  const known = new Set(structured.map(v => v.ministerName));
  for (const vote of inferred) {
    if (!known.has(vote.ministerName)) {
      merged.push(vote);
      known.add(vote.ministerName);
    }
  }
  return merged;
}

/** Tipo da ação define a terminologia da proclamação. */
export type STFDecisionKind = "controle" | "repercussao" | "habeas" | "geral";

export function stfDecisionKind(trial: {
  title?: string | null;
  description?: string | null;
  area?: string | null;
}): STFDecisionKind {
  const text = `${trial.title || ""} ${trial.description || ""} ${trial.area || ""}`.toUpperCase();
  if (/\bHC\b|HABEAS/i.test(text)) return "habeas";
  if (/\bRE\b|\bARE\b|REPERCUSS[ÃA]O GERAL|TEMA\s*\d/i.test(text)) return "repercussao";
  if (/\bADI\b|\bADC\b|\bADPF\b|A[ÇC][ÃA]O DIRETA/i.test(text)) return "controle";
  return "geral";
}

export function stfResultLabels(kind: STFDecisionKind) {
  if (kind === "repercussao") {
    return {
      procedente: "Provimentos",
      improcedente: "Desprovimentos",
      parcial: "Provimentos parciais",
      procedenteSingular: "Provimento",
      improcedenteSingular: "Desprovimento",
    };
  }
  if (kind === "habeas") {
    return {
      procedente: "Concessões da ordem",
      improcedente: "Denegações da ordem",
      parcial: "Concessões parciais",
      procedenteSingular: "Concessão da ordem",
      improcedenteSingular: "Denegação da ordem",
    };
  }
  return {
    procedente: "Procedentes",
    improcedente: "Improcedentes",
    parcial: "Parciais",
    procedenteSingular: "Procedência",
    improcedenteSingular: "Improcedência",
  };
}

/** Fase regimental do julgamento. O voto só é exigido depois que o debate
 * ocorreu — e a abertura da votação é ato privativo da Presidência. */
export type STFStage = "relatorio" | "sustentacoes" | "debate" | "votacao";

const STF_STAGE_LABELS: Record<STFStage, string> = {
  relatorio: "Relatório e abertura",
  sustentacoes: "Sustentações das partes e do Ministério Público",
  debate: "Debate entre os ministros",
  votacao: "Votação",
};

/** Formas declarativas usadas por quem preside. "Proceda à votação" ficou de
 * fora de propósito: é pedido do Relator, não abertura da Presidência. */
const VOTING_OPEN_PATTERN =
  /(?:encerr(?:o|ada|adas)\s+(?:a\s+)?instru(?:ção|cao)|pass(?:o|amos|ando)\s+à\s+vota(?:ção|cao)|inici(?:o|amos|ando)\s+a\s+vota(?:ção|cao)|abro\s+a\s+vota(?:ção|cao)|vamos\s+à\s+vota(?:ção|cao)|proced(?:o|amos|ando)\s+à\s+vota(?:ção|cao)|vota(?:ção|cao)\s+(?:foi\s+)?aberta)/i;

const VOTING_REQUEST_PATTERN =
  /\[\s*PEDIDO\s+DE\s+VOTAÇÃO\s*\]|solicito\s+que\s+se\s+proceda\s+à\s+vota(?:ção|cao)|peço\s+que\s+se\s+proceda\s+à\s+vota(?:ção|cao)|requiro\s+a\s+abertura\s+da\s+vota(?:ção|cao)/i;

const PROCLAMATION_REQUEST_PATTERN =
  /\[\s*PEDIDO\s+DE\s+PROCLAMAÇÃO\s*\]|solicito\s+que\s+(?:se\s+)?proclame|peço\s+(?:a\s+)?proclama(?:ção|cao)/i;

export const STF_VOTING_REQUEST_MARKER = "[PEDIDO DE VOTAÇÃO]";
export const STF_PROCLAMATION_REQUEST_MARKER = "[PEDIDO DE PROCLAMAÇÃO]";

export function stfVotingRequested(messages: Array<{ content?: string | null }>): boolean {
  return messages.some(m => VOTING_REQUEST_PATTERN.test(String(m.content || "")));
}

export function stfProclamationRequested(messages: Array<{ content?: string | null }>): boolean {
  return messages.some(m => PROCLAMATION_REQUEST_PATTERN.test(String(m.content || "")));
}

export function stfStageOf(
  messages: Array<{
    role?: string;
    content?: string | null;
    senderName?: string | null;
    isAI?: boolean | null;
  }>,
  presidency?: { presidentName?: string | null; vicePresidentName?: string | null } | null,
): STFStage {
  const real = messages.filter(m => m.role !== "sistema" && m.content);

  // Voto lançado por ministro (inclusive o usuário) encerra a fase de debate.
  if (real.some(m =>
    m.role === "ministro" &&
    /\[\s*VOTO\s*\]|\[\s*DIVERGÊNCIA\s*\]/i.test(String(m.content || "")),
  )) {
    return "votacao";
  }

  // Um pedido do Relator NÃO abre a votação: apenas a Presidência pode fazê-lo.
  const presidingNames = new Set(
    [presidency?.presidentName, presidency?.vicePresidentName]
      .filter((name): name is string => Boolean(name))
      .map(name => name.trim().toLocaleLowerCase("pt-BR")),
  );
  const openedByPresidency = real.some(m => {
    const text = String(m.content || "");
    if (VOTING_REQUEST_PATTERN.test(text) || !VOTING_OPEN_PATTERN.test(text)) return false;
    const sender = String(m.senderName || "").trim().toLocaleLowerCase("pt-BR");
    if (presidingNames.size > 0) return presidingNames.has(sender);
    // Sem os nomes da presidência, aceita somente fala de IA (uso em testes).
    return m.isAI === true;
  });
  if (openedByPresidency) return "votacao";

  const roles = new Set(real.map(m => m.role));
  const ministerSpeeches = real.filter(m => m.role === "ministro").length;
  const hasPGR = roles.has("promotor");
  const hasAGU = roles.has("assistente_acusacao");
  const hasTribuna = roles.has("advogado_defesa");

  if ((hasPGR && hasAGU && hasTribuna && ministerSpeeches >= 2) || ministerSpeeches >= 5) {
    return "debate";
  }
  if (ministerSpeeches >= 1 && (hasPGR || hasAGU || hasTribuna)) return "sustentacoes";
  return "relatorio";
}

/** Texto injetado no prompt do Diretor e do ministro que vai falar. Respeita a
 * fase regimental: debate primeiro, votação obrigatória só após a abertura. */
export function buildSTFVotingDirective(params: {
  votes: STFVote[];
  tally: ReturnType<typeof tallySTFVotes>;
  relatorName: string;
  labels: ReturnType<typeof stfResultLabels>;
  stage: STFStage;
  votingRequested?: boolean;
  proclamationRequested?: boolean;
  presidentName?: string | null;
}): string {
  const { votes, tally, relatorName, labels, stage, votingRequested, proclamationRequested, presidentName } = params;
  const computed = votes.filter(v =>
    v.status ? v.status === "votado" : (!v.vista && v.position !== "indefinido"),
  );
  const relatorVote = computed.find(v => v.ministerName === relatorName || v.office === "relator");
  const linhas = computed.length
    ? computed.map(v => {
        const origem =
          v.origin === "divergencia"
            ? "divergência explícita"
            : v.origin === "inferido"
              ? "inferido (não é citação literal)"
              : "voto explícito";
        return (
          `- ${v.ministerName}${v.isUser ? " (você)" : ""}: ${v.position} [${origem}]` +
          `${v.alignment === "acompanha" ? " — acompanha o Relator" : ""}` +
          `${v.alignment === "diverge" ? " — diverge do Relator" : ""}` +
          `${v.divergencia ? " — divergência" : ""}`
        );
      }).join("\n")
    : "- Nenhum voto computado ainda.";
  const semManifestar = Math.max(0, STF_TOTAL_SEATS - new Set(votes.map(v => v.ministerName)).size);

  const regras = stage === "votacao"
    ? `REGRAS OBRIGATÓRIAS DE VOTAÇÃO (votação já aberta):
- Se você é ministro e AINDA NÃO VOTOU, você DEVE votar nesta fala. Não responda só com comentários ou elogios.
- Escolha UMA posição e comece a fala com um destes marcadores exatos:
  [VOTO] Voto pela PROCEDÊNCIA ...
  [VOTO] Voto pela IMPROCEDÊNCIA ...
  [VOTO] Voto pela PROCEDÊNCIA PARCIAL ...
  [DIVERGÊNCIA] Divirjo do Relator e voto pela PROCEDÊNCIA/IMPROCEDÊNCIA ...
- É obrigatório escrever "procedente", "improcedente" ou "parcialmente procedente" logo após o marcador — é assim que o sistema computa o voto.
- "Acompanho o Relator" ou "divirjo do Relator" são válidos, mas ainda assim diga a posição final por extenso.
- Para pedir vista, use [VISTA] Peço vista dos autos ... — isso NÃO conta como voto.
- Se você JÁ VOTOU, mantenha a mesma posição; use a fala para apartes, perguntas ou fundamentação.
- Nunca vote por outro ministro. Nunca invente números diferentes dos mostrados acima.
- Se você é o Diretor de Audiência, priorize como próximo orador um ministro que ainda não tenha votado.
- A proclamação do acórdão é ato privativo de ${presidentName || "o Presidente"}; os demais ministros apenas votam.${proclamationRequested ? " Há pedido de proclamação: se a maioria estiver formada e não houver vista, o Presidente deve proclamar (o sistema fará a proclamação automática nesta chamada)." : ""}`
    : `FASE ATUAL: ${STF_STAGE_LABELS[stage]}. A votação AINDA NÃO FOI ABERTA — NÃO vote ainda.
- Cumpra o rito: relatório → sustentações do PGR, da AGU e da tribuna → debates e apartes entre os ministros → só depois a votação.
- Nesta fala, contribua com o debate: formule perguntas, destaque pontos constitucionais, concorde ou conteste argumentos, proponha a tese. NÃO use [VOTO], [DIVERGÊNCIA] nem vote por extenso agora.
- [PEDIDO DE APARTE] e perguntas são bem-vindos. [VISTA] só se for realmente necessário para exame mais aprofundado, não para escapar do debate.
- Se você é o Diretor de Audiência, dê a palavra a quem ainda não se manifestou nas fases anteriores (PGR, AGU, advogado da tribuna e ministros). Quando o debate se esgotar, faça o Presidente encerrar a instrução e anunciar expressamente: "Passo à votação." Só então a obrigação de voto PASSA A VALER na próxima chamada.
- Somente ${presidentName || "o Presidente"} pode abrir a votação. Pedidos do Relator são requerimentos regimentais, não abertura.${votingRequested ? " Há pedido formal do Relator para encerrar o debate: se as sustentações e os apartes se esgotaram, dê a palavra ao Presidente para que ele encerre a instrução e anuncie: \"Passo à votação.\"" : ""}
- A apuração abaixo é apenas informativa neste momento; os números ainda podem mudar quando a votação começar.`;

  return `
============================================================
PLENÁRIO DO STF — FASE: ${STF_STAGE_LABELS[stage]}
============================================================
Cadeiras: ${STF_TOTAL_SEATS}. Maioria necessária: ${STF_MAJORITY}.
Votos computados: ${tally.total}/${STF_TOTAL_SEATS} — ${labels.procedente}: ${tally.procedente}; ${labels.improcedente}: ${tally.improcedente}; ${labels.parcial}: ${tally.parcial}.
Pedidos de vista: ${tally.vistas}. Sem posição clara: ${tally.semPosicao}. Ainda sem manifestar: ${semManifestar}.
Posição do Relator (${relatorName}): ${relatorVote?.position ?? "ainda não votou"}.
Ministros que já votaram:
${linhas}

Origem dos votos: "voto explícito" e "divergência explícita" vieram de marcador textual; "inferido" é apenas dedução do sistema. Nunca cite um voto inferido como se o ministro ou o usuário tivesse dito aquilo literalmente.

${regras}
============================================================`;
}

/**
 * Apura os votos a partir das falas dos ministros. Marcadores explícitos
 * ([VOTO], [DIVERGÊNCIA]) têm prioridade; na falta deles, infere pela linguagem.
 */
export function collectSTFVotes(
  messages: Array<{ id?: number; role?: string; content?: string | null; isAI?: boolean | null; senderName?: string | null }>,
  participants: Array<{ name?: string; isUser?: boolean | null; role?: string; description?: string }>,
  storedVotes: STFVote[] = [],
): STFVote[] {
  // Versões anteriores gravavam perguntas como voto "inferido": descarta esses.
  const structuredVotes = storedVotes.filter(vote => {
    if (vote.origin !== "inferido" || vote.vista || vote.messageId == null) return true;
    const speech = messages.find(m => m.id === vote.messageId)?.content;
    return speech == null || Boolean(decisionSentence(String(speech)));
  });
  const ministers = participants.filter(p => p.role === "ministro");
  const votes: STFVote[] = [];
  const seen = new Set<string>();

  // O relator é a âncora de "acompanho/divirjo"; resolva sua posição primeiro.
  const relatorRef =
    (findSTFOffice(participants as any, "relator", true) as { name?: string } | undefined) ||
    ministers.find(p => p.isUser);
  const relatorName = relatorRef?.name || "";
  let relatorPosition: STFPosition | undefined;
  const storedRelator = structuredVotes.find(v => v.ministerName === relatorName);
  if (storedRelator && storedRelator.position !== "indefinido") {
    relatorPosition = storedRelator.position;
  } else if (relatorName) {
    for (const message of messages) {
      if (message.role === "ministro" && message.senderName === relatorName && message.content) {
        const content = String(message.content);
        if (!/\[\s*(?:VOTO|DIVERG[ÊE]NCIA)\s*\]/i.test(content) && !decisionSentence(content)) continue;
        const candidate = inferPosition(content);
        if (candidate !== "indefinido") {
          relatorPosition = candidate;
          break;
        }
      }
    }
  }

  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role !== "ministro" || !message.content) continue;

    const name = String(message.senderName || "").trim();
    if (!name || seen.has(name)) continue;
    const participant = ministers.find(p => p.name === name);
    // Só conta a fala de quem é ministro da sessão (ele próprio ou a IA).
    if (!participant) continue;

    const content = String(message.content);
    const hasVoteMarker = /\[\s*VOTO\s*\]|^\s*voto\s*:/i.test(content);
    const hasDivergence = /\[\s*DIVERGÊNCIA\s*\]|\[\s*DIVERGENCIA\s*\]/i.test(content);
    const vista = VISTA_PATTERN.test(content);
    if (!hasVoteMarker && !hasDivergence && !vista) continue;

    seen.add(name);
    const position = inferPosition(content, relatorPosition);
    votes.push({
      ministerName: name,
      isUser: Boolean(participant.isUser),
      position,
      origin: hasDivergence ? "divergencia" : hasVoteMarker ? "voto" : "inferido",
      excerpt: content.slice(0, 240),
      office: stfOfficeOf(participant as any),
      status: voteStatusOf({ vista, position }),
      alignment: alignmentOf(content) ?? "proprio",
      vista,
    });
  }

  // Votos inferidos para ministros que ainda não usaram marcador, mas já
  // manifestaram posição clara em fala recente.
  for (const participant of ministers) {
    if (seen.has(participant.name || "")) continue;
    const relevant = [...messages]
      .reverse()
      .filter(m => m.role === "ministro" && m.senderName === participant.name && m.content)
      .slice(0, 2)
      .map(m => String(m.content))
      .join(" ");
    if (!relevant) continue;
    const position = inferPosition(relevant, relatorPosition);
    const vista = VISTA_PATTERN.test(relevant);
    if ((position === "indefinido" || !decisionSentence(relevant)) && !vista) continue;
    seen.add(participant.name || "");
    votes.push({
      ministerName: participant.name || "Ministro",
      isUser: Boolean(participant.isUser),
      position,
      origin: "inferido",
      excerpt: relevant.slice(0, 240),
      office: stfOfficeOf(participant as any),
      status: voteStatusOf({ vista, position }),
      alignment: alignmentOf(relevant) ?? "proprio",
      vista,
    });
  }

  return mergeSTFVotes(structuredVotes, votes);
}

export function tallySTFVotes(votes: STFVote[]) {
  const isCast = (v: STFVote) =>
    v.status ? v.status === "votado" : (!v.vista && v.position !== "indefinido");
  const cast = votes.filter(isCast);
  const vistas = votes.filter(v => v.vista || v.status === "vista").length;
  const semPosicao = votes.filter(v =>
    v.status === "sem_posicao" || (!v.vista && v.position === "indefinido"),
  ).length;

  const tally = {
    total: cast.length,
    procedente: cast.filter(v => v.position === "procedente").length,
    improcedente: cast.filter(v => v.position === "improcedente").length,
    parcial: cast.filter(v => v.position === "parcial").length,
    indefinido: votes.filter(v => v.position === "indefinido").length,
    vistas,
    semPosicao,
    manifestadas: new Set(votes.map(v => v.ministerName)).size,
    majorityReached: false,
    winningPosition: "indefinido" as STFPosition,
    vistaPendente: vistas > 0,
    podeProclamar: false,
  };
  const max = Math.max(tally.procedente, tally.improcedente, tally.parcial);
  if (max > 0 && max >= STF_MAJORITY) {
    tally.majorityReached = true;
    tally.winningPosition =
      tally.procedente === max
        ? "procedente"
        : tally.improcedente === max
          ? "improcedente"
          : "parcial";
  }
  tally.podeProclamar = tally.majorityReached && !tally.vistaPendente;
  return tally;
}
