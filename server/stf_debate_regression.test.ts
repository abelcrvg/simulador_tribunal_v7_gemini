/**
 * Regressão do bug "um ministro falando sozinho" no debate do STF.
 *
 * Causas cobertas:
 * 1. `message.continuar` deve usar `unified.speakerName` para escolher o
 *    ministro — não o primeiro ministro da lista (todos têm a mesma role).
 * 2. A fala unificada desse ministro não pode ser descartada.
 * 3. Em `message.send`, quando a IA pergunta a outro ministro pelo nome, o
 *    follow-up deve ser gerado, salvo com o `senderName` do destinatário e não
 *    bloqueado só porque a palavra "ministro" também é a role do usuário.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import { invokeLLM } from "./_core/llm";
import * as db from "./db";
import type { TrpcContext } from "./_core/context";
import type { AuthenticatedUser } from "./_core/auth";

const UNIFIED_SPEECH =
  "Ministro Tiago Nogueira: entendo que o artigo 12 da lei impugnada não resiste ao controle de constitucionalidade, por violar o sigilo das comunicações.";
const MAIN_QUESTION_SPEECH =
  "Ministra Helena Duarte, qual é a sua posição sobre a modulação dos efeitos da decisão?";
const FOLLOWUP_SPEECH =
  "A modulação se impõe para preservar a segurança jurídica dos atos já praticados sob a vigência da norma.";

vi.mock("./_core/llm", () => ({
  invokeLLM: vi.fn(async (req: any) => {
    const userContent: string = req.messages?.find((m: any) => m.role === "user")?.content ?? "";
    if (userContent.includes("MODO UNIFICADO")) {
      return {
        choices: [{
          message: {
            content: JSON.stringify({
              action: "fala",
              speakerRole: "ministro",
              speakerName: "Ministro Tiago Nogueira",
              targetRole: null,
              content: "O Ministro Tiago Nogueira se manifesta sobre o mérito.",
              speech: UNIFIED_SPEECH,
            }),
          },
        }],
      };
    }
    if (userContent.includes("PERGUNTA QUE FOI FEITA PARA VOCÊ")) {
      return { choices: [{ message: { content: FOLLOWUP_SPEECH } }] };
    }
    return { choices: [{ message: { content: MAIN_QUESTION_SPEECH } }] };
  }),
}));

function createContext(): { ctx: TrpcContext } {
  const user: AuthenticatedUser = {
    id: 1,
    openId: "stf-debate-regression-user",
    email: "relator@stf.test",
    name: "Ministro Relator",
    loginMethod: "manus",
    role: "user",
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
  };
  return {
    ctx: {
      user,
      req: { protocol: "https", headers: {} } as TrpcContext["req"],
      res: { clearCookie: () => {} } as TrpcContext["res"],
    },
  };
}

async function createSTFSession(): Promise<number> {
  const trialId = await db.createTrial({
    title: "ADI 9999 — Vigilância Digital",
    description: "Controle concentrado de constitucionalidade.",
    area: "stf_constitucional",
    difficulty: "medio",
    facts: { publicNarrative: "A lei impugnada permite acesso a metadados sem ordem judicial." },
    legalBasis: "Art. 5º, XII, CF/88",
    jurisprudence: "RE 418.416-STF",
  } as any);
  const sessionId = await db.createSession({
    trialId,
    userId: 1,
    userRole: "ministro",
    userName: "Ministro Relator",
    status: "em_andamento",
  } as any);

  await db.createParticipant({
    sessionId,
    role: "ministro",
    name: "Ministro Relator",
    isUser: true,
  } as any);
  // O primeiro ministro IA da lista é o Carlos. Se o código escolher só pela
  // role, é ele que fala — mesmo quando o Diretor escolheu outro pelo nome.
  await db.createParticipant({
    sessionId,
    role: "ministro",
    name: "Ministro Carlos Alvim",
    description: "[PRESIDENTE] Presidente do STF.",
    personality: "Solene.",
  } as any);
  await db.createParticipant({
    sessionId,
    role: "ministro",
    name: "Ministra Helena Duarte",
    description: "[VOGAL] Vogal.",
    personality: "Precisa.",
  } as any);
  await db.createParticipant({
    sessionId,
    role: "ministro",
    name: "Ministro Tiago Nogueira",
    description: "[VOGAL] Vogal.",
    personality: "Técnico.",
  } as any);
  return sessionId;
}

describe("Regressão do debate STF — todos os ministros aparecem falando", () => {
  let sessionId: number;

  beforeAll(async () => {
    sessionId = await createSTFSession();
  });

  it("usa o speakerName unificado e salva a fala no ministro escolhido", async () => {
    await db.createMessage({
      sessionId,
      role: "ministro",
      content: "Senhor Presidente, prossigo com o relatório da ADI 9999.",
      isAI: false,
      senderName: "Ministro Relator",
    } as any);

    vi.mocked(invokeLLM).mockClear();
    const caller = appRouter.createCaller(createContext().ctx);
    const result: any = await caller.message.continuar({ sessionId });

    expect(vi.mocked(invokeLLM).mock.calls).toHaveLength(1);
    expect(result.content).toBe(UNIFIED_SPEECH);

    const messages = await db.getSessionMessages(sessionId);
    const last = messages[messages.length - 1];
    expect(last.content).toBe(UNIFIED_SPEECH);
    expect(last.senderName).toBe("Ministro Tiago Nogueira");
  });

  it("gera e salva o follow-up de outro ministro citado pelo nome", async () => {
    const followUpSession = await createSTFSession();
    const caller = appRouter.createCaller(createContext().ctx);

    vi.mocked(invokeLLM).mockClear();
    const result: any = await caller.message.send({
      sessionId: followUpSession,
      content: "Ministro Tiago Nogueira, apresente sua análise sobre a modulação dos efeitos.",
    });

    expect(result.content).toBe(MAIN_QUESTION_SPEECH);

    const messages = await db.getSessionMessages(followUpSession);
    const mainSpeech = messages.find(m => m.content?.includes(MAIN_QUESTION_SPEECH));
    expect(mainSpeech?.senderName).toBe("Ministro Tiago Nogueira");
    expect(mainSpeech?.senderName).not.toBe("Ministro Carlos Alvim");

    const followUp = messages.find(m => m.content?.includes(FOLLOWUP_SPEECH));
    expect(followUp).toBeDefined();
    expect(followUp?.senderName).toBe("Ministra Helena Duarte");
    expect(followUp?.role).toBe("ministro");
    expect(followUp?.isAI).toBe(true);
  });
});
