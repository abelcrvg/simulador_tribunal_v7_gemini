/**
 * Geração unificada da decisão do Diretor de Audiência e da fala do
 * participante em UMA única chamada de IA.
 *
 * O objetivo é reduzir o consumo de cota e a latência em `message.continuar`,
 * que hoje faz duas chamadas (Diretor -> fala). Se o modelo não devolver um
 * JSON íntegro com uma fala válida, o chamador deve cair para o fluxo antigo.
 */
import { parseHearingDirectorDecision, type HearingDirectorDecision } from "./hearing-director";

export type UnifiedHearingResult = {
  decision: HearingDirectorDecision;
  speech: string;
  speakerName?: string;
};

type UnifiedParticipant = {
  name: string;
  role: string;
  isUser?: boolean;
};

type BuildParams = {
  directorPrompt: string;
  participants: UnifiedParticipant[];
  userRole: string;
  userName: string;
};

function participantList(participants: UnifiedParticipant[]): string {
  const aiParticipants = participants.filter(participant => !participant.isUser);
  if (aiParticipants.length === 0) return "- Nenhum participante de IA disponível.";
  return aiParticipants
    .map(participant => `- ${participant.name} | role: ${participant.role}`)
    .join("\n");
}

export function buildUnifiedHearingPrompt(params: BuildParams): string {
  return `${params.directorPrompt}

============================================================
MODO UNIFICADO — DECISÃO + FALA NA MESMA RESPOSTA
============================================================

O formato de JSON descrito acima é SUBSTITUÍDO pelo formato abaixo.
Você continua decidindo o próximo acontecimento exatamente pelas regras do Diretor de Audiência, mas agora também escreve a fala do participante que executará a ação. Isso evita uma segunda chamada de IA.

PARTICIPANTES DE IA DISPONÍVEIS (escolha UM deles):
${participantList(params.participants)}

O participante controlado pelo usuário é ${params.userName} (${params.userRole}). NUNCA escreva fala, pensamento ou resposta por ele. Use "passar_palavra" com targetRole "usuario" quando for a vez dele.

REGRAS DA FALA (campo "speech"):
- Escreva APENAS o texto falado pelo participante escolhido em "speakerRole"/"speakerName".
- A fala deve reagir DIRETAMENTE à última mensagem do histórico, não soltar discurso genérico nem repetir tese decorada.
- Se a última fala tratou de rito ou autoridade, responda isso primeiro; só entre no mérito se a fala tiver trazido o mérito à discussão.
- Seja realista, em PORTUGUÊS DO BRASIL, coerente com a personalidade, o cargo e o histórico desse participante.
- Use os NOMES REAIS da lista acima; nunca use placeholders como "[nome]", "[CPF]" ou "[número do processo]".
- Nunca inclua falas de outros personagens, nunca escreva "Juiz:", "Promotor:" ou prefixos semelhantes, e nunca descreva a cena entre aspas.
- Nunca inclua metadados, JSON, Markdown, blocos de código, explicações, traduções ou texto de sistema.
- Se a ação for "silencio", "speech" deve ser uma string vazia.
- Se a ação for "passar_palavra" com targetRole "usuario", "speech" pode ser a fala curta de quem concede a palavra, sem inventar a manifestação do usuário.
- Seja direto: entre 1 e 6 frases na maioria dos casos.

Responda EXCLUSIVAMENTE com um objeto JSON válido, sem Markdown e sem texto ao redor, com exatamente estas chaves:

{
  "action": "uma das ações válidas listadas acima",
  "speakerRole": "role exato do participante de IA escolhido",
  "speakerName": "nome exato do participante de IA escolhido",
  "targetRole": "role do alvo ou null",
  "content": "descrição curta do acontecimento decidido pelo Diretor",
  "speech": "a fala pronta do participante escolhido"
}
`;
}

export const UNIFIED_HEARING_RESPONSE_FORMAT = {
  type: "json_schema" as const,
  json_schema: {
    name: "decisao_diretor_e_fala",
    strict: true,
    schema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "fala",
            "pergunta",
            "objecao",
            "interrupcao",
            "aparte",
            "reacao",
            "repreensao",
            "revelacao",
            "passar_palavra",
            "silencio",
            "encerramento",
            "sentenca",
          ],
        },
        speakerRole: { type: ["string", "null"] },
        speakerName: { type: ["string", "null"] },
        targetRole: { type: ["string", "null"] },
        content: { type: "string" },
        speech: { type: "string" },
      },
      required: ["action", "speakerRole", "speakerName", "targetRole", "content", "speech"],
      additionalProperties: false,
    },
  },
};

function extractContent(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    return raw
      .filter((part: any) => part?.type === "text")
      .map((part: any) => part?.text ?? "")
      .join("\n");
  }
  return String(raw ?? "");
}

function extractJsonObject(value: string): string | null {
  let cleaned = value.trim().replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const codeBlock = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (codeBlock?.[1]) cleaned = codeBlock[1].trim();

  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  return cleaned.slice(start, end + 1);
}

/**
 * Retorna null quando a resposta não contém uma decisão íntegra E uma fala
 * utilizável. O chamador então repete o fluxo clássico (Diretor e fala).
 */
export function parseUnifiedHearingResponse(raw: unknown): UnifiedHearingResult | null {
  const json = extractJsonObject(extractContent(raw));
  if (!json) return null;

  let parsed: any;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;

  const decision = parseHearingDirectorDecision(JSON.stringify(parsed));
  const isDefaultDecision =
    decision.action === "fala" &&
    decision.speakerRole === null &&
    decision.content === "Prosseguir com o julgamento.";
  if (isDefaultDecision) return null;

  const speech = typeof parsed.speech === "string" ? parsed.speech.trim() : "";
  // "silencio" não produz fala: o fluxo clássico continua responsável por ele.
  if (decision.action === "silencio") return null;
  if (speech.length < 10 || speech.length > 8000) return null;
  // Alguns modelos devolvem o próprio JSON dentro do campo de fala.
  if (speech.startsWith("{") || /"speakerRole"\s*:|"action"\s*:/.test(speech)) return null;

  const speakerName = typeof parsed.speakerName === "string" ? parsed.speakerName.trim() : "";

  return {
    decision,
    speech,
    ...(speakerName ? { speakerName } : {}),
  };
}
